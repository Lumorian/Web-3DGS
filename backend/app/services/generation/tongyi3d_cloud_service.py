"""
阿里通义3D云端API服务

官方文档: https://help.aliyun.com/zh/model-studio/3d-generation
API域名: dashscope.aliyuncs.com
认证方式: Bearer Token (API Key)

支持模型：
- tongyi-3d-v1: 通义3D标准版（图生3D / 文生3D）
- 文本/图片输入 → GLB/OBJ 输出

特点：
- 阿里云DashScope平台
- 异步任务模式：提交 → 轮询 → 下载
- 按量付费
"""
import time
import os
import asyncio
import json
import base64
import logging
from pathlib import Path
from typing import Dict, Any, Optional, Callable

import aiohttp

logger = logging.getLogger(__name__)


class Tongyi3DCloudService:
    """阿里通义3D云端API服务

    使用 DashScope API 调用通义3D生成服务
    文档：https://help.aliyun.com/zh/model-studio/3d-generation
    """

    # DashScope API 端点
    DEFAULT_ENDPOINT = "dashscope.aliyuncs.com"
    SUBMIT_ENDPOINT = "/api/v1/services/aigc/3d-generation/generation"
    TASK_ENDPOINT = "/api/v1/tasks/{task_id}"

    def __init__(
        self,
        api_key: str,
        model: str = "tongyi-3d-v1",
        endpoint: str = "",
        timeout: int = 300,
    ):
        """
        Args:
            api_key: 阿里云DashScope API Key
            model: 模型版本
                - tongyi-3d-v1: 通义3D标准版
            endpoint: API域名（可选，默认 dashscope.aliyuncs.com）
            timeout: 请求超时时间（秒）
        """
        self.api_key = api_key
        self.model = model or "tongyi-3d-v1"
        self.timeout = timeout
        self._session: Optional[aiohttp.ClientSession] = None

        host = endpoint.strip() or self.DEFAULT_ENDPOINT
        self.base_url = f"https://{host}"

        logger.info(
            f"[Tongyi3D Cloud] 初始化成功: "
            f"model={self.model}, endpoint={host}"
        )

    async def _get_session(self) -> aiohttp.ClientSession:
        """获取或创建共享 session（复用连接池）"""
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession()
        return self._session

    async def close(self):
        """关闭共享 session"""
        if self._session and not self._session.closed:
            await self._session.close()
            self._session = None

    async def generate(
        self,
        image_path: str = None,
        output_path: str = None,
        prompt: str = None,
        texture_resolution: str = "1024",
        output_format: str = "glb",
        progress_callback: Optional[Callable] = None,
    ) -> Dict[str, Any]:
        """
        提交3D生成任务

        Args:
            image_path: 输入图片路径（图生3D）
            output_path: 输出GLB文件路径
            prompt: 文本提示（文生3D）
            texture_resolution: 纹理分辨率 (512/1024/2048)
            output_format: 输出格式 (glb/obj)
            progress_callback: 进度回调 (0-100)

        Returns:
            dict: { success, output_path, generation_time, task_id, file_size }
        """
        try:
            start_time = time.time()
            logger.info(f"[Tongyi3D Cloud] 开始生成: image={image_path}, prompt={prompt}")

            # Step 1: 提交任务
            task_id = await self._submit_task(
                image_path=image_path,
                prompt=prompt,
                texture_resolution=texture_resolution,
                output_format=output_format,
            )
            logger.info(f"[Tongyi3D Cloud] 任务已提交: {task_id}")

            if progress_callback:
                progress_callback(15)

            # Step 2: 轮询任务状态
            result_data = await self._poll_task(task_id, progress_callback)
            if not result_data:
                return {
                    'success': False,
                    'error': '任务超时或失败',
                    'generation_time': time.time() - start_time,
                }

            if progress_callback:
                progress_callback(85)

            # Step 3: 提取下载 URL
            download_url = result_data.get('output_url')
            if not download_url:
                return {
                    'success': False,
                    'error': '响应中未找到3D模型下载链接',
                    'generation_time': time.time() - start_time,
                }

            # Step 4: 下载模型文件
            model_data = await self._download_result(download_url)
            if not model_data:
                return {
                    'success': False,
                    'error': '下载3D模型失败',
                    'generation_time': time.time() - start_time,
                }

            # Step 5: 保存文件
            output_path_obj = Path(output_path) if output_path else Path(f"./uploads/tongyi3d/{task_id}.glb")
            output_path_obj.parent.mkdir(parents=True, exist_ok=True)
            output_path_obj.write_bytes(model_data)

            elapsed = time.time() - start_time
            file_size = output_path_obj.stat().st_size

            logger.info(
                f"[Tongyi3D Cloud] 生成完成: "
                f"task_id={task_id}, time={elapsed:.2f}s, size={file_size/1024:.1f}KB"
            )

            if progress_callback:
                progress_callback(100)

            return {
                'success': True,
                'output_path': str(output_path_obj),
                'generation_time': elapsed,
                'task_id': task_id,
                'file_size': file_size,
            }

        except Exception as e:
            elapsed = time.time() - start_time
            logger.error(f"[Tongyi3D Cloud] 生成失败: {e}", exc_info=True)
            return {
                'success': False,
                'error': str(e),
                'generation_time': elapsed,
            }

    async def _submit_task(
        self,
        image_path: str = None,
        prompt: str = None,
        texture_resolution: str = "1024",
        output_format: str = "glb",
    ) -> str:
        """提交3D生成任务到 DashScope"""

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        # 构建 input 参数
        model_input: Dict[str, Any] = {}

        if image_path:
            # 图生3D：检查文件存在并读取编码为 base64 data URL
            img_path = Path(image_path)
            if not img_path.exists():
                raise FileNotFoundError(f"图片文件不存在: {image_path}")
            with open(image_path, 'rb') as f:
                img_data = base64.b64encode(f.read()).decode('utf-8')

            # 检测图片格式
            ext = img_path.suffix.lower().lstrip('.')
            mime_map = {'jpg': 'jpeg', 'jpeg': 'jpeg', 'png': 'png', 'webp': 'webp'}
            mime = mime_map.get(ext, 'jpeg')
            model_input['image_url'] = f"data:image/{mime};base64,{img_data}"

        if prompt:
            model_input['prompt'] = prompt

        if not model_input:
            raise ValueError("必须提供 image_path（图生3D）或 prompt（文生3D）")

        body = {
            "model": self.model,
            "input": model_input,
            "parameters": {
                "texture_resolution": texture_resolution,
                "output_format": output_format,
            }
        }

        url = f"{self.base_url}{self.SUBMIT_ENDPOINT}"
        session = await self._get_session()

        async with session.post(url, headers=headers, json=body, timeout=aiohttp.ClientTimeout(total=60)) as resp:
            result = await resp.json()

            if resp.status != 200:
                error_msg = result.get('message', result.get('code', str(resp.status)))
                raise Exception(f"DashScope API 错误 [{resp.status}]: {error_msg}")

            task_id = result.get('output', {}).get('task_id')
            if not task_id:
                raise Exception(f"响应中未找到 task_id: {json.dumps(result)[:500]}")

            return str(task_id)

    async def _poll_task(
        self,
        task_id: str,
        progress_callback: Optional[Callable] = None,
        poll_interval: int = 5,
        max_retries: int = 60,
    ) -> Optional[Dict[str, Any]]:
        """轮询任务状态"""

        headers = {
            "Authorization": f"Bearer {self.api_key}",
        }

        url = f"{self.base_url}{self.TASK_ENDPOINT.format(task_id=task_id)}"
        session = await self._get_session()

        for attempt in range(max_retries):
            try:
                if progress_callback:
                    # progress: 15% → 80%
                    progress = min(80, 15 + int((attempt / max_retries) * 65))
                    progress_callback(progress)

                async with session.get(url, headers=headers, timeout=aiohttp.ClientTimeout(total=30)) as resp:
                    result = await resp.json()

                    status = result.get('output', {}).get('task_status', 'UNKNOWN')
                    logger.info(
                        f"[Tongyi3D Cloud] 任务状态: {status} "
                        f"(attempt {attempt + 1}/{max_retries})"
                    )

                    if status == 'SUCCEEDED':
                        # 提取结果 URL
                        results = result.get('output', {}).get('results', [])
                        output_url = None
                        for r in results:
                            url_val = r.get('url', '')
                            if url_val:
                                output_url = url_val
                                break

                        return {
                            'task_id': task_id,
                            'output_url': output_url,
                            'raw_response': result,
                        }

                    elif status == 'FAILED':
                        error_code = result.get('output', {}).get('code', 'UNKNOWN')
                        error_msg = result.get('output', {}).get('message', '未知错误')
                        raise Exception(f"任务失败 [{error_code}]: {error_msg}")

                    elif status == 'PENDING':
                        # 继续等待
                        await asyncio.sleep(poll_interval)

                    else:
                        # 'RUNNING' 或其他
                        await asyncio.sleep(poll_interval)

            except Exception as e:
                if "任务失败" in str(e):
                    raise
                logger.warning(f"[Tongyi3D Cloud] 查询异常: {e}")
                await asyncio.sleep(poll_interval)

        raise Exception(f"任务超时: {task_id}（已轮询 {max_retries} 次）")

    async def _download_result(self, download_url: str) -> Optional[bytes]:
        """下载生成结果"""
        logger.info(f"[Tongyi3D Cloud] 下载结果: {download_url}")

        try:
            session = await self._get_session()
            async with session.get(download_url, timeout=aiohttp.ClientTimeout(total=self.timeout)) as resp:
                if resp.status != 200:
                    logger.error(f"[Tongyi3D Cloud] 下载失败: HTTP {resp.status}")
                    return None
                data = await resp.read()
                logger.info(f"[Tongyi3D Cloud] 下载完成: {len(data)} bytes")
                return data
        except Exception as e:
            logger.error(f"[Tongyi3D Cloud] 下载异常: {e}")
            return None

    async def check_balance(self) -> Dict[str, Any]:
        """检查账户余额（DashScope 暂不提供余额查询API）"""
        return {
            'status': 'not_available',
            'message': 'DashScope 暂不提供余额查询 API，请登录阿里云控制台查看',
        }


