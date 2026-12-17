"""
Web3D Backend - 系统设置API路由
System Settings API endpoints - global render defaults, API keys, etc.
"""
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, Dict, List, Optional
from datetime import datetime

from app.database import get_db
from app.models.settings import HomepageSettings, ApiKeyConfig, API_KEY_DEFINITIONS, GalleryLayoutSettings
from app.models.user import User
from app.dependencies import require_role
from loguru import logger

router = APIRouter()

# 当前有效的 API 密钥配置集合（用于过滤和清理废弃配置）
VALID_API_KEY_SET = {(d["category"], d["config_key"]) for d in API_KEY_DEFINITIONS}
VALID_API_CATEGORIES = {d["category"] for d in API_KEY_DEFINITIONS}

RENDER_DEFAULTS_KEY = "render_defaults"
CAROUSEL_CONFIG_KEY = "carousel_config"
GALLERY_LAYOUT_KEY = "layout_presets"
MODEL_PROTECTION_KEY = "model_protection"
# 模型防护默认配置：
# - allow_download: 是否允许下载/导出官网模型（控制前端下载按钮 + 后端 /download 接口）
# - allow_hotlink:  是否允许跨站引用模型静态资源（防盗链）。False=仅同源可引用。
#   注：nginx 防盗链为运维层硬防护（见 backend/nginx/nginx.conf），此字段作为应用层开关与前端展示依据。
BUILTIN_MODEL_PROTECTION = {
    "allow_download": True,
    "allow_hotlink": False,
}


# 后端维护的全局渲染默认值（唯一数据源）
# 前端硬编码 DEFAULT_RENDER_CONFIG 仅作为API不可用时的最终兜底
BUILTIN_RENDER_DEFAULTS = {
    "version": 1,
    "camera": {
        "fov": 50,
        "autoRotate": True,
        "autoRotateSpeed": 1.0,
        "margin": 4.0,        # 相机距离倍率，值越大模型在视野中越小
        "autoCenter": True,
    },
    "orbit": {
        "enabled": False,
        "presetId": "full-showcase",
        "duration": 12000,
        "speed": 1.0,
        "centerYOffset": 0,
        "modeParams": {},
    },
    "decorations": {
        "showParticles": True,
        "particleSize": 0.08,  # 默认粒子大小（小颗粒不遮挡模型）
        "showPlatform": True,
        "showLabels": False,
        "labelCount": 3,
        "language": "zh-CN",
    },
    "visual": {
        "backgroundColor": "#0a0a0f",
        "showTitle": True,
        "showStats": True,
    },
    "modelTransform": {
        "rotation": [0, 0, 0],
        "position": [0, 0, 0],
        "scale": 1,
    },
    # ★ 引擎选项配置：UI 上"iframe/Spark/PlayCanvas/MKelloGG/Threepipe"按钮的动态数据源
    #   - 前端 ShowcasePage 不再硬编码 ENGINE_OPTIONS，改读此处
    #   - 后台管理员可改 enabled/priority，UI 实时生效
    #   - formats 决定该引擎支持哪些模型格式（与 engineSelector.ts 协同）
    "engines": [
        {
            "id": "iframe",
            "label": "Frame",
            "icon": "🖼️",
            "desc": "流式播放 / 兼容性最好",
            "formats": ["PLY", "SPZ", "Splat", "GLB"],
            "enabled": True,
            "priority": 10,
            "streamingOnly": False,
            "engineType": "iframe",
        },
        {
            "id": "spark",
            "label": "Spark",
            "icon": "⚡",
            "desc": "流式 LOD + 后处理（推荐）",
            "formats": ["PLY", "GLB", "OBJ", "STL"],
            "enabled": True,
            "priority": 20,
            "streamingOnly": False,
            "engineType": "spark",
        },
        {
            "id": "playcanvas",
            "label": "PlayCanvas",
            "icon": "🎮",
            "desc": "SuperSplat 高画质",
            "formats": ["PLY", "SPZ", "Splat"],
            "enabled": True,
            "priority": 30,
            "streamingOnly": False,
            "engineType": "playcanvas",
        },
        {
            "id": "mkkellogg",
            "label": "MKelloGG",
            "icon": "🧊",
            "desc": "KSPLAT/RAD 压缩格式",
            "formats": ["KSPLAT", "RAD"],
            "enabled": True,
            "priority": 40,
            "streamingOnly": False,
            "engineType": "mkkellogg",
        },
        {
            "id": "threepipe",
            "label": "Threepipe",
            "icon": "🔧",
            "desc": "多格式通用引擎",
            "formats": ["GLB", "OBJ", "STL", "PLY"],
            "enabled": True,
            "priority": 50,
            "streamingOnly": False,
            "engineType": "threepipe",
        },
    ],
}


