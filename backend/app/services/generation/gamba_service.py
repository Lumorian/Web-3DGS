"""
Gamba (Skywork AI) 单图 → 3D高斯泼溅 生成服务

Gamba 是 Skywork AI (DAMO Academy) 开源的超快 3DGS 生成模型：
- 单图 → 高斯泼溅 (Gaussian Splatting)，非传统 mesh
- 推理速度: 50ms-200ms（极快！）
- VRAM: 1.5GB 起（轻量级）
- 输出格式: .ply (高斯泼溅) / .splat / .glb 可选

优势对比：
- vs TripoSR: Gamba 快 50-100x，直接输出高斯泼溅
- vs TRELLIS.2: Gamba 更轻量，50ms 推理，适合实时预览
- vs 混元3D: Gamba 开源可自部署，无 API 费用

部署方式：
1. HuggingFace Inference API（推荐快速接入）
2. Docker 自部署
3. 本地 GPU 部署
"""
import time
import os
import asyncio
import json
import logging
import base64
from pathlib import Path
from typing import Dict, Any, Optional, Callable
from enum import Enum

import aiohttp

logger = logging.getLogger(__name__)


class GambaOutputFormat(str, Enum):
    """Gamba 输出格式"""
    PLY = "ply"        # 高斯泼溅（直接用于3DGS渲染）
    SPLAT = "splat"    # 压缩 splat 格式
    GLB = "glb"        # 标准 mesh（转换后）
    ALL = "all"        # 全部格式


class GambaConfig:
    """Gamba 生成参数"""
    def __init__(
        self,
        seed: int = 42,
        steps: int = 4,              # 去噪步数（4步即可）
        guidance_scale: float = 3.0,  # CFG 引导强度
        output_format: GambaOutputFormat = GambaOutputFormat.PLY,
        output_resolution: int = 512,  # 输出分辨率
        remove_background: bool = True,  # 是否去背景
    ):
        self.seed = seed
        self.steps = steps
        self.guidance_scale = guidance_scale
        self.output_format = output_format
        self.output_resolution = output_resolution
        self.remove_background = remove_background