# 全局服务实例
_tongyi3d_cloud_service: Optional[Tongyi3DCloudService] = None


def get_tongyi3d_cloud(
    api_key: str = None,
    model: str = None,
    endpoint: str = None,
) -> Tongyi3DCloudService:
    """获取阿里通义3D云端服务实例（单例模式）

    Args:
        api_key: 阿里云DashScope API Key
        model: 模型版本
        endpoint: API端点

    Returns:
        Tongyi3DCloudService 实例
    """
    global _tongyi3d_cloud_service

    from app.config import settings

    if api_key is None:
        api_key = getattr(settings, 'TONGYI3D_API_KEY', '') or os.getenv('TONGYI3D_API_KEY', '')

    if model is None:
        model = getattr(settings, 'TONGYI3D_MODEL', 'tongyi-3d-v1')

    if endpoint is None:
        endpoint = getattr(settings, 'TONGYI3D_ENDPOINT', 'dashscope.aliyuncs.com')

    if not api_key:
        raise ValueError(
            "TONGYI3D_API_KEY 未配置，请在 .env 文件中设置。\n"
            "请访问 https://dashscope.console.aliyun.com/ 获取 API Key"
        )

    # 检查是否需要重新创建实例
    need_recreate = (
        _tongyi3d_cloud_service is None
        or _tongyi3d_cloud_service.api_key != api_key
        or _tongyi3d_cloud_service.model != model
    )

    if need_recreate:
        _tongyi3d_cloud_service = Tongyi3DCloudService(
            api_key=api_key,
            model=model,
            endpoint=endpoint,
        )
        logger.info(f"创建 Tongyi3D 云端服务实例，模型: {model}")

    return _tongyi3d_cloud_service