# ★ engines 字段合并函数：当数据库中已存在旧版 render_defaults 但缺 engines 字段时
#   自动追加，避免前端拿到老配置时引擎按钮空白
def _ensure_engines_field(value: dict) -> dict:
    """保证返回的配置中包含 engines 数组（缺则补默认）"""
    if not isinstance(value, dict):
        value = {}
    if "engines" not in value or not isinstance(value.get("engines"), list) or not value["engines"]:
        value["engines"] = list(BUILTIN_RENDER_DEFAULTS["engines"])
    else:
        # 确保默认引擎在列表中（兼容后台移除某引擎后再次重启）
        existing_ids = {e.get("id") for e in value["engines"] if isinstance(e, dict)}
        for default_engine in BUILTIN_RENDER_DEFAULTS["engines"]:
            if default_engine["id"] not in existing_ids:
                value["engines"].append(default_engine)
        # 按 priority 升序
        value["engines"].sort(key=lambda e: e.get("priority", 999))
    return value


async def _load_render_defaults(db: AsyncSession) -> dict:
    """读取 render_defaults（自动迁移老配置 / 缺字段）"""
    result = await db.execute(
        select(HomepageSettings).where(HomepageSettings.key == RENDER_DEFAULTS_KEY)
    )
    setting = result.scalar_one_or_none()
    if setting is None:
        # 首次读取：自动创建默认配置记录
        setting = HomepageSettings(
            key=RENDER_DEFAULTS_KEY,
            value=BUILTIN_RENDER_DEFAULTS,
        )
        db.add(setting)
        await db.commit()
        await db.refresh(setting)
    # 保证 engines 字段完整
    value = _ensure_engines_field(setting.value or {})
    if setting and (setting.value or {}).get("engines") != value.get("engines"):
        # 自动回写迁移（避免下次再迁移）
        setting.value = value
        setting.updated_at = datetime.utcnow()
        db.add(setting)
        await db.commit()
        await db.refresh(setting)
    return value


@router.get("/render-defaults")
async def get_render_defaults(
    db: AsyncSession = Depends(get_db),
):
    """
    获取全局渲染默认配置（后端为唯一数据源）
    Get global render defaults

    首次读取时自动创建默认配置，后续可通过 PUT 接口或管理后台动态调整。
    无需登录认证，首页和admin页面都需要读取。
    """
    try:
        value = await _load_render_defaults(db)
        return {"key": RENDER_DEFAULTS_KEY, "value": value}
    except Exception as e:
        logger.error(f"Failed to get render defaults: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get render defaults: {str(e)}"
        )


