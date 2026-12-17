"""
Web3D - 压缩纹理渲染服务
将 PLY model_url 映射为 supersplat-viewer 原生支持的 meta.json 加载

supersplat-viewer 的 SogParser 原生支持：
  content=.../meta.json → 自动下载同目录下的 .webp 纹理文件
  → GPU 纹理加载 → 完整高斯渲染

不需要打包 .sog，不需要降采样 PLY。
"""
import os
from typing import Optional
from loguru import logger

# 项目根目录（web3D/）
PROJECT_DIR = os.path.abspath(os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(__file__))), ".."
))
# supersplat 模型根目录
SUPERSPLAT_DIR = os.path.join(PROJECT_DIR, "models", "supersplat")


def get_meta_json_url(model_url: str) -> Optional[str]:
    """
    根据 model_url（如 /static-models/supersplat/{id}/output.ply）
    找到对应的 meta.json URL

    supersplat-viewer 的 SogParser 在加载 meta.json 后，
    会自动在同目录寻找 .webp 纹理文件进行 GPU 纹理渲染。

    返回: /static-models/supersplat/{id}/meta.json 或 None
    """
    if not model_url:
        return None

    # 从 model_url 提取 supersplat 目录 ID
    relative = model_url.replace('/static-models/', '', 1)
    parts = relative.replace('\\', '/').split('/')

    try:
        idx = parts.index('supersplat')
        if idx + 1 < len(parts):
            sp_id = parts[idx + 1]
            sp_dir = os.path.join(SUPERSPLAT_DIR, sp_id)
            meta_path = os.path.join(sp_dir, 'meta.json')

            if os.path.isfile(meta_path):
                return f"/static-models/supersplat/{sp_id}/meta.json"

            logger.warning(f"[sog] meta.json 不存在: {meta_path}")
            return None
    except ValueError:
        pass

    return None
