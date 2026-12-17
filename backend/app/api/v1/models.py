"""
Web3D Backend - 3D模型API路由
3D Model API endpoints with full CRUD operations
"""
from fastapi import APIRouter, Depends, HTTPException, Query, status, UploadFile, File, Form, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import or_, func, select, func as sa_func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.exc import NoSuchTableError, OperationalError, ProgrammingError, DataError
from typing import Optional, Dict, Any
import math
import os
import uuid
import base64
import hashlib
import time
import secrets
import json
import urllib.parse
from pathlib import Path
from datetime import datetime, timezone
import asyncio

from app.database import get_db
from app.models.user import User
from app.models.model import Model3D, ModelLike
from app.models.annotation import Annotation
from app.models.audit_log import AuditLog
from app.schemas.annotation import AnnotationResponse, AnnotationBulkUpdate
from app.schemas.model import (
    ModelCreate,
    ModelUpdate,
    ModelResponse,
    ModelListResponse,
    ModelReviewRequest,
    BatchDeleteRequest,
    BatchReviewRequest,
    ModelStatus,
)
from app.dependencies import get_current_user, require_role
from app.core.quota_guard import require_model_quota
from app.api.v1.settings import _load_model_protection
from app.services.weather_service import get_weather_for_region, WeatherUnavailable
from app.config import settings
from loguru import logger


# 全局版本号（每次发布更新时递增）
_homepage_version: int = int(datetime.utcnow().timestamp())


router = APIRouter()


def _parse_weather_region(s: Optional[str]) -> Optional[dict]:
    """解析 weather_region 列（JSON 文本）为 dict。None/空/非 JSON/非对象 → None（绝不抛出）。

    ★ M-2（2026-08-30）：解析出的 dict 必须满足——city 为非空字符串、lat/lon 为有限数值
    （int/float/数字字符串均可，含 NaN/Infinity/布尔/非数字 → 不合法），不合法返回 None。
    否则 get_weather_for_region 的 `float(region["lat"])` 在 try 外抛 KeyError/ValueError
    → 500（而非 404 NO_REGION / 502 WEATHER_UNAVAILABLE）。
    """
    if not s:
        return None
    obj = s if isinstance(s, dict) else None
    if obj is None:
        try:
            obj = json.loads(s)
        except (ValueError, TypeError):
            return None
    if not isinstance(obj, dict):
        return None
    city = obj.get("city")
    if not (isinstance(city, str) and city.strip()):
        return None
    lat = _norm_float(obj.get("lat"))
    lon = _norm_float(obj.get("lon"))
    if lat is None or lon is None or not (math.isfinite(lat) and math.isfinite(lon)):
        return None
    return obj


async def _log_action(
    db: AsyncSession,
    user: User,
    action: str,
    target_type: str,
    target_id: str,
    target_name: str,
    status: Optional[str] = None,
    detail: Optional[str] = None,
) -> None:
    """写入审计日志（不抛异常，避免影响主流程）。"""
    try:
        db.add(AuditLog(
            user_id=str(user.id) if user else None,
            username=user.username if user else None,
            action=action,
            target_type=target_type,
            target_id=target_id,
            target_name=target_name,
            status=status,
            detail=detail,
        ))
    except Exception as e:
        logger.warning(f"[AuditLog] failed to log {action}: {e}")


@router.get("/public", response_model=ModelListResponse)
async def list_public_models(
    db: AsyncSession = Depends(get_db),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    category: Optional[str] = None,
    show_on_homepage: Optional[bool] = Query(None),
    show_in_gallery: Optional[bool] = Query(None),
):
    """
    公开模型列表（无需登录，仅显示已审核模型）
    Public model list (no auth required, approved models only)
    """
    try:
        query = select(Model3D).where(Model3D.status == "approved")
        
        if category:
            query = query.where(Model3D.category == category)
        
        if show_on_homepage is not None:
            query = query.where(Model3D.show_on_homepage == show_on_homepage)
        
        if show_in_gallery is not None:
            query = query.where(Model3D.show_in_gallery == show_in_gallery)
        
        count_query = select(sa_func.count()).select_from(query.subquery())
        total_result = await db.execute(count_query)
        total = total_result.scalar() or 0
        
        offset = (page - 1) * page_size
        query = query.order_by(Model3D.created_at.desc()).offset(offset).limit(page_size)
        result = await db.execute(query)
        models = result.scalars().all()
        
        total_pages = math.ceil(total / page_size) if total > 0 else 0

        # ★ 动态计算 has_streaming / has_lod，并补全 stream_url 指向 meta.json
        #   避免 format='sog' 但 stream_url 为空时，前端把 .sog 文件直接传给 iframe 导致加载失败。
        from pathlib import Path
        current_file = Path(__file__).resolve()
        project_root = current_file.parent.parent.parent.parent.parent
        model_responses = []
        for model in models:
            resp = ModelResponse.model_validate(model)
            raw_url = model.model_url or ""
            if raw_url.startswith("/static-models/"):
                rel_path = raw_url[len("/static-models/"):]
                model_file = project_root / "models" / rel_path
                model_dir = model_file.parent
                resp.has_streaming = (model_dir / "meta.json").exists()
                resp.has_lod = (model_dir / "lod-meta.json").exists()
                # 若本地存在 meta.json 但数据库 stream_url 未指向 meta.json，则动态修正
                if resp.has_streaming:
                    try:
                        meta_rel = model_dir.relative_to(project_root / "models").as_posix()
                        meta_url = f"/static-models/{meta_rel}/meta.json"
                        current_stream = resp.stream_url or ""
                        if not current_stream.endswith("/meta.json"):
                            resp.stream_url = meta_url
                    except Exception:
                        pass
            model_responses.append(resp)

        return ModelListResponse(
            data=model_responses,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except Exception as e:
        logger.error(f"Failed to list public models: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list public models: {str(e)}"
        )


@router.get("/homepage", response_model=ModelListResponse)
async def list_homepage_models(
    db: AsyncSession = Depends(get_db),
):
    """
    首页模型列表（无需登录，仅返回 show_on_homepage=true 且审核通过的模型）
    按 sort_order 降序排列，并动态计算 has_streaming 字段
    Homepage model list (no auth, show_on_homepage & approved only)
    """
    try:
        query = select(Model3D).where(
            Model3D.status == "approved",
            Model3D.show_on_homepage == True,
        ).order_by(Model3D.sort_order.desc())
        
        count_query = select(sa_func.count()).select_from(query.subquery())
        total_result = await db.execute(count_query)
        total = total_result.scalar() or 0
        
        result = await db.execute(query)
        models = result.scalars().all()

        # ★ 动态计算 has_streaming / has_lod，并补全 stream_url 指向 meta.json
        from pathlib import Path
        current_file = Path(__file__).resolve()
        project_root = current_file.parent.parent.parent.parent.parent
        
        model_responses = []
        for model in models:
            resp = ModelResponse.model_validate(model)
            raw_url = model.model_url or ""
            if raw_url.startswith("/static-models/"):
                rel_path = raw_url[len("/static-models/"):]
                model_file = project_root / "models" / rel_path
                model_dir = model_file.parent
                resp.has_streaming = (model_dir / "meta.json").exists()
                resp.has_lod = (model_dir / "lod-meta.json").exists()
                if resp.has_streaming:
                    try:
                        meta_rel = model_dir.relative_to(project_root / "models").as_posix()
                        meta_url = f"/static-models/{meta_rel}/meta.json"
                        current_stream = resp.stream_url or ""
                        if not current_stream.endswith("/meta.json"):
                            resp.stream_url = meta_url
                    except Exception:
                        pass
            model_responses.append(resp)
        
        return ModelListResponse(
            data=model_responses,
            total=total,
            page=1,
            page_size=total or 50,
            total_pages=1 if total > 0 else 0,
        )
    except Exception as e:
        logger.error(f"Failed to list homepage models: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list homepage models: {str(e)}"
        )


@router.get("/homepage/version")
async def get_homepage_version():
    """
    获取首页配置版本号（无需登录）
    客户端用于校验缓存是否过期，后台发布时自动更新版本号
    GET homepage cache version (no auth)
    """
    global _homepage_version
    return {"version": _homepage_version}


@router.post("/homepage/publish")
async def publish_homepage(
    current_user: User = Depends(require_role("admin")),
):
    """
    发布首页配置（管理员）
    更新版本号，客户端下次访问时将自动清除旧缓存
    Publish homepage configuration (admin only)
    """
    global _homepage_version
    _homepage_version = int(datetime.utcnow().timestamp())
    logger.info(f"Homepage published by {current_user.username}, version={_homepage_version}")
    return {"version": _homepage_version, "message": "首页配置已发布"}


@router.get("", response_model=ModelListResponse)
@router.get("/", response_model=ModelListResponse)
async def list_models(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=500),
    name: Optional[str] = None,
    category: Optional[str] = None,
    status_filter: Optional[str] = Query(None, alias="status"),
    format_filter: Optional[str] = Query(None, alias="format"),
    has_streaming: Optional[bool] = None,  # ★ 流式渲染筛选
    created_by: Optional[str] = None,
    homepage_added: Optional[bool] = Query(None, description="仅返回已加入首页配置的模型（后台官网套件管理用）"),
    show_in_gallery: Optional[bool] = Query(None, description="仅返回已加入画廊展示的模型"),
):
    """
    获取模型列表（分页+筛选）
    Get model list with pagination and filters
    """
    try:
        # 构建查询
        query = select(Model3D)
        
        # 应用筛选条件
        if name:
            query = query.where(Model3D.name.ilike(f"%{name}%"))
        if category:
            query = query.where(Model3D.category == category)
        if status_filter:
            query = query.where(Model3D.status == status_filter)
        if format_filter:
            query = query.where(Model3D.format == format_filter)
        if created_by:
            query = query.where(Model3D.created_by == created_by)
        if homepage_added is not None:
            query = query.where(Model3D.homepage_added == homepage_added)
        if show_in_gallery is not None:
            query = query.where(Model3D.show_in_gallery == show_in_gallery)

        # 非管理员只能看到已审核通过的模型
        if current_user.role not in ["admin", "editor"]:
            query = query.where(Model3D.status == "approved")
        
        # ★ 提前定义 project_root（has_streaming 筛选需要）
        from pathlib import Path
        current_file = Path(__file__).resolve()
        # backend/app/api/v1/models.py -> backend/app/api/v1 -> backend/app/api -> backend/app -> backend -> project_root
        project_root = current_file.parent.parent.parent.parent.parent
        
        # ★ has_streaming 筛选需要在内存中过滤（因为动态计算）
        # 先执行基础查询，再过滤
        if has_streaming is not None:
            # 获取所有模型（不分页）
            all_result = await db.execute(query)
            all_models = all_result.scalars().all()
            
            # 过滤 has_streaming
            filtered_models = []
            for model in all_models:
                raw_url = model.model_url or ""
                has_stream = False
                if raw_url.startswith("/static-models/"):
                    rel_path = raw_url[len("/static-models/"):]
                    model_file = project_root / "models" / rel_path
                    model_dir = model_file.parent
                    has_stream = (model_dir / "meta.json").exists()
                
                if has_streaming == has_stream:
                    filtered_models.append(model)
            
            models = filtered_models
            total = len(filtered_models)
            total_pages = math.ceil(total / page_size) if total > 0 else 0
            
            # 手动分页
            offset = (page - 1) * page_size
            models = models[offset:offset + page_size]
        else:
            # 获取总数
            count_query = select(sa_func.count()).select_from(query.subquery())
            total_result = await db.execute(count_query)
            total = total_result.scalar() or 0
            
            # 分页 - 默认按 sort_order 降序排列（支持拖拽持久化），同权重按创建时间降序
            offset = (page - 1) * page_size
            query = query.order_by(Model3D.sort_order.desc(), Model3D.created_at.desc()).offset(offset).limit(page_size)
            result = await db.execute(query)
            models = result.scalars().all()
            
            # 计算总页数
            total_pages = math.ceil(total / page_size) if total > 0 else 0

        model_responses = []
        for model in models:
            resp = ModelResponse.model_validate(model)
            # 解析 model_url 获取文件目录，检查 meta.json
            raw_url = model.model_url or ""
            if raw_url.startswith("/static-models/"):
                rel_path = raw_url[len("/static-models/"):]
                model_file = project_root / "models" / rel_path
                model_dir = model_file.parent
                resp.has_streaming = (model_dir / "meta.json").exists()
                resp.has_lod = (model_dir / "lod-meta.json").exists()
            model_responses.append(resp)

        return ModelListResponse(
            data=model_responses,
            total=total,
            page=page,
            page_size=page_size,
            total_pages=total_pages,
        )
    except Exception as e:
        logger.error(f"Failed to list models: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list models: {str(e)}"
        )


