"""
Web3D Backend - 3D模型Schema
3D Model request/response schemas
"""
from pydantic import BaseModel, Field, model_validator
from typing import Optional, List, Dict, Any
from datetime import datetime
from enum import Enum
import json


class ModelCategory(str, Enum):
    """模型分类枚举"""
    CHARACTER = "character"
    SCENE = "scene"
    PROP = "prop"
    VEHICLE = "vehicle"
    BOX = "box"
    ANIMATION = "animation"
    NATURE = "nature"
    ANIMAL = "animal"
    ARCHITECTURE = "architecture"
    FOOD = "food"
    INDUSTRY = "industry"
    ART = "art"
    OTHER = "other"


class ModelStatus(str, Enum):
    """模型状态枚举"""
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    ARCHIVED = "archived"
    DISABLED = "disabled"


class ModelFormat(str, Enum):
    """模型格式枚举"""
    GLB = "glb"
    GLTF = "gltf"
    FBX = "fbx"
    OBJ = "obj"
    PLY = "ply"
    SPLAT = "splat"
    STL = "stl"
    SPZ = "spz"
    SOG = "sog"
    COMPRESSED_PLY = "compressed.ply"
    STREAMING = "streaming"


class ModelBase(BaseModel):
    """模型基础Schema"""
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None
    category: ModelCategory = ModelCategory.OTHER
    format: ModelFormat
    model_url: str
    thumbnail_url: Optional[str] = None
    tags: Optional[List[str]] = None
    metadata_json: Optional[Dict[str, Any]] = None
    # 首页展示字段
    display_name: Optional[str] = None
    icon: Optional[str] = None
    color_hex: Optional[str] = None
    show_on_homepage: bool = False
    homepage_added: bool = False  # 是否已加入首页配置
    show_in_gallery: bool = False
    sort_order: int = 0
    model_url_fallback: Optional[str] = None
    stream_url: Optional[str] = None  # 流式渲染URL
    camera_params: Optional[str] = None  # 保存的相机参数JSON


class ModelCreate(ModelBase):
    """创建模型Schema"""
    file_size: int = Field(..., gt=0)
    polygon_count: Optional[int] = None
    texture_count: Optional[int] = None
    stream_url: Optional[str] = None