@router.put("/render-defaults")
async def update_render_defaults(
    body: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    更新全局渲染默认配置（管理员）
    Update global render defaults (admin only)

    Body: {"value": { ...RenderConfig }}
    """
    try:
        value = body.get("value")
        if value is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Missing 'value' field in request body"
            )
        # ★ 写入前确保 engines 字段完整（避免后台清空数组后前端掉选项）
        value = _ensure_engines_field(value)

        # 查询或创建
        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == RENDER_DEFAULTS_KEY)
        )
        setting = result.scalar_one_or_none()

        if setting is None:
            setting = HomepageSettings(
                key=RENDER_DEFAULTS_KEY,
                value=value,
            )
            db.add(setting)
        else:
            setting.value = value
            setting.updated_at = datetime.utcnow()

        await db.commit()
        await db.refresh(setting)

        logger.info(f"Render defaults updated by {current_user.username}")
        return {"key": setting.key, "value": setting.value, "updated_at": str(setting.updated_at)}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update render defaults: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update render defaults: {str(e)}"
        )


@router.get("/carousel")
async def get_carousel_config(
    db: AsyncSession = Depends(get_db),
):
    """
    获取首页轮播配置
    Get homepage carousel configuration
    """
    try:
        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == CAROUSEL_CONFIG_KEY)
        )
        setting = result.scalar_one_or_none()

        if setting is None:
            # 未有配置时返回默认值，interval为秒
            return {"key": CAROUSEL_CONFIG_KEY, "value": {"interval": 15, "enabled": True}}

        return {"key": setting.key, "value": setting.value}
    except Exception as e:
        logger.error(f"Failed to get carousel config: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get carousel config: {str(e)}"
        )


@router.put("/carousel")
async def update_carousel_config(
    body: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    更新首页轮播配置（管理员）
    Update homepage carousel configuration (admin only)

    Body: {"value": {"interval": 15, "enabled": true}}
    interval: 切换间隔（秒），enabled: 是否启用自动轮播
    """
    try:
        value = body.get("value")
        if value is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Missing 'value' field in request body"
            )

        # 验证参数
        interval = value.get("interval", 15)
        if not isinstance(interval, (int, float)) or interval < 3 or interval > 120:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="interval must be between 3 and 120 seconds"
            )

        # 查询或创建
        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == CAROUSEL_CONFIG_KEY)
        )
        setting = result.scalar_one_or_none()

        if setting is None:
            setting = HomepageSettings(
                key=CAROUSEL_CONFIG_KEY,
                value=value,
            )
            db.add(setting)
        else:
            setting.value = value
            setting.updated_at = datetime.utcnow()

        await db.commit()
        await db.refresh(setting)

        logger.info(f"Carousel config updated by {current_user.username}: {value}")
        return {"key": setting.key, "value": setting.value, "updated_at": str(setting.updated_at)}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update carousel config: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update carousel config: {str(e)}"
        )


# ==================== API 密钥配置接口 ====================


def _mask_value(value: str) -> str:
    """密钥脱敏：显示前3位和后4位，中间用星号代替"""
    if not value:
        return ""
    if len(value) <= 8:
        return "****"
    return value[:3] + "*" * (len(value) - 7) + value[-4:]


class ApiKeyItem(BaseModel):
    """单个密钥配置项"""
    id: str = ""
    category: str
    config_key: str
    value: str = ""         # 脱敏后的值（GET 返回）
    label: str
    description: str = ""
    sort_order: int = 0
    is_active: bool = True
    source: str = "none"    # 值来源：db / env / none
    updated_at: Optional[str] = None


class ApiKeyUpdateItem(BaseModel):
    """单个密钥更新项"""
    id: str
    value: Optional[str] = None  # None 或空字符串表示不修改（保留原值）
    is_active: Optional[bool] = None


class ApiKeyBatchUpdate(BaseModel):
    """批量更新密钥"""
    items: List[ApiKeyUpdateItem]