class GambaService:
    """Gamba 单图 → 3D高斯泼溅 服务"""

    HF_MODEL = "SkyworkAI/Gamba"
    DOCKER_PORT = 7861  # 避免与 TRELLIS.2 冲突

    def __init__(
        self,
        hf_token: str = "",
        docker_url: str = "",
        hf_model: str = "SkyworkAI/Gamba",
        timeout: int = 120,
    ):
        self.hf_token = hf_token
        self.hf_model = hf_model
        self.docker_url = docker_url
        self.timeout = timeout

        # 判断部署模式
        if docker_url:
            self.use_huggingface = False
            logger.info(f"[Gamba] 使用 Docker 部署: {docker_url}")
        else:
            self.use_huggingface = True
            logger.info(f"[Gamba] 使用 HuggingFace API: {hf_model}")

    async def generate(
        self,
        image_path: str,
        output_path: str = None,
        config: GambaConfig = None,
        progress_callback: Optional[Callable] = None,
    ) -> Dict[str, Any]:
        """
        从单图生成 3D 高斯泼溅

        Args:
            image_path: 输入图片路径
            output_path: 输出文件路径（自动 .ply / .splat / .glb）
            config: 生成参数
            progress_callback: 进度回调

        Returns:
            dict: {
                success, output_path, generation_time, file_size,
                output_format, gaussian_count
            }
        """
        start_time = time.time()
        cfg = config or GambaConfig()

        try:
            logger.info(
                f"[Gamba] 开始生成: image={image_path}, "
                f"format={cfg.output_format.value}, steps={cfg.steps}"
            )

            if progress_callback:
                progress_callback(10)

            if self.use_huggingface:
                result_data = await self._generate_via_huggingface(
                    image_path, cfg, progress_callback
                )
            else:
                result_data = await self._generate_via_docker(
                    image_path, cfg, progress_callback
                )

            if not result_data:
                return {
                    'success': False,
                    'error': '生成失败：未获取到数据',
                    'generation_time': time.time() - start_time,
                }

            # 确定输出格式
            ext = cfg.output_format.value
            output_path_obj = Path(output_path) if output_path else Path(
                f"./uploads/gamba/{int(time.time())}.{ext}"
            )
            output_path_obj.parent.mkdir(parents=True, exist_ok=True)
            output_path_obj.write_bytes(result_data)

            elapsed = time.time() - start_time
            file_size = output_path_obj.stat().st_size

            logger.info(
                f"[Gamba] 生成完成: time={elapsed:.2f}s, "
                f"size={file_size/1024:.1f}KB, format={ext}"
            )

            if progress_callback:
                progress_callback(100)

            return {
                'success': True,
                'output_path': str(output_path_obj),
                'output_format': ext,
                'generation_time': elapsed,
                'file_size': file_size,
                'model': 'Gamba',
            }

        except Exception as e:
            elapsed = time.time() - start_time
            logger.error(f"[Gamba] 生成失败: {e}", exc_info=True)
            return {
                'success': False,
                'error': str(e),
                'generation_time': elapsed,
            }

    async def _generate_via_huggingface(
        self,
        image_path: str,
        config: GambaConfig,
        progress_callback: Optional[Callable],
    ) -> Optional[bytes]:
        """通过 HuggingFace Inference API 生成"""
        if not self.hf_token:
            raise ValueError("HuggingFace API Token 未配置")

        with open(image_path, 'rb') as f:
            image_data = f.read()

        headers = {
            "Authorization": f"Bearer {self.hf_token}",
            "Content-Type": "application/json",
        }

        payload = {
            "inputs": {
                "image": base64.b64encode(image_data).decode('utf-8'),
                "seed": config.seed,
                "num_inference_steps": config.steps,
                "guidance_scale": config.guidance_scale,
                "output_type": config.output_format.value,
                "output_resolution": config.output_resolution,
                "remove_background": config.remove_background,
            },
        }

        url = f"https://api-inference.huggingface.co/models/{self.hf_model}"

        if progress_callback:
            progress_callback(20)

        # Gamba 推理极快（50-200ms），无需长时间等待
        async with aiohttp.ClientSession() as session:
            async with session.post(
                url,
                headers=headers,
                json=payload,
                timeout=aiohttp.ClientTimeout(total=self.timeout),
            ) as resp:
                if progress_callback:
                    progress_callback(50)

                if resp.status == 503:
                    logger.info("[Gamba] 模型冷启动中...")
                    await asyncio.sleep(10)
                    # 重试
                    async with session.post(
                        url,
                        headers=headers,
                        json=payload,
                        timeout=aiohttp.ClientTimeout(total=self.timeout),
                    ) as retry_resp:
                        result = await retry_resp.read()
                        return result if retry_resp.status == 200 else None

                elif resp.status != 200:
                    error_text = await resp.text()
                    raise Exception(f"HuggingFace API 错误 [{resp.status}]: {error_text[:300]}")

                result = await resp.read()

                if progress_callback:
                    progress_callback(85)

                return result

    async def _generate_via_docker(
        self,
        image_path: str,
        config: GambaConfig,
        progress_callback: Optional[Callable],
    ) -> Optional[bytes]:
        """通过 Docker 自部署服务"""
        with open(image_path, 'rb') as f:
            image_data = f.read()

        api_url = f"{self.docker_url}/api/generate"

        payload = {
            "image": base64.b64encode(image_data).decode('utf-8'),
            "seed": config.seed,
            "steps": config.steps,
            "guidance_scale": config.guidance_scale,
            "output_format": config.output_format.value,
            "resolution": config.output_resolution,
            "remove_bg": config.remove_background,
        }

        if progress_callback:
            progress_callback(15)

        async with aiohttp.ClientSession() as session:
            async with session.post(
                api_url,
                json=payload,
                timeout=aiohttp.ClientTimeout(total=self.timeout),
            ) as resp:
                if progress_callback:
                    progress_callback(50)

                if resp.status != 200:
                    error_text = await resp.text()
                    raise Exception(f"Docker API 错误 [{resp.status}]: {error_text[:300]}")

                result = await resp.json()

                if progress_callback:
                    progress_callback(80)

                # 返回结果中提取模型数据
                model_b64 = result.get('model_data') or result.get('output', '')
                if not model_b64:
                    return None

                if isinstance(model_b64, str):
                    return base64.b64decode(model_b64)

                return model_b64

    async def check_health(self) -> Dict[str, Any]:
        """健康检查"""
        if self.use_huggingface:
            return {'status': 'huggingface', 'model': self.hf_model}
        else:
            try:
                async with aiohttp.ClientSession() as session:
                    async with session.get(
                        f"{self.docker_url}/health",
                        timeout=aiohttp.ClientTimeout(total=5),
                    ) as resp:
                        return {
                            'status': 'docker',
                            'healthy': resp.status == 200,
                            'url': self.docker_url,
                        }
            except Exception as e:
                return {'status': 'docker', 'healthy': False, 'error': str(e)}


# 全局服务实例
_gamba_service: Optional[GambaService] = None


def get_gamba_service(
    hf_token: str = None,
    docker_url: str = "",
) -> GambaService:
    """获取 Gamba 服务实例（单例模式）"""
    global _gamba_service

    if _gamba_service is not None:
        return _gamba_service

    if hf_token is None:
        hf_token = os.getenv('HF_TOKEN', '') or os.getenv('HUGGING_FACE_HUB_TOKEN', '')

    _gamba_service = GambaService(
        hf_token=hf_token,
        docker_url=docker_url,
    )
    return _gamba_service
