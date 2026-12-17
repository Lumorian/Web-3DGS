"""
Web3D - 模型预览数据 API
GET /api/v1/models/{id}/preview → 轻量点云数据
GET /api/v1/models/{id}/lightweight-viewer → SuperSplat viewer URL（完整高斯渲染）
"""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.database import get_db
from app.models.model import Model3D
from app.services import preview_service
from app.services import downsample_service
from app.services import sog_service
from loguru import logger
import os

router = APIRouter(tags=["模型预览"])


@router.get("/models/{model_id}/preview")
async def get_model_preview(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    生成模型轻量预览数据（无认证）
    为大型 3D 文件（PLY 数百MB）降采样到 50K 点云
    返回 JSON: { vertices: Float32Array, colors: Float32Array, count: int }
    """
    result = await db.execute(select(Model3D).where(Model3D.id == model_id))
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")
    
    try:
        data = preview_service.generate_preview(model.model_url)
        
        if 'error' in data:
            # 如果是 SPZ 或其他格式返回错误，仍有 file_size 等信息
            return {
                'ok': False,
                'format': data.get('format', 'unknown'),
                'file_size': data.get('file_size', 0),
                'message': data.get('error', ''),
                'vertices': [],
                'colors': [],
                'count': 0
            }
        
        return {
            'ok': True,
            'format': data.get('format', 'ply'),
            'file_size': data.get('file_size', 0),
            'total': data.get('total', 0),
            'count': data.get('count', 0),
            'vertices': data.get('vertices', []),
            'colors': data.get('colors', []),
        }
        
    except Exception as e:
        logger.error(f"Preview generation failed for {model_id}: {e}")
        raise HTTPException(
            status_code=500,
            detail=f"Preview generation failed: {str(e)}"
        )


@router.get("/models/{model_id}/lightweight-viewer")
async def get_lightweight_viewer(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    生成 SuperSplat viewer URL

    根据模型格式分流：
    - PLY（有 supersplat 压缩纹理）: 指向 meta.json → SogParser 自动加载同目录 .webp
    - SPZ: 直接指向源文件
    - PLY（无压缩纹理）: 降采样后备
    - 其他格式: 返回不支持
    """
    result = await db.execute(select(Model3D).where(Model3D.id == model_id))
    model = result.scalar_one_or_none()

    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    try:
        fmt = (model.format or '').lower()

        # ===== SPZ 格式：直接指向源文件 =====
        if fmt == 'spz':
            viewer_url = (
                f"/app/supersplat-viewer/index.html"
                f"?content={model.model_url}&webgl"
            )
            return {
                'ok': True,
                'url': viewer_url,
                'format': 'spz',
                'original_size': model.file_size or 0,
                'message': 'SPZ 格式，直接渲染'
            }

        # ===== PLY 格式 =====
        if fmt == 'ply':
            # 方案 A（首选）: 使用 splat-transform 压缩纹理（meta.json + .webp）
            # supersplat-viewer 的 SogParser 原生支持此格式
            # 无需降采样，保留全部高斯点，GPU 纹理直接渲染
            meta_url = sog_service.get_meta_json_url(model.model_url)
            if meta_url:
                viewer_url = (
                    f"/app/supersplat-viewer/index.html"
                    f"?content={meta_url}&webgl"
                )
                return {
                    'ok': True,
                    'url': viewer_url,
                    'format': 'gsplat_compressed',
                    'original_size': model.file_size or 0,
                    'message': 'splat-transform 压缩纹理（meta.json + webp），GPU 直接渲染'
                }

            # 方案 B（后备）: 降采样 PLY
            logger.warning(
                f"[preview] 无压缩纹理，回退到降采样: {model_id}"
            )
            data = downsample_service.generate_lightweight_preview(
                model.model_url
            )

            if 'error' in data:
                return {
                    'ok': False,
                    'message': data.get('error', ''),
                    'url': ''
                }

            preview_path = data.get('preview_path', '')
            preview_name = os.path.basename(preview_path) if preview_path else ''

            viewer_url = (
                f"/app/supersplat-viewer/index.html"
                f"?content=/static/previews/{preview_name}&webgl"
            )

            return {
                'ok': True,
                'url': viewer_url,
                'format': 'ply',
                'original_splats': data.get('original_splats', 0),
                'downsampled_splats': data.get('downsampled_splats', 0),
                'original_size': data.get('original_size', 0),
                'preview_size': data.get('preview_size', 0),
                'compression_ratio': data.get('compression_ratio', ''),
                'message': (
                    f'降采样 {data.get("original_splats", 0)} '
                    f'→ {data.get("downsampled_splats", 0)} splats, '
                    f'压缩至 {data.get("compression_ratio", "")}'
                )
            }

        # ===== 其他格式：暂不支持 =====
        return {
            'ok': False,
            'url': '',
            'format': fmt,
            'message': (
                f'暂不支持 {fmt.upper()} 格式的3D渲染，'
                f'仅支持 PLY(高斯溅射) 和 SPZ(压缩溅射)'
            )
        }

    except Exception as e:
        logger.error(f"Lightweight viewer failed for {model_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))