@router.get("/api-keys")
async def get_api_keys(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    获取所有 API 密钥配置（管理员）
    返回值中的密钥已脱敏

    首次访问时自动同步预定义配置项到数据库
    """
    try:
        import os
        from app.config import settings as app_settings

        # 1. 确保预定义配置项已同步到数据库
        for defn in API_KEY_DEFINITIONS:
            result = await db.execute(
                select(ApiKeyConfig).where(
                    ApiKeyConfig.category == defn["category"],
                    ApiKeyConfig.config_key == defn["config_key"],
                )
            )
            existing = result.scalar_one_or_none()
            if not existing:
                new_config = ApiKeyConfig(
                    category=defn["category"],
                    config_key=defn["config_key"],
                    label=defn["label"],
                    description=defn["description"],
                    sort_order=defn["sort_order"],
                    # 从环境变量读取当前值作为初始值，处理布尔类型
                    value=str(getattr(app_settings, defn["config_key"], "") or ""),
                )
                db.add(new_config)

        # 批量提交同步
        if db.new:
            await db.flush()

        # 2. 清理数据库中已废弃、不在当前定义列表中的配置项
        valid_keys = {(d["category"], d["config_key"]) for d in API_KEY_DEFINITIONS}
        defn_map = {(d["category"], d["config_key"]): d for d in API_KEY_DEFINITIONS}
        secret_keys = {
            d["config_key"]
            for d in API_KEY_DEFINITIONS
            if d.get("input_type") == "secret"
        }
        result = await db.execute(select(ApiKeyConfig))
        all_configs = result.scalars().all()
        removed = 0
        for cfg in all_configs:
            if (cfg.category, cfg.config_key) not in valid_keys:
                await db.delete(cfg)
                removed += 1
        if removed:
            await db.flush()
            logger.info(f"已清理 {removed} 个废弃 API 配置项")

        # 3. 查询有效配置，按 category 和 sort_order 排序
        result = await db.execute(
            select(ApiKeyConfig).order_by(
                ApiKeyConfig.category, ApiKeyConfig.sort_order
            )
        )
        configs = result.scalars().all()

        items = []
        for cfg in configs:
            # 仅保留当前定义列表中的配置项，防止旧数据回显
            if (cfg.category, cfg.config_key) not in valid_keys:
                continue

            # 判断值来源
            if cfg.value:
                source = "db"
            else:
                env_val = getattr(app_settings, cfg.config_key, "") or ""
                source = "env" if env_val else "none"

            items.append({
                "id": cfg.id,
                "category": cfg.category,
                "config_key": cfg.config_key,
                "value": (_mask_value(cfg.value) if (cfg.value and cfg.config_key in secret_keys) else (cfg.value or "")),
                "label": (defn_map.get((cfg.category, cfg.config_key)) or {}).get("label", cfg.label),
                "description": cfg.description,
                "input_type": (defn_map.get((cfg.category, cfg.config_key)) or {}).get("input_type", "text"),
                "options": (defn_map.get((cfg.category, cfg.config_key)) or {}).get("options"),
                "sort_order": cfg.sort_order,
                "is_active": cfg.is_active,
                "source": source,
                "updated_at": str(cfg.updated_at) if cfg.updated_at else None,
            })

        # 按分类分组返回
        categories: Dict[str, Dict[str, Any]] = {}
        category_labels = {
            "hunyuan3d": "腾讯混元3D",
            "ai_llm": "AI 大模型参数顾问",
        }
        category_model_hint = {
            "hunyuan3d": "对应模型：Hunyuan3D-Standard / Hunyuan3D-Pro / Hunyuan3D-Express",
        }

        for item in items:
            cat = item["category"]
            if cat not in categories:
                categories[cat] = {
                    "label": category_labels.get(cat, cat),
                    "model_hint": category_model_hint.get(cat, ""),
                    "items": [],
                }
            categories[cat]["items"].append(item)

        return {"categories": categories}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to get API keys: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get API keys: {str(e)}"
        )


@router.put("/api-keys/batch")
async def batch_update_api_keys(
    body: ApiKeyBatchUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    批量更新 API 密钥配置（管理员）

    每个项的 value 为 None 或空字符串时表示不修改（保留原值）。
    更新后会清除 model_versions 缓存使密钥配置生效。
    """
    try:
        from app.services.model_versions import model_versions

        updated_count = 0
        for item in body.items:
            result = await db.execute(
                select(ApiKeyConfig).where(ApiKeyConfig.id == item.id)
            )
            cfg = result.scalar_one_or_none()
            if not cfg:
                logger.warning(f"ApiKeyConfig id={item.id} not found, skipping")
                continue

            # 仅当 value 非 None 且非空时才更新
            if item.value is not None and item.value.strip():
                cfg.value = item.value.strip()
                updated_count += 1

            # 更新启用状态
            if item.is_active is not None:
                cfg.is_active = item.is_active

            cfg.updated_at = datetime.utcnow()

        # 清除模型版本缓存，使密钥配置立即生效
        model_versions.invalidate_cache()

        # 重新从数据库加载密钥覆盖到缓存
        await model_versions.load_db_secrets()

        # 刷新 LLM 管理器（DB 动态配置生效，无需重启）
        try:
            from app.services.llm.llm_client import get_llm_manager
            await get_llm_manager().refresh(db)
            logger.info("[LLM] API Key 配置已更新，LLM 管理器已刷新")
        except Exception as _e:
            logger.warning(f"[LLM] 刷新管理器失败: {_e}")

        await db.commit()

        logger.info(f"API keys batch updated by {current_user.username}: {updated_count} keys changed")
        return {
            "message": f"已更新 {updated_count} 个配置项",
            "updated_count": updated_count,
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to batch update API keys: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update API keys: {str(e)}"
        )


@router.post("/api-keys/sync")
async def sync_api_key_definitions(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    同步预定义密钥配置项到数据库（管理员）

    仅同步元数据（label、description、sort_order），
    不会覆盖已有的值。
    """
    try:
        from app.config import settings as app_settings

        added = 0
        updated = 0

        for defn in API_KEY_DEFINITIONS:
            result = await db.execute(
                select(ApiKeyConfig).where(
                    ApiKeyConfig.category == defn["category"],
                    ApiKeyConfig.config_key == defn["config_key"],
                )
            )
            existing = result.scalar_one_or_none()

            if not existing:
                new_config = ApiKeyConfig(
                    category=defn["category"],
                    config_key=defn["config_key"],
                    value=str(getattr(app_settings, defn["config_key"], "") or ""),
                    label=defn["label"],
                    description=defn["description"],
                    sort_order=defn["sort_order"],
                )
                db.add(new_config)
                added += 1
            else:
                # 仅更新元数据，不覆盖 value
                existing.label = defn["label"]
                existing.description = defn["description"]
                existing.sort_order = defn["sort_order"]
                updated += 1

        await db.commit()

        logger.info(f"API key definitions synced by {current_user.username}: {added} added, {updated} updated")
        return {
            "message": f"同步完成：新增 {added} 项，更新 {updated} 项",
            "added": added,
            "updated": updated,
        }
    except Exception as e:
        logger.error(f"Failed to sync API key definitions: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to sync API key definitions: {str(e)}"
        )


# ==================== 画廊布局配置接口 ====================


@router.get("/gallery-layouts")
async def get_gallery_layouts(
    db: AsyncSession = Depends(get_db),
):
    """
    获取画廊布局配置
    Get gallery layout configuration

    无需登录认证，画廊页面需要读取
    """
    try:
        result = await db.execute(
            select(GalleryLayoutSettings).where(
                GalleryLayoutSettings.key == GALLERY_LAYOUT_KEY,
                GalleryLayoutSettings.is_active == True
            )
        )
        setting = result.scalar_one_or_none()

        if setting is None:
            # 未有配置时返回空对象，前端使用组件默认值
            return {"key": GALLERY_LAYOUT_KEY, "value": {}}

        return {"key": setting.key, "value": setting.value}
    except Exception as e:
        logger.error(f"Failed to get gallery layouts: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get gallery layouts: {str(e)}"
        )


@router.put("/gallery-layouts")
async def update_gallery_layouts(
    body: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    更新画廊布局配置（管理员）
    Update gallery layout configuration (admin only)

    Body: {"value": { "currentLayout": "grid-3x2", "layouts": {...} }}
    """
    try:
        value = body.get("value")
        if value is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Missing 'value' field in request body"
            )

        # 查询或创建
        result = await db.execute(
            select(GalleryLayoutSettings).where(
                GalleryLayoutSettings.key == GALLERY_LAYOUT_KEY
            )
        )
        setting = result.scalar_one_or_none()

        if setting is None:
            setting = GalleryLayoutSettings(
                key=GALLERY_LAYOUT_KEY,
                value=value,
                is_active=True,
            )
            db.add(setting)
        else:
            setting.value = value
            setting.updated_at = datetime.utcnow()

        await db.commit()
        await db.refresh(setting)

        logger.info(f"Gallery layouts updated by {current_user.username}")
        return {"key": setting.key, "value": setting.value, "updated_at": str(setting.updated_at)}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update gallery layouts: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update gallery layouts: {str(e)}"
        )