class ModelUpdate(BaseModel):
    """更新模型Schema"""
    name: Optional[str] = Field(None, min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[ModelCategory] = None
    thumbnail_url: Optional[str] = None
    tags: Optional[List[str]] = None
    metadata_json: Optional[Dict[str, Any]] = None
    polygon_count: Optional[int] = None
    texture_count: Optional[int] = None
    # 首页展示字段
    display_name: Optional[str] = None
    icon: Optional[str] = None
    color_hex: Optional[str] = None
    show_on_homepage: Optional[bool] = None
    homepage_added: Optional[bool] = None
    show_in_gallery: Optional[bool] = None
    sort_order: Optional[int] = None
    model_url_fallback: Optional[str] = None
    stream_url: Optional[str] = None
    camera_params: Optional[str] = None
    weather_region: Optional[dict] = None  # 天气地区 {"city","lat","lon"}（JSON 字符串入库，响应还原为 dict）


class ModelReviewRequest(BaseModel):
    """模型审核请求Schema"""
    status: ModelStatus
    rejection_reason: Optional[str] = None


class ModelResponse(ModelBase):
    """模型响应Schema"""
    id: str
    status: ModelStatus
    file_size: int
    polygon_count: Optional[int] = None
    texture_count: Optional[int] = None
    created_by: str
    reviewed_by: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    rejection_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    # 社交统计
    likes_count: int = 0
    views_count: int = 0
    # 首页展示字段（响应中返回）
    display_name: Optional[str] = None
    icon: Optional[str] = None
    color_hex: Optional[str] = None
    show_on_homepage: bool = False
    homepage_added: bool = False  # 是否已加入首页配置
    show_in_gallery: bool = False
    sort_order: int = 0
    model_url_fallback: Optional[str] = None
    weather_region: Optional[dict] = None  # 天气地区（JSON 文本入库，响应还原为 dict；非法/为空 → None）

    has_streaming: bool = False  # 磁盘上是否有 meta.json + .webp 流式渲染文件
    has_lod: bool = False         # 是否有 lod-meta.json 渐进式 LOD 格式文件

    class Config:
        from_attributes = True

    @staticmethod
    def _fix_model_url(url: str) -> str:
        """将本地绝对路径转为 /static-models/ URL 路径。

        ★ 额外兜底：把 Windows 反斜杠统一为正斜杠。
          后端部分逻辑用 os.path.join 拼接相对路径后直接入库，Windows 上会产出
          /static-models/supersplat\\<id>\\meta.json 这类 URL，而 HTTP 路径只认
          正斜杠，会导致模型 404（且此类脏数据不会被其他分支修复）。
          对站点内 URL 仅替换分隔符，不影响缩略图查询串（如 ?t=xxx）。
        """
        if not url or url.startswith('http'):
            return url
        if url.startswith('/'):
            return url.replace('\\', '/')
        from pathlib import Path
        try:
            url_path = Path(url).resolve()
            parts = url_path.parts
            models_idx = parts.index('models')
            url_parts = parts[models_idx + 1:]
            return '/static-models/' + '/'.join(url_parts).replace('\\', '/')
        except (ValueError, IndexError):
            return url

    @model_validator(mode='before')
    @classmethod
    def convert_paths(cls, data):
        """自动修复 model_url 路径（支持 ORM 对象和 dict 两种输入），
        并对枚举字段做容错，避免单条脏数据导致整个列表接口 500。
        ORM 对象先物化为列属性字典（★ 不原地 setattr，避免污染会话内模型实例——
        如 weather_region 解析把 str 换成 dict 后，会被 get_db 结束时的 commit 写回 Text 列）。"""
        # ORM 实例 → 物化为 {列名: 值}；非 ORM 输入（普通对象等）保持原样走 getattr 兜底
        if not isinstance(data, dict):
            try:
                from sqlalchemy import inspect as sa_inspect
                data = {
                    c.key: getattr(data, c.key)
                    for c in sa_inspect(data).mapper.column_attrs
                }
            except Exception:
                pass

        # 枚举合法值集合
        valid_formats = {f.value for f in ModelFormat}
        valid_categories = {c.value for c in ModelCategory}
        valid_status = {s.value for s in ModelStatus}

        def _safe_enum(value, valid_set, default):
            """非法枚举值降级为默认值，避免 pydantic ValidationError"""
            if value in valid_set:
                return value
            return default

        if isinstance(data, dict):
            if 'model_url' in data:
                data['model_url'] = cls._fix_model_url(data['model_url'])
            # 枚举容错（dict 输入）
            if 'format' in data:
                data['format'] = _safe_enum(data['format'], valid_formats, 'glb')
            if 'category' in data:
                data['category'] = _safe_enum(data['category'], valid_categories, 'other')
            if 'status' in data:
                data['status'] = _safe_enum(data['status'], valid_status, 'pending')
        else:
            # ORM 对象 → 直接修改属性
            url = getattr(data, 'model_url', '')
            fixed = cls._fix_model_url(url)
            if fixed != url:
                data.model_url = fixed
            # 枚举容错（ORM 输入）
            for field, valid_set, default in (
                ('format', valid_formats, 'glb'),
                ('category', valid_categories, 'other'),
                ('status', valid_status, 'pending'),
            ):
                cur = getattr(data, field, None)
                if cur is not None and cur not in valid_set:
                    setattr(data, field, default)

        # weather_region：ORM 侧为 JSON 文本，响应归一为 dict（非法 JSON/非对象/空 → None）；
        # dict 输入（创建/更新请求）原样透传，便于 ModelCreate/ModelUpdate 复用同一校验。
        raw_region = data.get('weather_region') if isinstance(data, dict) else getattr(data, 'weather_region', None)
        if isinstance(raw_region, str):
            parsed = None
            if raw_region.strip():
                try:
                    candidate = json.loads(raw_region)
                except (ValueError, TypeError):
                    candidate = None
                if isinstance(candidate, dict):
                    parsed = candidate
            if isinstance(data, dict):
                data['weather_region'] = parsed
            else:
                data.weather_region = parsed
        return data


class ModelListResponse(BaseModel):
    """模型列表响应Schema"""
    data: List[ModelResponse]
    total: int
    page: int
    page_size: int
    total_pages: int


class BatchDeleteRequest(BaseModel):
    """批量删除请求Schema"""
    ids: List[str]


class BatchReviewRequest(BaseModel):
    """批量审核请求Schema"""
    ids: List[str]
    status: ModelStatus
    rejection_reason: Optional[str] = None