@router.get("/{model_id}/snapshot")
async def get_model_snapshot(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    获取模型已保存的镜头与海报（免登录，供手机端 viewer 加载时还原机位）
    返回 thumbnail_url、camera_params、model_url、stream_url，离线/无数据时返回空字段。
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id, Model3D.status == "approved")
    )
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    return {
        "id": model.id,
        "name": model.name,
        "display_name": model.display_name,
        "thumbnail_url": model.thumbnail_url or "",
        "camera_params": model.camera_params or "",
        "model_url": model.model_url or "",
        "stream_url": model.stream_url or "",
        "format": model.format,
        "has_streaming": bool(model.stream_url) or (model.format == "streaming"),
    }


@router.get("/stats")
async def get_model_stats(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    获取模型统计信息
    Get model statistics
    """
    # ★ 定义 project_root
    from pathlib import Path
    current_file = Path(__file__).resolve()
    # backend/app/api/v1/models.py -> backend/app/api/v1 -> backend/app/api -> backend/app -> backend -> project_root
    project_root = current_file.parent.parent.parent.parent.parent
    
    # 使用异步查询
    total_result = await db.execute(
        select(func.count(Model3D.id))
    )
    total = total_result.scalar() or 0
    
    pending_result = await db.execute(
        select(func.count(Model3D.id)).where(Model3D.status == "pending")
    )
    pending = pending_result.scalar() or 0
    
    approved_result = await db.execute(
        select(func.count(Model3D.id)).where(Model3D.status == "approved")
    )
    approved = approved_result.scalar() or 0
    
    rejected_result = await db.execute(
        select(func.count(Model3D.id)).where(Model3D.status == "rejected")
    )
    rejected = rejected_result.scalar() or 0
    
    archived_result = await db.execute(
        select(func.count(Model3D.id)).where(Model3D.status == "archived")
    )
    archived = archived_result.scalar() or 0
    
    disabled_result = await db.execute(
        select(func.count(Model3D.id)).where(Model3D.status == "disabled")
    )
    disabled = disabled_result.scalar() or 0
    
    # 按分类统计
    category_result = await db.execute(
        select(Model3D.category, func.count(Model3D.id)).group_by(Model3D.category)
    )
    by_category = {cat: count for cat, count in category_result.all()}
    
    # 总文件大小
    size_result = await db.execute(
        select(func.sum(Model3D.file_size))
    )
    total_size = size_result.scalar() or 0
    
    # ★ 流式模型统计（需要动态计算）
    all_models_result = await db.execute(
        select(Model3D).where(Model3D.status == "approved")
    )
    all_models = all_models_result.scalars().all()
    streaming_count = 0
    for model in all_models:
        raw_url = model.model_url or ""
        if raw_url.startswith("/static-models/"):
            rel_path = raw_url[len("/static-models/"):]
            model_file = project_root / "models" / rel_path
            model_dir = model_file.parent
            if (model_dir / "meta.json").exists():
                streaming_count += 1
    
    return {
        "total": total,
        "pending": pending,
        "approved": approved,
        "rejected": rejected,
        "archived": archived,
        "disabled": disabled,
        "streaming": streaming_count,  # ★ 流式模型数量
        "byCategory": by_category,
        "totalSize": total_size,
    }


@router.get("/{model_id}", response_model=ModelResponse)
async def get_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    获取单个模型详情
    Get single model details
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    # 权限检查：非管理员只能查看已审核通过的模型
    if current_user.role not in ["admin", "editor"] and model.status != "approved":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions to view this model"
        )
    
    return ModelResponse.model_validate(model)


@router.get("/{model_id}/weather")
async def model_weather(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    获取模型所属地区的实时天气（园区大屏天气接入，免登录）。
    未设置天气地区 → 404 NO_REGION；天气上游不可用 → 502 WEATHER_UNAVAILABLE。
    """
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(404, detail={"code": "NOT_FOUND"})
    region = _parse_weather_region(model.weather_region)
    if not region:
        raise HTTPException(404, detail={"code": "NO_REGION", "message": "该模型未设置天气地区"})
    try:
        return await get_weather_for_region(region, region.get("city", ""))
    except WeatherUnavailable as e:
        raise HTTPException(502, detail={"code": "WEATHER_UNAVAILABLE", "message": str(e)}) from e


@router.get("/{model_id}/viewer-settings")
async def get_model_viewer_settings(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    返回 viewer26 引擎用的 settings.json（含 annotations 标注）。

    viewer26 通过 ?settings={url} 参数加载此 JSON。
    标注数据从模型 metadata_json.annotations 读取，自动转换为 viewer26 格式：
      { position: [x,y,z], title: str, text: str }

    用于标注编辑器页面（/annotation-editor）iframe 加载 viewer26 引擎。
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()

    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )

    # ★ 默认 settings.json 结构（viewer26 v2 格式）
    settings = {
        "version": 2,
        "tonemapping": "aces",
        "highPrecisionRendering": False,
        "background": {"color": [0, 0, 0]},
        "postEffectSettings": {
            "sharpness": {"enabled": True, "amount": 0.3},
            "bloom": {"enabled": True, "intensity": 0.2, "blurLevel": 2},
            "grading": {"enabled": False, "brightness": 0, "contrast": 1, "saturation": 1, "tint": [1, 1, 1]},
            "vignette": {"enabled": True, "intensity": 0.15, "inner": 0.3, "outer": 0.75, "curvature": 1},
            "fringing": {"enabled": False, "intensity": 0.5},
        },
        "animTracks": [],
        "cameras": [],
        "annotations": [],
        "startMode": "default",
    }

    # ★ 2026-09-08 修复「热点标注偏离原位」：settings.annotations 此前是引擎原生标注系统
    #   （m04 Annotation，官方）的数据源——但与 m13（ann:sync 方案A）渲染的是同一批 DB 标注，
    #   m04 的坐标解释（实体/世界坐标）与 m13（模型局部×模型变换）不一致 → 双渲染且偏移
    #   （实测：同 pin 两处渲染差 ~20px，"1"卡出现在原生锚点处=偏离原位）。
    #   方案A后标注渲染统一由 m13 承担（前端 ann:sync 下发），原生系统不再供数（留空列表），
    #   彻底消除双渲染与偏移；如回退官方原生标注系统，恢复本段（_load_active_annotations → settings.annotations）。
    # 空注释占位：原生标注数据已停用（列表保持 []）

    # ★ 如果 metadata_json.renderConfig 有 camera/transform 等也合并
    meta = model.metadata_json or {}
    render_config = meta.get("renderConfig", {}) if isinstance(meta, dict) else {}
    if isinstance(render_config, dict):
        if render_config.get("camera"):
            settings["cameras"] = [render_config["camera"]]
        # ★ 2026-09-01：WASD 移动速度（编辑器「设置」落库 metadata_json.renderConfig.walkSpeed）
        ws = render_config.get("walkSpeed")
        if isinstance(ws, (int, float)) and not isinstance(ws, bool) and ws > 0:
            settings["walkSpeed"] = float(ws)
        # ★ 2026-09-06：视角限制（航拍范围）——编辑器「设置」落库 metadata_json.renderConfig.aerial；
        #   引擎侧 m05 aerialNormalize 负责规范化（非法字段 → null，enabled=false），此处直传不消毒
        aerial = render_config.get("aerial")
        if isinstance(aerial, dict):
            settings["aerial"] = aerial

        # ★ 2026-09-15：入场扩散动画（泼溅模型径向显隐）——编辑器「设置」落库
        #   metadata_json.renderConfig.intro；此处直传不消毒，比例/秒的规范化由引擎侧 m14 负责
        #   （与 aerial 同款约定）。enabled:false 也要透传，引擎据此不播。
        intro = render_config.get("intro")
        if isinstance(intro, dict):
            settings["intro"] = intro

    # ★ 设置正确的响应头（允许跨域 iframe 加载）
    from fastapi.responses import JSONResponse
    return JSONResponse(
        content=settings,
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Access-Control-Allow-Origin": "*",
        },
    )