# ==================== 服务端点配置接口 ====================
SERVICE_ENDPOINTS_KEY = "service_endpoints"

SERVICE_ENDPOINTS_DEFAULTS = {
    "api_base_url": "",
    "ws_url": "",
    "minio_endpoint": "http://localhost:9000",
    "hunyuan3d_endpoint": "",
    "node_service_endpoint": "http://localhost:3001",
}

SERVICE_ENDPOINTS_LABELS = {
    "api_base_url": "后端API地址",
    "ws_url": "WebSocket地址",
    "minio_endpoint": "MinIO对象存储端点",
    "hunyuan3d_endpoint": "腾讯混元3D端点",
    "node_service_endpoint": "Node.js 转换服务",
}

SERVICE_ENDPOINTS_PLACEHOLDERS = {
    "api_base_url": "例如: https://api.your-domain.com",
    "ws_url": "例如: wss://api.your-domain.com/ws",
    "minio_endpoint": "例如: http://minio.your-domain.com:9000",
    "hunyuan3d_endpoint": "例如: https://hunyuan3d.tencentcloudapi.com",
    "node_service_endpoint": "例如: http://localhost:3001",
}


class EndpointItem(BaseModel):
    """单个端点配置"""
    key: str
    value: str = ""
    label: str = ""
    placeholder: str = ""


