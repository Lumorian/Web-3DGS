"""
Web3D Backend - 3D模型数据模型
3D Model database models
"""
from sqlalchemy import Column, String, Integer, BigInteger, Boolean, DateTime, Text, Enum as SQLEnum, ForeignKey, JSON
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship, backref
import uuid

from app.database import Base


class Model3D(Base):
    """
    3D模型表
    3D Models table - Stores 3D model metadata and file information
    """
    __tablename__ = "models_3d"
    
    # 主键 / Primary key
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    
    # 基本信息 / Basic information
    name = Column(String(255), nullable=False, index=True)
    description = Column(Text, nullable=True)
    
    # 分类与状态 / Category and status
    # 注意：数据库实际列类型为 character varying (varchar)，不能用 SQLEnum（PostgreSQL 不允许
    # varchar 与 enum 类型直接比较，会报 UndefinedFunctionError）。
    category = Column(
        String(20),
        nullable=False,
        default='other'
    )
    status = Column(
        String(16),
        nullable=False,
        default='pending',
        index=True
    )
    
    # 文件信息 / File information
    thumbnail_url = Column(String, nullable=True)
    model_url = Column(String, nullable=False)  # 3D模型文件URL
    format = Column(
        String(20),
        nullable=False
    )
    file_size = Column(BigInteger, nullable=False)  # 文件大小（字节）
    
    # 技术元数据 / Technical metadata
    polygon_count = Column(Integer, nullable=True)  # 面数
    texture_count = Column(Integer, nullable=True)  # 贴图数量
    metadata_json = Column(JSON, nullable=True)  # 额外元数据（JSON格式）
    
    # 标签 / Tags
    tags = Column(JSON, nullable=True)  # 标签列表
    
    # 首页展示字段 / Homepage display fields
    display_name = Column(String(255), nullable=True)  # 首页展示名称（如"蓝色大闪蝶"）
    icon = Column(String(50), nullable=True)  # UI图标/emoji（如"🦋"）
    color_hex = Column(String(7), nullable=True)  # 主题色（如"#667eea"）
    show_on_homepage = Column(Boolean, default=False)  # 是否在首页展示
    homepage_added = Column(Boolean, default=False)  # 是否已加入首页配置（关闭后仍保留在官网套件管理）
    show_in_gallery = Column(Boolean, default=False)  # 是否在画廊网格展示
    sort_order = Column(Integer, default=0)  # 首页排序权重（越大越靠前）
    model_url_fallback = Column(Text, nullable=True)  # 备用模型文件URL
    stream_url = Column(String, nullable=True)  # 流式渲染URL（指向 meta.json 或 .sog）
    camera_params = Column(String, nullable=True)  # 保存的相机参数JSON（{"p":[x,y,z],"a":[pitch,yaw,roll],"d":distance,"f":fov}）
    weather_region = Column(Text, nullable=True)  # 天气地区JSON文本（{"city","lat","lon"}，大屏天气接入口）
    
    # 租户关联 / Tenant association (nullable for backward compatibility)
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=True, index=True)

    # 数据来源 / Data source
    data_source = Column(String(20), nullable=False, default="official")

    # 关联用户 / Related user
    created_by = Column(String(36), ForeignKey("users.id"), nullable=False, index=True)
    
    # 审核信息 / Review information
    reviewed_by = Column(String(36), ForeignKey("users.id"), nullable=True)
    reviewed_at = Column(DateTime(timezone=True), nullable=True)
    rejection_reason = Column(Text, nullable=True)
    
    # 社交统计 / Social statistics
    likes_count = Column(Integer, default=0, nullable=False)  # 点赞数
    views_count = Column(Integer, default=0, nullable=False)  # 观看数
    
    # 时间戳 / Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    
    # 关系 / Relationships
    creator = relationship("User", foreign_keys=[created_by], backref="created_models")
    reviewer = relationship("User", foreign_keys=[reviewed_by], backref="reviewed_models")
    # ★ 2026-09-22：子表必须随模型级联硬删除。
    #   SQLite 默认未开启 PRAGMA foreign_keys，FK 的 ondelete=CASCADE 不会生效；
    #   model_likes 原有 relationship 的默认行为是把 model_id 置 NULL，而该列 NOT NULL
    #   → 删除带点赞的模型时 500 (NOT NULL constraint failed: model_likes.model_id)。
    #   这里在 ORM 层显式级联，不依赖数据库外键是否被强制。
    annotations = relationship(
        "Annotation", backref="model", cascade="all, delete-orphan"
    )
    assets = relationship(
        "ModelAsset", backref="model", cascade="all, delete-orphan"
    )
    
    def __repr__(self):
        return f"<Model3D(id={self.id}, name={self.name}, status={self.status})>"


class ModelLike(Base):
    """
    模型点赞记录表
    Tracks which IPs/visitors have liked which models (no auth required)
    """
    __tablename__ = "model_likes"
    
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    model_id = Column(String(36), ForeignKey("models_3d.id", ondelete="CASCADE"), nullable=False, index=True)
    visitor_id = Column(String(64), nullable=False, index=True)  # 访客标识（基于 IP + UserAgent 哈希）
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    
    # 关系
    model = relationship("Model3D", backref=backref("likes", cascade="all, delete-orphan"))
    
    def __repr__(self):
        return f"<ModelLike(model_id={self.model_id}, visitor_id={self.visitor_id})>"
