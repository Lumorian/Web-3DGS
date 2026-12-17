"""
splat_client.py - Node.js splat-transform 服务 HTTP 客户端
替代所有 subprocess CLI 调用，通过 NODE_SERVICE_URL 调用。

🔴 服务位置（改名指引）：
  - 微服务目录：services/splat-convert-service/（原名 backend-node/ 已于 2026-08-11 重命名删除）
  - 启动：node services/splat-convert-service/src/index.js  （见 启动本地开发.bat）
  - 端口：3001  （NODE_SERVICE_URL 见 app/config.py / docker-compose 环境变量）
  - 功能：3D 高斯 Splat 格式转换（PLY→SPZ/SOG/GLB/LOD/MetaJson）

🔴 调用链（避免误删前端老文件）：
  前端界面（模型格式转换 ModelConvertPage）→ /api/v1/settings/model-convert/* （Python 后端）
    → backend/app/api/v1/model_convert.py → 本文件 splat_client.convert_auto()
    → HTTP NODE_SERVICE_URL （Node 微服务）
  ⚠️ 前端【不】直接调用 3001；若删除 services/splat-convert-service/，仅损失 GPU 加速转换，
     model_convert.py 会回退到 CLI（splat-transform），不会整体报错。

🔴 2026-08-26 修复：NODE_SERVICE_URL 不再硬编码 localhost:3001。
   Docker 内后端容器通过 http://web3d-convert:3001 访问转换服务（由 compose 环境变量注入）；
   开发态默认 localhost:3001。必须读环境变量否则 Docker 中永远连不上转换服务。
"""
import os
import httpx
import logging
from typing import Optional

logger = logging.getLogger(__name__)
# ★ 优先读环境变量（Docker compose 注入 http://web3d-convert:3001），开发态默认 localhost:3001
NODE_SERVICE_URL = os.environ.get("NODE_SERVICE_URL", "http://localhost:3001")
# ★ 大文件(如78MB .sog)流式转换需 30-60 分钟：超时须足够大，否则会过早失败并被迫回退本地 CLI(更易OOM)。
# 普通小文件秒级返回，本值仅作兜底上限，避免真卡死时无限等待。
TIMEOUT = 3600

_client: Optional[httpx.AsyncClient] = None

def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(base_url=NODE_SERVICE_URL, timeout=TIMEOUT)
    return _client

async def check_health() -> bool:
    """检查 Node.js 服务是否可用"""
    try:
        resp = await get_client().get("/api/health")
        return resp.status_code == 200
    except Exception as e:
        logger.warning(f"splat-service not available: {e}")
        return False

async def convert_ply_to_sog(input_path: str, output_path: str, sh: int = 3) -> dict:
    """PLY → SOG 超压缩"""
    resp = await get_client().post("/api/convert/ply-to-sog", json={
        "inputPath": input_path, "outputPath": output_path, "sh": sh
    })
    resp.raise_for_status()
    return resp.json()

async def convert_ply_to_compressed(input_path: str, output_path: str, chunks: int = 512) -> dict:
    """PLY → compressed.ply"""
    resp = await get_client().post("/api/convert/auto", json={
        "inputPath": input_path, "outputPath": output_path,
        "options": {"chunks": chunks}
    })
    resp.raise_for_status()
    return resp.json()

async def convert_to_meta(input_path: str, meta_path: str) -> dict:
    """PLY/SPZ → meta.json (流式)"""
    resp = await get_client().post("/api/convert/auto", json={
        "inputPath": input_path, "outputPath": meta_path
    })
    resp.raise_for_status()
    return resp.json()

async def build_lod_single(input_path: str, out_path: str, iters: int = 1) -> dict:
    """生成单级 LOD"""
    resp = await get_client().post("/api/convert/auto", json={
        "inputPath": input_path, "outputPath": out_path,
        "options": {"iters": iters}
    })
    resp.raise_for_status()
    return resp.json()

async def build_lod_merge(lod_files: list, meta_path: str) -> dict:
    """合并 LOD 文件"""
    resp = await get_client().post("/api/convert/auto", json={
        "inputPath": lod_files[0] if lod_files else "",
        "outputPath": meta_path,
        "options": {"type": "lod-merge", "lodFiles": lod_files}
    })
    resp.raise_for_status()
    return resp.json()

async def analyze_ply(input_path: str) -> dict:
    """分析 PLY 文件"""
    resp = await get_client().post("/api/convert/analyze", json={
        "inputPath": input_path
    })
    resp.raise_for_status()
    return resp.json()

async def convert_auto(input_path: str, output_path: str, options: dict = None) -> dict:
    """自动格式转换（根据扩展名推断）"""
    resp = await get_client().post("/api/convert/auto", json={
        "inputPath": input_path, "outputPath": output_path,
        "options": options or {}
    })
    resp.raise_for_status()
    return resp.json()