class EndpointBatchUpdate(BaseModel):
    """批量更新端点"""
    items: List[EndpointItem]


class EndpointTestRequest(BaseModel):
    """测试端点请求"""
    key: str
    url: str


@router.get("/service-endpoints")
async def get_service_endpoints(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    获取所有服务端点配置（管理员）
    """
    try:
        from app.config import settings as app_settings

        # 从数据库读取
        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == SERVICE_ENDPOINTS_KEY)
        )
        setting = result.scalar_one_or_none()
        stored_values = setting.value if setting else {}

        # 与环境变量合并
        env_mapping = {
            "api_base_url": "",
            "ws_url": "",
            "minio_endpoint": getattr(app_settings, 'MINIO_ENDPOINT', 'http://localhost:9000'),
            "hunyuan3d_endpoint": getattr(app_settings, 'HUNYUAN3D_ENDPOINT', ''),
            "node_service_endpoint": getattr(app_settings, 'NODE_SERVICE_URL', 'http://localhost:3001'),
        }

        items = []
        for key, default_val in SERVICE_ENDPOINTS_DEFAULTS.items():
            # 优先级：数据库 > 环境变量 > 默认值
            db_val = stored_values.get(key, "")
            env_val = env_mapping.get(key, "")
            value = db_val or env_val or default_val
            source = "db" if db_val else ("env" if env_val else "default")

            items.append({
                "key": key,
                "value": value,
                "label": SERVICE_ENDPOINTS_LABELS.get(key, key),
                "placeholder": SERVICE_ENDPOINTS_PLACEHOLDERS.get(key, ""),
                "source": source,
            })

        return {"items": items, "updated_at": str(setting.updated_at) if setting and setting.updated_at else None}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to get service endpoints: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get service endpoints: {str(e)}"
        )


@router.get("/service-endpoints/public")
async def get_service_endpoints_public(db: AsyncSession = Depends(get_db)):
    """
    公开只读端点：仅暴露 api_base_url，供前端启动时动态发现后端地址。
    无需认证（前端 bootstrap 尚未登录即可调用，且走同源 Nginx 反代）。
    不做任何密钥/内部端点泄露，仅返回前端渲染所需的主机前缀。
    """
    try:
        from app.config import settings as app_settings

        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == SERVICE_ENDPOINTS_KEY)
        )
        setting = result.scalar_one_or_none()
        stored_values = setting.value if setting else {}

        env_val = getattr(app_settings, 'API_BASE_URL', '') or ''
        api_base_url = (stored_values.get('api_base_url') or env_val or '').strip()

        return {"api_base_url": api_base_url}
    except Exception as e:
        logger.error(f"Failed to get public service endpoint: {str(e)}")
        # 失败时静默返回空，前端回退到同源默认
        return {"api_base_url": ""}


@router.put("/service-endpoints")
async def update_service_endpoints(
    body: EndpointBatchUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    批量更新服务端点配置（管理员）
    修改后前端需刷新页面才能生效
    """
    try:
        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == SERVICE_ENDPOINTS_KEY)
        )
        setting = result.scalar_one_or_none()

        current_values = setting.value if setting else {}

        # 合并更新
        for item in body.items:
            if item.value is not None:
                current_values[item.key] = item.value.strip()

        if setting is None:
            setting = HomepageSettings(
                key=SERVICE_ENDPOINTS_KEY,
                value=current_values,
            )
            db.add(setting)
        else:
            setting.value = current_values
            setting.updated_at = datetime.utcnow()

        await db.commit()
        await db.refresh(setting)

        logger.info(f"Service endpoints updated by {current_user.username}: {[i.key for i in body.items]}")
        return {
            "message": f"已更新 {len(body.items)} 个端点配置",
            "items": [{"key": i.key, "value": current_values.get(i.key, "")} for i in body.items],
            "updated_at": str(setting.updated_at),
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update service endpoints: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update service endpoints: {str(e)}"
        )