def _norm_float(v, default=None):
    """把 int/float/数字字符串统一转 float；非法/None 返回 default。"""
    if v is None:
        return default
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    try:
        return float(str(v))
    except (TypeError, ValueError):
        return default


def _norm_int(v, default=0):
    """把 int/数字字符串统一转 int；非法/None 返回 default。"""
    if v is None:
        return default
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return int(v)
    try:
        return int(str(v))
    except (TypeError, ValueError):
        return default


async def _load_active_annotations(db: AsyncSession, model_id: str) -> list:
    """读取模型活跃标注（软删除外），按 sort_order/id 排序，返回前端 payload 列表。
    表尚未建（生产未跑迁移/首次启动）时兜底返回空，绝不 500 拖垮 viewer。"""
    try:
        res = await db.execute(
            select(Annotation).where(
                Annotation.model_id == model_id,
                Annotation.deleted_at.is_(None),
            ).order_by(Annotation.sort_order, Annotation.id)
        )
        return [r.to_payload() for r in res.scalars().all()]
    except (NoSuchTableError, OperationalError, ProgrammingError, DataError) as e:
        logger.warning(f"[annotations] model_annotations 表暂不可用，回退空列表: {e}")
        return []


@router.get("/{model_id}/annotations", response_model=AnnotationResponse)
async def list_annotations(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    读取模型标注（公开，已发布模型可被 showcase / viewer26 读取）。
    表优先；表为空再回退 metadata_json.annotations（向后兼容，直至 P5 完全切表）。
    """
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    items = await _load_active_annotations(db, model_id)
    if not items and isinstance(model.metadata_json, dict):
        items = model.metadata_json.get("annotations", []) or []
    return AnnotationResponse(success=True, total=len(items), data=items)


@router.put("/{model_id}/annotations", response_model=AnnotationResponse)
async def replace_annotations(
    model_id: str,
    payload: AnnotationBulkUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    整集替换（编辑器保存）。单事务：upsert 传入项 + 软删本模型中缺失项。
    version 自增（乐观锁基础，P3 起前端带 version 强校验）。
    """
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    # 权限校验：与 update_model 一致——只能改自己创建的模型，除非是管理员或编辑者
    if model.created_by != current_user.id and current_user.role not in ("admin", "editor"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")

    incoming_ids: set = set()
    for item in payload.items:
        if not isinstance(item, dict):
            continue
        aid = str(item.get("id") or uuid.uuid4())
        if aid in incoming_ids:
            continue  # 防同一 id 多次出现 → 同 id 插入多条活跃行（脏数据）
        incoming_ids.add(aid)
        existing = (await db.execute(
            # ★ 2026-09-08 修复：历史脏数据存在「同 (model_id, annotation_id) 多条活跃行」，
            #   scalar_one_or_none() 抛 MultipleResultsFound → 保存 500。取最新一条（id desc）即可。
            select(Annotation).where(
                Annotation.model_id == model_id,
                Annotation.annotation_id == aid,
                Annotation.deleted_at.is_(None),
            ).order_by(Annotation.id.desc()).limit(1)
        )).scalar_one_or_none()
        if existing:
            existing.data = item
            existing.parent_id = item.get("parentId")
            existing.level = _norm_int(item.get("level"))
            existing.kind = str(item.get("type") or "pin")
            existing.min_dist = _norm_float(item.get("minDist"))
            existing.max_dist = _norm_float(item.get("maxDist"))
            existing.sort_order = _norm_int(item.get("sortOrder"))
            existing.version = (existing.version or 1) + 1
            existing.deleted_at = None
            existing.updated_at = func.now()
        else:
            db.add(Annotation(
                annotation_id=aid, model_id=model_id, tenant_id=model.tenant_id,
                parent_id=item.get("parentId"),
                level=_norm_int(item.get("level")),
                kind=str(item.get("type") or "pin"),
                min_dist=_norm_float(item.get("minDist")),
                max_dist=_norm_float(item.get("maxDist")),
                sort_order=_norm_int(item.get("sortOrder")),
                data=item, created_by=str(current_user.id), version=1,
            ))

    # 软删本模型中不在传入集内的活跃标注（空传入集=清空全部；显式分支避免依赖
    # SQLAlchemy 空集合 notin_ 的方言语义）
    soft_delete = Annotation.__table__.update().where(
        Annotation.model_id == model_id,
        Annotation.deleted_at.is_(None),
    )
    if incoming_ids:
        soft_delete = soft_delete.where(Annotation.annotation_id.notin_(list(incoming_ids)))
    await db.execute(soft_delete.values(deleted_at=func.now()))
    await db.flush()
    # ★ 2026-09-08 修复：保存成功 → 令发布快照失效（回退活跃表）。
    #   此前只读页/展厅（fetchPublished 优先）永远读上次显式发布的老快照，
    #   "保存后展厅仍是旧样子"。重新发布（POST /publish）会再生成快照。
    try:
        meta = model.metadata_json if isinstance(model.metadata_json, dict) else dict(model.metadata_json or {})
        if meta.get("published") is not None:
            meta = dict(meta)
            meta.pop("published", None)
            model.metadata_json = meta
            await db.flush()
    except Exception:  # 快照失效失败不影响主保存（主真源=表）
        logger.warning(f"[annotations] 发布快照失效失败 model={model_id}", exc_info=True)
    items = await _load_active_annotations(db, model_id)
    return AnnotationResponse(success=True, total=len(items), data=items)


@router.post("/{model_id}/annotations", response_model=AnnotationResponse)
async def add_annotation(
    model_id: str,
    item: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """新增单条标注（后台/编辑器增量添加）。"""
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    if model.created_by != current_user.id and current_user.role not in ("admin", "editor"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    aid = str(item.get("id") or uuid.uuid4())
    # 幂等：同 id 已存在活跃标注则更新（避免 POST 重复产生同 id 多行）
    existing = (await db.execute(
        # ★ 2026-09-08 修复：同 PUT 注——容错历史重复活跃行，取最新一条。
        select(Annotation).where(
            Annotation.model_id == model_id,
            Annotation.annotation_id == aid,
            Annotation.deleted_at.is_(None),
        ).order_by(Annotation.id.desc()).limit(1)
    )).scalar_one_or_none()
    if existing:
        existing.data = item
        existing.parent_id = item.get("parentId")
        existing.level = _norm_int(item.get("level"))
        existing.kind = str(item.get("type") or "pin")
        existing.min_dist = _norm_float(item.get("minDist"))
        existing.max_dist = _norm_float(item.get("maxDist"))
        existing.sort_order = _norm_int(item.get("sortOrder"))
        existing.version = (existing.version or 1) + 1
        existing.updated_at = func.now()
    else:
        db.add(Annotation(
            annotation_id=aid, model_id=model_id, tenant_id=model.tenant_id,
            parent_id=item.get("parentId"),
            level=_norm_int(item.get("level")),
            kind=str(item.get("type") or "pin"),
            min_dist=_norm_float(item.get("minDist")),
            max_dist=_norm_float(item.get("maxDist")),
            sort_order=_norm_int(item.get("sortOrder")),
            data=item, created_by=str(current_user.id), version=1,
        ))
    await db.flush()
    items = await _load_active_annotations(db, model_id)
    return AnnotationResponse(success=True, total=len(items), data=items)


@router.delete("/{model_id}/annotations/{annotation_id}", response_model=AnnotationResponse)
async def delete_annotation(
    model_id: str,
    annotation_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """软删单条标注。"""
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    if model.created_by != current_user.id and current_user.role not in ("admin", "editor"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")
    await db.execute(
        Annotation.__table__.update().where(
            Annotation.model_id == model_id,
            Annotation.annotation_id == annotation_id,
            Annotation.deleted_at.is_(None),
        ).values(deleted_at=func.now())
    )
    await db.flush()
    items = await _load_active_annotations(db, model_id)
    return AnnotationResponse(success=True, total=len(items), data=items)


# ============ 发布快照（Phase 4 · 商业化闭环） ============
# 发布 = 把当前 model_annotations 表标注快照进 models_3d.metadata_json.published（JSON，零迁移），
# 供只读展示页 /view/:modelId 读取（annotation:sync 下发）；并写审计日志（action=publish）。

@router.post("/{model_id}/publish")
async def publish_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """发布模型标注快照：annotations 快照 → metadata_json.published，写审计日志。"""
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    if model.created_by != current_user.id and current_user.role not in ("admin", "editor"):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient permissions")

    annotations = await _load_active_annotations(db, model_id)
    meta = dict(model.metadata_json or {})
    prev_version = int((meta.get("published") or {}).get("version", 0))
    snapshot = {
        "annotations": annotations,
        "published_by": current_user.username,
        "published_at": datetime.now(timezone.utc).isoformat(),
        "version": prev_version + 1,
    }
    meta["published"] = snapshot
    model.metadata_json = meta
    await db.flush()

    await _log_action(
        db, current_user, action="publish", target_type="model",
        target_id=model.id, target_name=model.name,
        status="published", detail=f"version={snapshot['version']}, annotations={len(annotations)}",
    )
    await db.commit()
    return {"success": True, "published": snapshot}


@router.get("/{model_id}/published")
async def get_published_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """读取发布快照（无鉴权，供展示页 / 嵌入 iframe 只读访问）。未发布返回 404。"""
    model = (await db.execute(select(Model3D).where(Model3D.id == model_id))).scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    published = (model.metadata_json or {}).get("published")
    if not published:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not published yet")
    return {"success": True, "published": published}


@router.post("/", response_model=ModelResponse, status_code=status.HTTP_201_CREATED)
async def create_model(
    model_data: ModelCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    _: bool = Depends(require_model_quota),
):
    """
    创建新模型
    Create new 3D model
    """
    # 写入租户ID（如果当前用户关联了租户）
    tenant_id = current_user.tenant_id
    new_model = Model3D(
        name=model_data.name,
        description=model_data.description,
        category=model_data.category.value,
        format=model_data.format.value,
        model_url=model_data.model_url,
        thumbnail_url=model_data.thumbnail_url,
        file_size=model_data.file_size,
        polygon_count=model_data.polygon_count,
        texture_count=model_data.texture_count,
        tags=model_data.tags,
        metadata_json=model_data.metadata_json,
        created_by=current_user.id,
        tenant_id=tenant_id,  # 租户隔离
        status="pending",  # 新建模型默认为待审核状态
    )
    
    db.add(new_model)
    await db.flush()
    await db.refresh(new_model)
    # 不手动commit，由 get_db 依赖自动处理
    
    logger.info(f"Model created: {new_model.name} by {current_user.username}")

    await _log_action(
        db, current_user, "upload", "model", str(new_model.id),
        new_model.name or new_model.id, status="pending",
        detail=f"通过表单创建模型，format={new_model.format}",
    )

    return ModelResponse.model_validate(new_model)


@router.put("/{model_id}", response_model=ModelResponse)
async def update_model(
    model_id: str,
    model_data: ModelUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    更新模型信息
    Update model information
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    # 权限检查：只能修改自己创建的模型，除非是管理员或编辑者
    if (
        model.created_by != current_user.id
        and current_user.role not in ["admin", "editor"]
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions"
        )
    
    # 更新字段
    update_data = model_data.model_dump(exclude_unset=True)

    # ★ weather_region：dict 转 JSON 文本落库（Text 列）；None/缺省不覆盖（显式传 null 则清空）
    if "weather_region" in update_data:
        raw_region = update_data.pop("weather_region")
        model.weather_region = json.dumps(raw_region, ensure_ascii=False) if raw_region is not None else None

    for key, value in update_data.items():
        setattr(model, key, value)
    
    await db.flush()
    await db.refresh(model)
    
    logger.info(f"Model updated: {model.name} by {current_user.username}")

    # 仅当状态/关键字段变化时记录审计日志，避免频繁编辑产生噪音
    changed_status = update_data.get("status")
    if changed_status and changed_status != getattr(model, "_previous_status", None):
        action = "approve" if changed_status == "approved" else "reject" if changed_status == "rejected" else "update"
        await _log_action(
            db, current_user, action, "model", model_id,
            model.name or model_id, status=changed_status,
            detail=f"模型状态变更为 {changed_status}",
        )
    elif any(k in update_data for k in ("name", "display_name", "category", "tags", "model_url")):
        await _log_action(
            db, current_user, "update", "model", model_id,
            model.name or model_id, status=model.status,
            detail="更新模型基础信息",
        )

    return ModelResponse.model_validate(model)


@router.delete("/{model_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    删除模型
    Delete 3D model
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    # 权限检查：只能删除自己创建的模型，除非是管理员
    if model.created_by != current_user.id and current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Insufficient permissions"
        )
    
    await _log_action(
        db, current_user, "delete", "model", model_id,
        model.name or model_id, status=model.status,
        detail=f"删除模型，format={model.format}",
    )

    await db.delete(model)

    logger.info(f"Model deleted: {model.name} by {current_user.username}")

    return None


@router.post("/{model_id}/review", response_model=ModelResponse)
async def review_model(
    model_id: str,
    review_data: ModelReviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """
    审核模型（仅管理员和编辑者）
    Review model (admin and editor only)
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    # 更新审核信息
    model.status = review_data.status.value
    model.reviewed_by = current_user.id
    model.reviewed_at = datetime.utcnow()
    
    if review_data.status == ModelStatus.REJECTED and review_data.rejection_reason:
        model.rejection_reason = review_data.rejection_reason
    elif review_data.status != ModelStatus.REJECTED:
        model.rejection_reason = None
    
    await db.flush()
    await db.refresh(model)
    
    logger.info(f"Model reviewed: {model.name} -> {model.status} by {current_user.username}")

    action = "approve" if review_data.status == ModelStatus.APPROVED else "reject" if review_data.status == ModelStatus.REJECTED else "review"
    await _log_action(
        db, current_user, action, "model", model_id,
        model.name or model_id, status=model.status,
        detail=review_data.rejection_reason if review_data.rejection_reason else None,
    )

    return ModelResponse.model_validate(model)


@router.post("/batch-delete")
async def batch_delete_models(
    payload: BatchDeleteRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    批量删除模型（管理员）
    Batch delete models (admin only)
    """
    ids = payload.ids
    result = await db.execute(
        select(Model3D).where(Model3D.id.in_(ids))
    )
    models = result.scalars().all()

    if not models:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No models found with provided IDs"
        )

    for model in models:
        # 先记录审计日志再删除
        await _log_action(
            db, current_user, "delete", "model", str(model.id),
            model.name or str(model.id), status=model.status,
            detail=f"批量删除，format={model.format}",
        )

        # 删除模型文件（如果是 models/ 目录下的）
        old_url = model.model_url or ''
        if old_url.startswith('/static-models/'):
            current_dir = os.path.dirname(os.path.abspath(__file__))
            # ★ 2026-08-24 修复: os.path.dirname(abspath(__file__)) 已剥掉文件名，
            #   current_dir=backend/app/api/v1, 上溯4层即到项目根 web3D/。
            #   此前误写5层 → project_root=D:/HBuilderProjects → 文件落错盘 models/ → /static-models 404。
            project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
            models_dir = os.path.join(project_root, "models")
            old_filename = urllib.parse.unquote(old_url[len('/static-models/'):])
            old_path = os.path.join(models_dir, old_filename)
            if os.path.exists(old_path):
                try:
                    os.remove(old_path)
                except Exception as e:
                    logger.warning(f"Failed to remove file {old_path}: {e}")

        await db.delete(model)

    logger.info(f"Batch deleted {len(models)} models by {current_user.username}")

    return {"message": f"成功删除 {len(models)} 个模型"}


@router.post("/batch-review")
async def batch_review(
    review_data: BatchReviewRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin", "editor")),
):
    """
    批量审核模型
    Batch review models
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id.in_(review_data.ids))
    )
    models = result.scalars().all()
    
    if not models:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No models found with provided IDs"
        )
    
    for model in models:
        model.status = review_data.status.value
        model.reviewed_by = current_user.id
        model.reviewed_at = datetime.utcnow()

        if review_data.status == ModelStatus.REJECTED and review_data.rejection_reason:
            model.rejection_reason = review_data.rejection_reason
        elif review_data.status != ModelStatus.REJECTED:
            model.rejection_reason = None

        action = "approve" if review_data.status == ModelStatus.APPROVED else "reject" if review_data.status == ModelStatus.REJECTED else "review"
        await _log_action(
            db, current_user, action, "model", str(model.id),
            model.name or str(model.id), status=model.status,
            detail=review_data.rejection_reason if review_data.rejection_reason else None,
        )

    logger.info(f"Batch review performed on {len(models)} models by {current_user.username}")

    return {"message": f"Successfully reviewed {len(models)} models"}


@router.patch("/{model_id}/archive")
async def archive_model(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    归档模型（仅管理员）
    Archive model (admin only)
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    model.status = "archived"
    
    logger.info(f"Model archived: {model.name} by {current_user.username}")
    
    return {"message": "Model archived successfully"}


@router.patch("/{model_id}/toggle-visibility")
async def toggle_model_visibility(
    model_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    切换模型可见性（启用/禁用）
    只有已审核通过的模型可以切换
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    
    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )
    
    if model.status == "approved":
        model.status = "disabled"
    elif model.status == "disabled":
        model.status = "approved"
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="只能切换启用/禁用状态的模型（当前状态：{model.status}）"
        )
    
    model.reviewed_by = current_user.id
    model.reviewed_at = datetime.utcnow()
    
    logger.info(f"Model visibility toggled: {model.name} -> {model.status} by {current_user.username}")
    
    return {"message": "可见性已切换", "status": model.status}


@router.post("/{model_id}/file", response_model=ModelResponse)
async def replace_model_file(
    model_id: str,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    替换模型文件（管理员）
    上传新文件替换模型的现有文件
    Replace model file (admin only)
    """
    # 1. 查找模型
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()

    if not model:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Model not found"
        )

    # 2. 校验文件扩展名
    VALID_EXTENSIONS = {'.glb', '.gltf', '.ply', '.spz', '.obj', '.fbx', '.stl', '.splat', '.sog'}
    original_filename = file.filename or 'model.bin'
    ext = os.path.splitext(original_filename)[1].lower()

    if ext not in VALID_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的模型格式: {ext}，支持的格式: {', '.join(VALID_EXTENSIONS)}"
        )

    # 3. 确定保存路径
    current_dir = os.path.dirname(os.path.abspath(__file__))
    # ★ 2026-08-24 修复: current_dir=backend/app/api/v1, 上溯4层到项目根 web3D/
    #   （此前误写5层 → 文件写到 D:/HBuilderProjects/models/，与 /static-models 挂载目录不一致 → 404）
    project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
    models_dir = os.path.join(project_root, "models")
    os.makedirs(models_dir, exist_ok=True)

    # 沿用原模型所在的子目录（如 ztx/），避免把子目录模型覆盖到根目录导致 URL 错位
    old_url = model.model_url or ''
    old_rel = urllib.parse.unquote(old_url[len('/static-models/'):]) if old_url.startswith('/static-models/') else ''
    old_subdir = os.path.dirname(old_rel)  # 例如 'ztx' 或 ''
    target_dir = os.path.join(models_dir, old_subdir) if old_subdir else models_dir
    os.makedirs(target_dir, exist_ok=True)

    # 4. 生成唯一文件名（保留模型ID前缀防止冲突）
    safe_filename = f"{model.id[:8]}_{original_filename}"

    # 5. 保存新文件
    try:
        content = await file.read()
        file_path = os.path.join(target_dir, safe_filename)
        with open(file_path, "wb") as f:
            f.write(content)
        logger.info(f"File replaced for model {model.id}: {file_path} ({len(content)} bytes)")
    except Exception as e:
        logger.error(f"Failed to save replacement file: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"文件保存失败: {str(e)}"
        )

    # 6. 删除旧文件（如果是 models/ 目录下的）
    old_url = model.model_url or ''
    if old_url.startswith('/static-models/'):
        old_filename = urllib.parse.unquote(old_url[len('/static-models/'):])
        old_path = os.path.join(models_dir, old_filename)
        if os.path.exists(old_path):
            try:
                os.remove(old_path)
                logger.info(f"Old file removed: {old_path}")
            except Exception as e:
                logger.warning(f"Failed to remove old file {old_path}: {e}")

    # 7. 更新模型记录（保持子目录，与磁盘位置一致）
    new_rel = os.path.relpath(file_path, models_dir).replace("\\", "/")
    model.model_url = f"/static-models/{urllib.parse.quote(new_rel)}"
    model.file_size = len(content)
    model.format = ext.lstrip('.')

    await db.flush()
    await db.refresh(model)

    logger.info(f"Model file replaced: {model.name} by {current_user.username}")

    await _log_action(
        db, current_user, "update", "model", model_id,
        model.name or model_id, status=model.status,
        detail=f"替换模型文件为 {safe_filename}，format={model.format}",
    )

    return ModelResponse.model_validate(model)


def _find_existing_model_file(
    models_dir: str, filename: str, size: int, content: bytes
) -> Optional[str]:
    """★ 2026-08-24 新增：模型文件去重（引用优先，复制兜底）。

    在 models/ 下（含 ztx/converted/opensplat 等所有子目录）递归查找
    同名 + 同大小 + 内容 SHA-256 一致的已存在文件：
      - 命中 → 返回其相对路径（posix 风格，如 "ztx/香港科技大学.sog"），调用方只登记引用不写盘
      - 未命中 → 返回 None，调用方正常落盘
    判定策略（兼顾速度与严谨）：
      1. 按文件名粗筛（os.walk 遍历，O(n) 文件名匹配，快）
      2. 同大小再细筛（跳过大小不同的文件，避免读大文件）
      3. 仅疑似命中才读盘算 SHA-256 与上传内容比对（最终确认，防"同名同大小但内容不同"巧合）
    """
    if not size or not content:
        return None
    import hashlib

    digest = hashlib.sha256(content).hexdigest()
    for dirpath, _dirs, filenames in os.walk(models_dir):
        if filename not in filenames:
            continue
        candidate = os.path.join(dirpath, filename)
        try:
            if os.path.getsize(candidate) != size:
                continue
            with open(candidate, "rb") as f:
                if hashlib.sha256(f.read()).hexdigest() == digest:
                    rel = os.path.relpath(candidate, models_dir).replace("\\", "/")
                    return rel
        except OSError:
            continue
    return None


@router.post("/upload", response_model=ModelResponse, status_code=status.HTTP_201_CREATED)
async def upload_model(
    request: Request,
    file: UploadFile = File(...),
    category: Optional[str] = Form(None),
    display_name: Optional[str] = Form(None),
    icon: Optional[str] = Form(None),
    color_hex: Optional[str] = Form(None),
    show_on_homepage: Optional[bool] = Form(None),
    homepage_added: Optional[bool] = Form(None),
    sort_order: Optional[int] = Form(None),
    metadata_json: Optional[str] = Form(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
    _: bool = Depends(require_model_quota),
):
    """
    上传模型文件（管理员）
    支持格式: glb, gltf, ply, spz, obj, fbx, stl, splat
    文件保存到 models/ 目录，并自动创建数据库记录（状态: approved）
    """
    # 租户ID
    tenant_id = current_user.tenant_id or getattr(request.state, "tenant_id", None)
    # 1. 校验文件扩展名
    VALID_EXTENSIONS = {'.glb', '.gltf', '.ply', '.spz', '.obj', '.fbx', '.stl', '.splat', '.sog'}
    original_filename = file.filename or 'model.bin'
    ext = os.path.splitext(original_filename)[1].lower()
    
    if ext not in VALID_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的模型格式: {ext}，支持的格式: {', '.join(VALID_EXTENSIONS)}"
        )
    
    # 2. 确定 models/ 目录路径
    # api/v1/models.py -> api/v1 -> api -> app -> backend -> web3D (项目根)
    # ★ 2026-08-24 修复: 此前误写 5 层 dirname → project_root=D:/HBuilderProjects
    #   → 文件落错盘 D:/HBuilderProjects/models/，而 /static-models 挂载的是 web3D/models/ → 404
    current_dir = os.path.dirname(os.path.abspath(__file__))
    project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
    models_dir = os.path.join(project_root, "models")
    os.makedirs(models_dir, exist_ok=True)

    # 3. 生成磁盘安全文件名（★ 2026-08-24 修复: uuid 短码替换中文原名）
    #    - 磁盘文件名与 model_url 完全一致（无中文/空格/重名后缀），彻底消除编码与路径不一致问题
    #    - 显示名仍取原始中文名（name_fallback 用 base_name），用户无感
    base_name = os.path.splitext(original_filename)[0]
    safe_filename = f"{uuid.uuid4().hex[:12]}{ext}"
    
    # 4. 读取并保存文件到磁盘
    try:
        content = await file.read()
    except Exception as e:
        logger.error(f"Failed to read uploaded file: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"文件读取失败: {str(e)}"
        )

    # ★ 4.0 去重检测（★ 2026-08-24 根治：引用优先，复制兜底）
    #   模型若已在 models/ 下（含 ztx 等子目录），只登记路径引用，绝不重复复制字节。
    #   判定：同名 + 同大小 → 内容 SHA-256 最终确认（防不同内容同名巧合）。
    existing_rel = _find_existing_model_file(models_dir, original_filename, len(content), content)
    if existing_rel:
        logger.info(
            f"Model already exists, reusing path (no copy): "
            f"{existing_rel} ({len(content)} bytes), skip write"
        )

    # 4.1 租户存储配额检查（DEBUG模式跳过）
    if tenant_id and not settings.DEBUG:
        from app.core.quota_guard import check_storage_quota
        if not await check_storage_quota(tenant_id, len(content), db):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Storage quota exceeded. Please upgrade your plan."
            )

    if not existing_rel:
        try:
            file_path = os.path.join(models_dir, safe_filename)
            with open(file_path, "wb") as f:
                f.write(content)
            logger.info(f"File saved: {file_path} ({len(content)} bytes)")
        except Exception as e:
            logger.error(f"Failed to save uploaded file: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"文件保存失败: {str(e)}"
            )
    
    # 5. 确定模型格式
    fmt = ext.lstrip('.')
    
    # 6. 确定分类（前端可选，默认 other）
    valid_categories = [
        'character', 'scene', 'prop', 'vehicle', 'box',
        'animation', 'nature', 'animal', 'architecture',
        'food', 'industry', 'art', 'other'
    ]
    cat = category if category and category in valid_categories else 'other'
    
    # 7. 生成显示名称（美化文件名）作为 fallback
    name_fallback = base_name.replace('-', ' ').replace('_', ' ').replace('.', ' ')
    name_fallback = ' '.join(w.capitalize() for w in name_fallback.split() if w)
    if not name_fallback:
        name_fallback = base_name
    
    # 8. 构建模型访问 URL
    # ★ 去重命中 → 指向已存在的相对路径（含子目录）；未命中 → uuid 短码新文件
    if existing_rel:
        model_url = f"/static-models/{urllib.parse.quote(existing_rel)}"
    else:
        model_url = f"/static-models/{urllib.parse.quote(safe_filename)}"
    
    # 9. 创建数据库记录
    new_model = Model3D(
        id=str(uuid.uuid4()),
        name=display_name or name_fallback,
        description=f"管理员上传: {original_filename}" + ("（引用已有文件，未复制）" if existing_rel else ""),
        category=cat,
        status="approved",
        model_url=model_url,
        format=fmt,
        file_size=len(content),
        created_by=current_user.id,
        tenant_id=tenant_id,  # 租户隔离
        reviewed_by=current_user.id,
        reviewed_at=datetime.utcnow(),
        tags=['upload'],
        display_name=display_name,
        icon=icon,
        color_hex=color_hex,
        show_on_homepage=show_on_homepage if show_on_homepage is not None else False,
        homepage_added=homepage_added if homepage_added is not None else (show_on_homepage if show_on_homepage is not None else False),
        sort_order=sort_order if sort_order is not None else 0,
        model_url_fallback=None,
    )

    if metadata_json:
        try:
            import json
            new_model.metadata_json = json.loads(metadata_json)
        except json.JSONDecodeError:
            logger.warning(f"Invalid metadata_json: {metadata_json}")
    
    db.add(new_model)
    await db.flush()
    await db.refresh(new_model)

    await _log_action(
        db, current_user, "upload", "model", str(new_model.id),
        new_model.name or name_fallback, status="approved",
        detail=f"上传模型文件 {safe_filename}，format={fmt}",
    )

    return ModelResponse.model_validate(new_model)


@router.post("/import", summary="通过文件路径导入模型到模型库")
async def import_model_by_path(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    通过文件路径直接导入模型到模型库（用于模型格式转换后的导入）
    请求体: { name, format, file_path, file_size?, category?, metadata_json? }

    支持流式格式 (meta.json + webp): format="auto"/"streaming" 时自动识别，
    计算目录总大小，设置 stream_url 和元数据标记。

    ★ 关联原型文件：若模型库中已存在同名/同原文件记录，则更新原记录的 stream_url，
      而非创建重复条目，保证前端加载时优先走 json+webp 流式。
    """
    body = await request.json()
    name = body.get("name", "未命名模型")
    fmt = body.get("format", "ply")
    file_path_val = body.get("file_path", "")
    file_size = body.get("file_size", 0)
    category = body.get("category", "other")
    metadata_json = body.get("metadata_json", {}) or {}
    original_name = body.get("original_name") or name

    if not file_path_val:
        raise HTTPException(status_code=400, detail="file_path 不能为空")

    # 标准化路径：兼容相对路径、目录路径、URL 路径
    models_root = Path(__file__).resolve().parent.parent.parent.parent.parent / "models"
    raw_path = Path(file_path_val)

    # 先尝试按相对于 models 根目录解析
    if not raw_path.is_absolute():
        candidates = [models_root / file_path_val, Path.cwd() / file_path_val]
        for cand in candidates:
            if cand.exists():
                raw_path = cand
                break

    # 如果传入的是目录且是流式目录，自动定位到 meta.json
    if raw_path.is_dir():
        meta_candidate = raw_path / "meta.json"
        if meta_candidate.exists():
            raw_path = meta_candidate

    model_file = raw_path
    if not model_file.exists():
        raise HTTPException(status_code=404, detail=f"模型文件不存在: {file_path_val}")

    # ★ 检测流式格式: format 为 "auto"/"streaming" 或文件是 meta.json
    is_streaming = (
        fmt in ("auto", "streaming") or
        model_file.name.lower() == "meta.json" or
        model_file.suffix.lower() == '.json'
    )

    # 确定最终的 format 字段值 (数据库 ENUM 现在支持 'streaming')
    db_format = "streaming" if is_streaming else fmt

    # 将本地绝对路径转为 /static-models/ URL
    try:
        relative_path = model_file.resolve().relative_to(models_root.resolve())
        model_url = f"/static-models/{relative_path.as_posix()}"
    except ValueError:
        model_url = file_path_val

    # ★ 流式格式: 计算目录总大小, 设置 stream_url
    stream_url = None
    metadata_extra = {}
    if is_streaming:
        task_dir = model_file.parent  # meta.json 所在目录
        stream_url = model_url  # meta.json URL 就是 stream_url

        # 计算目录总大小（meta.json + 所有 webp 纹理）
        if not file_size:
            total_size = 0
            for f in task_dir.iterdir():
                if f.is_file() and f.suffix.lower() in ('.json', '.webp'):
                    total_size += f.stat().st_size
            file_size = total_size if total_size > 0 else model_file.stat().st_size

        # 收集纹理文件列表
        textures = sorted([
            f.name for f in task_dir.iterdir()
            if f.is_file() and f.suffix.lower() == '.webp'
        ])

        metadata_extra = {
            "streaming": True,
            "textures": textures,
            "texture_count": len(textures),
            "source": "local_conversion",
            "converted_from": original_name,
        }

        logger.info(
            f"Importing streaming model: dir={task_dir}, "
            f"size={file_size}B, textures={len(textures)}, "
            f"stream_url={stream_url}"
        )

    if not file_size:
        file_size = model_file.stat().st_size

    # 合并元数据
    if isinstance(metadata_json, dict):
        metadata_json.update(metadata_extra)
    final_meta = metadata_json if metadata_json else metadata_extra

    # ★ 关联原型记录：按 name / original_name / model_url / stream_url 匹配已有模型
    existing_model = None
    search_terms = [name, original_name]
    for term in search_terms:
        if not term:
            continue
        # 去掉扩展名后匹配，兼容 "文物馆.sog" 与数据库里 "文物馆"
        base_term = Path(term).stem
        result = await db.execute(
            select(Model3D).where(
                or_(
                    Model3D.name == term,
                    Model3D.name == base_term,
                    Model3D.display_name == term,
                    Model3D.display_name == base_term,
                    Model3D.model_url.ilike(f"%{term}"),
                    Model3D.stream_url.ilike(f"%{term}") if stream_url else False,
                )
            )
        )
        existing_model = result.scalar_one_or_none()
        if existing_model:
            break

    # ★ 兜底：按最终 URL 精确去重，避免同名/同路径产生重复记录
    if not existing_model:
        url_check = await db.execute(
            select(Model3D).where(
                or_(
                    Model3D.model_url == model_url,
                    Model3D.stream_url == stream_url if stream_url else False,
                )
            )
        )
        existing_model = url_check.scalar_one_or_none()

    if is_streaming and existing_model:
        # 更新原型记录：保留原模型文件作为 fallback，优先使用流式
        existing_model.model_url_fallback = existing_model.model_url
        existing_model.model_url = model_url
        existing_model.stream_url = stream_url
        existing_model.format = "streaming"
        existing_model.file_size = file_size
        # 仅当原记录已在模型库中（approved 状态）才保持 approved；否则保持原审核状态
        if existing_model.status != "approved":
            existing_model.status = "approved" if existing_model.data_source in ("upload", "library") else existing_model.status
        if final_meta:
            existing_meta = existing_model.metadata_json or {}
            if isinstance(existing_meta, dict):
                existing_meta.update(final_meta)
                existing_model.metadata_json = existing_meta
            else:
                existing_model.metadata_json = final_meta
        await db.commit()
        await db.refresh(existing_model)
        logger.info(
            f"Model upserted from conversion: {existing_model.name} "
            f"({db_format}, {file_size} bytes) by {current_user.username}, "
            f"stream_url={stream_url}"
        )
        await _log_action(
            db, current_user, "update", "model", existing_model.id,
            existing_model.name or name, status=existing_model.status,
            detail=f"格式转换更新为流式，stream_url={stream_url}",
        )
        return {
            "success": True,
            "id": existing_model.id,
            "name": existing_model.name,
            "format": db_format,
            "model_url": model_url,
            "model_url_fallback": existing_model.model_url_fallback,
            "stream_url": stream_url,
            "file_size": file_size,
            "status": existing_model.status,
            "is_streaming": True,
            "metadata": final_meta,
            "message": f"模型 {existing_model.name} 已更新为流式格式",
            "upserted": True,
        }

    # ★ 2026-08-16 修复：本地转换生成的流式模型 NOT 自动 approved。
    # 只有「从模型库已有记录更新格式」或「管理员显式导入已审核资源」才直接 approved；
    # 本地目录上传后转换出的新流式资源必须进入待审核，防止官网直接显示未审模型。
    auto_status = "pending"

    new_model = Model3D(
        id=str(uuid.uuid4()),
        name=name,
        description=f"从格式转换导入: 流式格式 (本地生成)" if is_streaming else f"从格式转换导入: {fmt}",
        category=category if category != "other" else "other",
        status=auto_status,
        model_url=model_url,
        format=db_format,
        file_size=file_size,
        stream_url=stream_url,
        metadata_json=final_meta if final_meta else None,
        created_by=current_user.id,
        data_source="conversion",
    )

    db.add(new_model)
    await db.commit()
    await db.refresh(new_model)

    await _log_action(
        db, current_user, "upload", "model", new_model.id,
        new_model.name or name, status=auto_status,
        detail=f"从格式转换导入 {db_format}，大小 {file_size}B",
    )

    status_msg = "已自动通过审核" if is_streaming else "等待审核"
    logger.info(
        f"Model imported from conversion: {name} ({db_format}, {file_size} bytes) "
        f"by {current_user.username}, streaming={is_streaming}, status={auto_status}"
    )

    return {
        "success": True,
        "id": new_model.id,
        "name": new_model.name,
        "format": db_format,
        "model_url": model_url,
        "stream_url": stream_url,
        "file_size": file_size,
        "status": auto_status,
        "is_streaming": is_streaming,
        "metadata": final_meta,
        "message": f"模型 {name} 已导入模型库，{status_msg}",
    }


# ======================== 社交互动 ========================


def _get_visitor_id(request: Request) -> str:
    """
    根据请求生成访客标识（用于点赞去重）
    基于 IP + UserAgent 哈希，无需登录
    """
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "unknown")
    raw = f"{ip}:{ua}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


@router.post("/{model_id}/like")
async def toggle_model_like(
    model_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    切换点赞状态（无需登录）
    如果已点赞则取消点赞，未点赞则添加点赞
    Toggle like status on a model (no auth required)
    """
    # 1. 查找模型
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    visitor_id = _get_visitor_id(request)

    # 2. 检查是否已点赞
    like_result = await db.execute(
        select(ModelLike).where(
            ModelLike.model_id == model_id,
            ModelLike.visitor_id == visitor_id,
        )
    )
    existing_like = like_result.scalar_one_or_none()

    if existing_like:
        # 已点赞 → 取消点赞
        await db.delete(existing_like)
        model.likes_count = max(0, (model.likes_count or 0) - 1)
        await db.flush()
        return {"liked": False, "likes_count": model.likes_count}
    else:
        # 未点赞 → 添加点赞
        new_like = ModelLike(
            id=str(uuid.uuid4()),
            model_id=model_id,
            visitor_id=visitor_id,
        )
        db.add(new_like)
        model.likes_count = (model.likes_count or 0) + 1
        await db.flush()
        return {"liked": True, "likes_count": model.likes_count}


@router.post("/{model_id}/view")
async def increment_model_view(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    增加模型观看数（无需登录）
    每次打开查看器时调用
    Increment view count on a model (no auth required)
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    model.views_count = (model.views_count or 0) + 1
    await db.flush()

    return {"views_count": model.views_count, "likes_count": model.likes_count}


@router.post("/{model_id}/thumbnail")
async def upload_model_thumbnail(
    model_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    上传模型缩略图（无需登录，由前端 viewer 自动截取）
    接受 base64 图片数据，保存到 /static/covers/ 目录
    Upload model thumbnail from viewer capture
    """
    # 1. 查找模型
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    try:
        body = await request.json()
        data_url = body.get("data_url", "")
        camera_params = body.get("camera_params", None)

        if not data_url or not data_url.startswith("data:image/"):
            raise HTTPException(status_code=400, detail="Invalid image data")

        # 2. 解码 base64
        header, encoded = data_url.split(",", 1)
        img_data = base64.b64decode(encoded)

        # 3. 确定保存路径
        current_dir = os.path.dirname(os.path.abspath(__file__))
        project_root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(current_dir))))
        covers_dir = os.path.join(project_root, "backend", "static", "covers")
        os.makedirs(covers_dir, exist_ok=True)

        # 4. 生成文件名并保存
        filename = f"{model_id[:8]}_thumb.jpg"
        filepath = os.path.join(covers_dir, filename)
        with open(filepath, "wb") as f:
            f.write(img_data)

        # 5. 更新模型的 thumbnail_url 和 camera_params
        # ★ 唯一 token 强制刷新：加时间戳+随机字符绕过浏览器缓存
        thumbnail_url = f"/app/covers/{filename}?t={int(time.time() * 1000)}_{secrets.token_hex(4)}"
        model.thumbnail_url = thumbnail_url

        # ★ 防御性归一化：camera_params 字段是 String 字符串列
        #    前端可能发 dict（已修复，但为了健壮性这里再做一次兼容）
        if camera_params is not None:
            import json as _json
            if isinstance(camera_params, (dict, list)):
                camera_params = _json.dumps(camera_params, ensure_ascii=False)
            elif not isinstance(camera_params, str):
                camera_params = str(camera_params)
            # 长度安全校验：避免脏数据撑爆列（限制 8KB）
            if len(camera_params) > 8192:
                camera_params = camera_params[:8192]
            model.camera_params = camera_params

        await db.flush()

        logger.info(
            f"Thumbnail saved for model {model.name}: {thumbnail_url} "
            f"({len(img_data)} bytes, camera_params={'yes' if camera_params else 'no'})"
        )

        return {"thumbnail_url": thumbnail_url, "success": True}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to save thumbnail for model {model_id}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/{model_id}/camera")
async def update_model_camera(
    model_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    更新模型镜头参数（无需登录，由前端 viewer 自动截取 / 首帧 auto-fit 落库）
    仅更新 camera_params 字段（JSON 字符串），与 thumbnail 端点一致免鉴权。
    Update model camera parameters (saved viewpoint for restore / dynamic camera)
    """
    result = await db.execute(
        select(Model3D).where(Model3D.id == model_id)
    )
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")

    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    camera_params = body.get("camera_params", None)
    if camera_params is None:
        raise HTTPException(status_code=400, detail="camera_params required")

    model.camera_params = camera_params
    await db.flush()
    await db.refresh(model)

    logger.info(f"Camera params saved for model {model_id}")
    return {"id": model.id, "camera_params": model.camera_params}


@router.post("/{model_id}/convert-lod")
async def convert_to_lod(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """将模型转换为 PlayCanvas Streamed SOG LOD 格式（后台异步）"""
    from subprocess import PIPE
    result = await db.execute(select(Model).where(Model.id == model_id))
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=404, detail="Model not found")
    model_dir = Path(project_root) / "static-models" / "supersplat" / model.id
    if not (model_dir / "output.ply").exists():
        raise HTTPException(status_code=400, detail="Source PLY not found")
    if (model_dir / "lod-meta.json").exists():
        return {"status": "exists", "message": "LOD already generated"}

    async def _bg():
        script = str(Path(project_root) / "scripts" / "build-one-lod.mjs")
        proc = await asyncio.create_subprocess_exec(
            "node", "--max-old-space-size=8192", script, str(model_dir),
            stdout=PIPE, stderr=PIPE)
        await asyncio.wait_for(proc.communicate(), timeout=600)

    asyncio.create_task(_bg())
    return {"status": "started", "message": f"LOD conversion started for {model.name}"}


@router.get("/{model_id}/download")
async def download_model_file(
    model_id: str,
    db: AsyncSession = Depends(get_db),
):
    """
    下载模型原始文件（受 allow_download 开关控制）
    关闭 allow_download 时返回 403，实现「后台控制是否允许抓取/下载官网模型」。
    不要求登录：官网访客也受该开关约束（关闭则任何人无法下载）。
    """
    # 读取模型防护开关
    protection = await _load_model_protection(db)
    if not protection.get("allow_download", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="模型下载已关闭（后台设置 allow_download=false）",
        )
    result = await db.execute(select(Model3D).where(Model3D.id == model_id))
    model = result.scalar_one_or_none()
    if not model:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Model not found")
    target = model.model_url or getattr(model, "model_url_fallback", None) or model.stream_url
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="模型文件不存在")
    # 重定向到实际文件（由 nginx / 静态服务返回），避免后端代理大文件
    return RedirectResponse(url=target, status_code=302)

