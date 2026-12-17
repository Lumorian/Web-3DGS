"""
TRELLIS.2 (Microsoft) 3D 生成服务

TRELLIS.2 是 Microsoft Research 开源的高质量 3D 生成模型：
- 4B 参数，结构化潜变量（Structured LATENT）
- 单图 → 高质量 3D Mesh (GLB)
- 质量远超 TripoSR 和 LRM 系列

部署方式：
1. HuggingFace Inference API（推荐快速接入）
   - 端点: https://api-inference.huggingface.co/models/microsoft/TRELLIS.2
   - Auth: Bearer {HF_TOKEN}
2. Docker 自部署（推荐生产环境）
   - docker pull trellis2:latest
   - 端口: 7860
3. Local 本地部署（GPU 需求: 16GB+ VRAM）

参考: https://github.com/microsoft/TRELLIS.2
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


class Trellis2DeployMode(str, Enum):
    """TRELLIS.2 部署模式"""
    HUGGINGFACE = "huggingface"  # HuggingFace Inference API
    DOCKER = "docker"            # Docker 自部署
    LOCAL = "local"              # 本地 GPU


class Trellis2Service:
    """TRELLIS.2 3D 生成服务

    部署模式选择建议：
    - 快速体验: HuggingFace API（无需GPU，按量付费）
    - 生产环境: Docker 自部署（低延迟，多用户并发）
    - 开发测试: Local 本地部署（离线可用）

    HuggingFace 端点: https://api-inference.huggingface.co
    Docker 端点: http://localhost:7860
    """

    def __init__(
        self,
        deploy_mode: Trellis2DeployMode = Trellis2DeployMode.HUGGINGFACE,
        hf_token: str = "",
        hf_model: str = "microsoft/TRELLIS.2",
        docker_url: str = "http://localhost:7860",
        timeout: int = 600,
    ):
        self.deploy_mode = deploy_mode
        self.hf_token = hf_token
        self.hf_model = hf_model
        self.docker_url = docker_url.rstrip('/')
        self.timeout = timeout

        if deploy_mode == Trellis2DeployMode.HUGGINGFACE:
            self.base_url = f"https://api-inference.huggingface.co/models/{hf_model}"
        elif deploy_mode == Trellis2DeployMode.DOCKER:
            self.base_url = docker_url
        else:
            self.base_url = docker_url  # local

        logger.info(f"[TRELLIS.2] 初始化: mode={deploy_mode.value}, endpoint={self.base_url}")

    async def generate(
        self,
        image_path: str,
        output_path: str = None,
        seed: int = 42,
        texture_size: int = 1024,
        sparse_steps: int = 15,
        slat_steps: int = 30,
        progress_callback: Optional[Callable] = None,
    ) -> Dict[str, Any]:
        """
        从单张图片生成 3D 模型

        Args:
            image_path: 输入图片路径
            output_path: 输出 GLB 文件路径
            seed: 随机种子
            texture_size: 纹理分辨率
            sparse_steps: 稀疏结构步数
            slat_steps: SLAT 精炼步数
            progress_callback: 进度回调

        Returns:
            dict: { success, output_path, generation_time, file_size }
        """
        start_time = time.time()

        try:
            logger.info(f"[TRELLIS.2] 开始生成: image={image_path}, mode={self.deploy_mode.value}")

            if self.deploy_mode == Trellis2DeployMode.HUGGINGFACE:
                model_data = await self._generate_via_huggingface(
                    image_path, seed, sparse_steps, slat_steps, progress_callback
                )
            elif self.deploy_mode == Trellis2DeployMode.DOCKER:
                model_data = await self._generate_via_docker(
                    image_path, seed, texture_size, sparse_steps, slat_steps, progress_callback
                )
            else:
                model_data = await self._generate_via_local(
                    image_path, seed, texture_size, sparse_steps, slat_steps, progress_callback
                )

            if not model_data:
                return {
                    'success': False,
                    'error': '生成失败：未获取到3D模型数据',
                    'generation_time': time.time() - start_time,
                }

            # 保存结果
            output_path_obj = Path(output_path) if output_path else Path(f"./uploads/trellis2/{int(time.time())}.glb")
            output_path_obj.parent.mkdir(parents=True, exist_ok=True)
            output_path_obj.write_bytes(model_data)

            elapsed = time.time() - start_time
            file_size = output_path_obj.stat().st_size

            logger.info(f"[TRELLIS.2] 生成完成: time={elapsed:.2f}s, size={file_size/1024:.1f}KB")

            if progress_callback:
                progress_callback(100)

            return {
                'success': True,
                'output_path': str(output_path_obj),
                'generation_time': elapsed,
                'file_size': file_size,
                'model': 'TRELLIS.2',
            }

        except Exception as e:
            elapsed = time.time() - start_time
            logger.error(f"[TRELLIS.2] 生成失败: {e}", exc_info=True)
            return {
                'success': False,
                'error': str(e),
                'generation_time': elapsed,
            }

    async def _generate_via_huggingface(
        self,
        image_path: str,
        seed: int,
        sparse_steps: int,
        slat_steps: int,
        progress_callback: Optional[Callable],
    ) -> Optional[bytes]:
        """通过 HuggingFace Inference API 生成"""
        if not self.hf_token:
            raise ValueError("HuggingFace API Token 未配置")

        if progress_callback:
            progress_callback(10)

        # 读取图片
        with open(image_path, 'rb') as f:
            image_data = f.read()

        headers = {
            "Authorization": f"Bearer {self.hf_token}",
            "Content-Type": "application/json",
        }

        # HuggingFace Inference API 使用标准格式
        payload = {
            "inputs": {
                "image": base64.b64encode(image_data).decode('utf-8'),
                "seed": seed,
                "sparse_steps": sparse_steps,
                "slat_steps": slat_steps,
            },
        }

        if progress_callback:
            progress_callback(20)

        url = self.base_url

        # HuggingFace 模型可能处于冷启动，需要更长的 timeout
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
                    logger.info("[TRELLIS.2] 模型冷启动中，预计等待 2-5 分钟...")
                    if progress_callback:
                        progress_callback(30)

                    # 模型加载后自动返回结果，HF 会自动处理等待
                    result = await resp.json()
                    if isinstance(result, dict) and 'estimated_time' in result:
                        wait_time = result.get('estimated_time', 120)
                        logger.info(f"[TRELLIS.2] 等待模型加载: {wait_time}s")
                        await asyncio.sleep(min(wait_time, 30))
                        # 重试一次
                        async with session.post(
                            url,
                            headers=headers,
                            json=payload,
                            timeout=aiohttp.ClientTimeout(total=self.timeout),
                        ) as retry_resp:
                            result = await retry_resp.read()
                            if progress_callback:
                                progress_callback(80)
                            return result if retry_resp.status == 200 else None

                elif resp.status != 200:
                    error_text = await resp.text()
                    raise Exception(f"HuggingFace API 错误 [{resp.status}]: {error_text[:500]}")

                result = await resp.read()
                if progress_callback:
                    progress_callback(90)

                return result

    async def _generate_via_docker(
        self,
        image_path: str,
        seed: int,
        texture_size: int,
        sparse_steps: int,
        slat_steps: int,
        progress_callback: Optional[Callable],
    ) -> Optional[bytes]:
        """通过 Docker 自部署服务生成"""
        if progress_callback:
            progress_callback(10)

        # 读取图片
        with open(image_path, 'rb') as f:
            image_data = f.read()

        # Docker 部署使用 Gradio API
        api_url = f"{self.docker_url}/api/predict"

        payload = {
            "data": [
                {"data": base64.b64encode(image_data).decode('utf-8'), "name": Path(image_path).name},
                seed,
                texture_size,
                sparse_steps,
                slat_steps,
            ],
        }

        async with aiohttp.ClientSession() as session:
            if progress_callback:
                progress_callback(20)

            async with session.post(
                api_url,
                json=payload,
                timeout=aiohttp.ClientTimeout(total=self.timeout),
            ) as resp:
                if progress_callback:
                    progress_callback(50)

                if resp.status != 200:
                    error_text = await resp.text()
                    raise Exception(f"Docker API 错误 [{resp.status}]: {error_text[:500]}")

                result = await resp.json()

                if progress_callback:
                    progress_callback(75)

                # Gradio 返回格式: { data: [{ name: ..., data: "base64..." }] }
                model_data_raw = (result.get('data') or [{}])[0].get('data', '')
                if not model_data_raw:
                    return None

                # base64 解码
                if isinstance(model_data_raw, str):
                    return base64.b64decode(model_data_raw)

                return model_data_raw

    async def _generate_via_local(self, *args, **kwargs) -> Optional[bytes]:
        """通过本地部署生成（直接调用 Python API）"""
        raise NotImplementedError(
            "本地部署模式需要通过 Python subprocess 调用 TRELLIS.2 CLI。\n"
            "请使用 Docker 或 HuggingFace 模式。"
        )


# 全局服务实例
_trellis2_service: Optional[Trellis2Service] = None


def get_trellis2_service(
    hf_token: str = None,
    deploy_mode: str = "huggingface",
    docker_url: str = "http://localhost:7860",
) -> Trellis2Service:
    """获取 TRELLIS.2 服务实例（单例模式）"""
    global _trellis2_service

    if _trellis2_service is not None:
        return _trellis2_service

    if hf_token is None:
        from app.config import settings
        hf_token = os.getenv('HF_TOKEN', '') or os.getenv('HUGGING_FACE_HUB_TOKEN', '')

    mode = Trellis2DeployMode(deploy_mode) if deploy_mode else Trellis2DeployMode.HUGGINGFACE

    _trellis2_service = Trellis2Service(
        deploy_mode=mode,
        hf_token=hf_token,
        docker_url=docker_url,
    )

    return _trellis2_service