@router.post("/service-endpoints/test")
async def test_service_endpoint(
    body: EndpointTestRequest,
    current_user: User = Depends(require_role("admin")),
):
    """
    测试端点连通性（管理员）
    
    不同类型端点使用不同的测试策略：
    - api_base_url / node_service_endpoint: GET /health
    - minio_endpoint: GET /minio/health/cluster  
    - hunyuan3d_endpoint / tongyi3d_endpoint: GET 根路径
    - ws_url: 转 HTTP 后 GET /health
    """
    try:
        import httpx

        test_url = body.url.strip()
        
        # 自动补全协议前缀
        if not test_url.startswith(("http://", "https://", "ws://", "wss://")):
            return {"key": body.key, "status": "error", "message": "URL 格式无效，必须以 http:// 或 https:// 开头"}

        # 根据端点类型决定测试路径和方式
        key = body.key

        # WebSocket 端点 → 转为 HTTP 健康检查
        if test_url.startswith(("ws://", "wss://")):
            test_url = test_url.replace("ws://", "http://").replace("wss://", "https://").rstrip("/ws")
            test_url = f"{test_url}/health"

        # MinIO → 访问集群健康检查端点
        elif key == "minio_endpoint":
            test_url = test_url.rstrip("/") + "/minio/health/cluster"

        # Node.js 服务 / 后端API → 通用健康检查
        elif key in ("api_base_url", "node_service_endpoint"):
            test_url = test_url.rstrip("/") + "/health"

        # 云服务API → 直接测连通性 (GET)
        # (混元3D / 通义3D 没有标准 health 端点，测根路径即可)
        
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(test_url, follow_redirects=True)
            return {
                "key": body.key,
                "status": "success" if resp.status_code < 500 else "error",
                "code": resp.status_code,
                "message": f"HTTP {resp.status_code}",
            }
    except httpx.ConnectError:
        return {"key": body.key, "status": "error", "message": "连接失败：无法访问目标地址（请确认服务已启动）"}
    except httpx.TimeoutException:
        return {"key": body.key, "status": "error", "message": "连接超时（服务可能负载过高）"}
    except Exception as e:
        logger.error(f"Endpoint test failed for {body.key}: {str(e)}")
        return {"key": body.key, "status": "error", "message": f"测试失败: {str(e)}"}


# ==================== 模型防护配置接口 ====================


async def _load_model_protection(db: AsyncSession) -> dict:
    """读取模型防护配置（缺则创建默认），并补全缺失字段"""
    result = await db.execute(
        select(HomepageSettings).where(HomepageSettings.key == MODEL_PROTECTION_KEY)
    )
    setting = result.scalar_one_or_none()
    if setting is None:
        setting = HomepageSettings(key=MODEL_PROTECTION_KEY, value=BUILTIN_MODEL_PROTECTION)
        db.add(setting)
        await db.commit()
        await db.refresh(setting)
    value = dict(BUILTIN_MODEL_PROTECTION)
    if isinstance(setting.value, dict):
        value.update(setting.value)
    return value


@router.get("/model-protection")
async def get_model_protection(db: AsyncSession = Depends(get_db)):
    """
    获取模型防护配置（是否允许下载/导出、是否允许跨站引用）
    无需认证，前端展示下载按钮与防盗链提示时使用
    """
    try:
        value = await _load_model_protection(db)
        return {"key": MODEL_PROTECTION_KEY, "value": value}
    except Exception as e:
        logger.error(f"Failed to get model protection: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get model protection: {str(e)}"
        )


@router.put("/model-protection")
async def update_model_protection(
    body: Dict[str, Any],
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """
    更新模型防护配置（管理员）
    Body: {"value": {"allow_download": true, "allow_hotlink": false}}

    - allow_download: 是否允许下载/导出官网模型（控制前端下载按钮 + 后端 /download 接口）
    - allow_hotlink:  是否允许跨站引用模型静态资源（配合 nginx 防盗链使用）
    """
    try:
        value = body.get("value")
        if value is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Missing 'value' field in request body"
            )
        merged = dict(BUILTIN_MODEL_PROTECTION)
        merged.update({k: v for k, v in value.items() if k in BUILTIN_MODEL_PROTECTION})

        result = await db.execute(
            select(HomepageSettings).where(HomepageSettings.key == MODEL_PROTECTION_KEY)
        )
        setting = result.scalar_one_or_none()
        if setting is None:
            setting = HomepageSettings(key=MODEL_PROTECTION_KEY, value=merged)
            db.add(setting)
        else:
            setting.value = merged
            setting.updated_at = datetime.utcnow()
        await db.commit()
        await db.refresh(setting)
        logger.info(f"Model protection updated by {current_user.username}: {merged}")
        return {"key": setting.key, "value": setting.value, "updated_at": str(setting.updated_at)}
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Failed to update model protection: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update model protection: {str(e)}"
        )


# ==================== 可用生成模型接口 ====================

# 生成模型定义：所有可用的生成服务及对应的 API 密钥配置
GENERATION_MODEL_DEFINITIONS = [
    {
        "id": "hunyuan3d-cloud",
        "name": "hy-3d-3.0 标准版",
        "description": "腾讯混元3D hy-3d-3.0 标准版，平衡质量与速度，推荐日常使用",
        "category": "image-to-3d",
        "input_type": "image",
        "output_type": "glb",
        "api_category": "hunyuan3d",
        "required_keys": ["HUNYUAN3D_SECRET_ID", "HUNYUAN3D_SECRET_KEY"],
        "endpoint": "/api/v1/generation/hunyuan3d/upload",
        "icon": "hunyuan3d",
        "tags": ["云端API", "高质量", "腾讯"],
        "priority": 1,
    },
    {
        "id": "hunyuan3d-cloud-pro",
        "name": "hy-3d-3.1 专业版",
        "description": "腾讯混元3D hy-3d-3.1 专业版，最高质量，适合精细模型",
        "category": "image-to-3d",
        "input_type": "image",
        "output_type": "glb",
        "api_category": "hunyuan3d",
        "required_keys": ["HUNYUAN3D_SECRET_ID", "HUNYUAN3D_SECRET_KEY"],
        "endpoint": "/api/v1/generation/hunyuan3d/upload",
        "icon": "hunyuan3d",
        "tags": ["云端API", "专业版", "腾讯"],
        "priority": 2,
    },
    {
        "id": "hunyuan3d-cloud-express",
        "name": "HY-3D-Express 极速版",
        "description": "腾讯混元3D国际站极速版，10-20秒快速生成",
        "category": "image-to-3d",
        "input_type": "image",
        "output_type": "glb",
        "api_category": "hunyuan3d",
        "required_keys": ["HUNYUAN3D_SECRET_ID", "HUNYUAN3D_SECRET_KEY"],
        "endpoint": "/api/v1/generation/hunyuan3d/upload",
        "icon": "hunyuan3d",
        "tags": ["云端API", "极速", "腾讯"],
        "priority": 3,
    },
]


@router.get("/available-models")
async def get_available_models(
    db: AsyncSession = Depends(get_db),
):
    """
    获取所有可用的生成模型及其配置状态

    无需管理员权限，生成页面需要查询模型可用性

    Returns:
        models: 模型列表，每个包含配置状态
        - id: 模型ID
        - name: 显示名称
        - description: 描述
        - configured: 是否已配置密钥（true=可用，false=需配置）
        - missing_keys: 缺少的配置项列表
        - available: 是否真正可用（configured + enabled）
    """
    try:
        from app.config import settings as app_settings

        # 查询所有 API 密钥配置
        result = await db.execute(
            select(ApiKeyConfig).where(ApiKeyConfig.is_active == True)
        )
        configs = result.scalars().all()
        config_map = {cfg.config_key: cfg.value for cfg in configs}

        models = []
        for model_def in GENERATION_MODEL_DEFINITIONS:
            missing_keys = []
            configured = True

            for key in model_def["required_keys"]:
                # 优先从数据库读取，再从环境变量读取
                db_val = config_map.get(key, "")
                env_raw = getattr(app_settings, key, "")
                env_val = str(env_raw) if env_raw else ""
                if not db_val and not env_val:
                    missing_keys.append(key)
                    configured = False

            # 检查启用状态：数据库 > 环境变量 > 默认启用
            enabled_key = f"{model_def['api_category'].upper()}_ENABLED"
            enabled = True  # 默认启用（如果相关服务没有启用开关）
            if enabled_key in config_map:
                enabled = config_map.get(enabled_key, "").lower() == "true"
            else:
                env_enabled = getattr(app_settings, enabled_key, None)
                if env_enabled is not None:
                    enabled = bool(env_enabled)

            models.append({
                **model_def,
                "configured": configured,
                "available": configured and enabled,
                "missing_keys": missing_keys,
                "enabled": enabled,
            })

        return {
            "models": models,
            "total": len(models),
            "available_count": sum(1 for m in models if m["available"]),
        }
    except Exception as e:
        logger.error(f"Failed to get available models: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to get available models: {str(e)}"
        )
