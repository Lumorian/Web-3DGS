"""
Web3D Backend - 租户数据模型
Tenant database models - Multi-tenant SaaS isolation
"""
from sqlalchemy import Column, String, Integer, BigInteger, DateTime, Text, ForeignKey, JSON
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
import uuid

from app.database import Base


class Tenant(Base):
    """
    租户表
    Tenants table - Stores tenant (organization/brand) information for multi-tenant isolation
    """
    __tablename__ = "tenants"

    # 主键 / Primary key (SQLite用String存储UUID)
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 基本信息 / Basic information
    name = Column(String(255), nullable=False)                          # 租户名称（公司/品牌名）
    slug = Column(String(100), unique=True, nullable=False, index=True)  # URL友好标识
    domain = Column(String(255), nullable=True)                         # 自定义域名
    api_key = Column(String(255), unique=True, nullable=True)           # API访问密钥

    # 套餐与状态 / Plan and status
    plan_type = Column(String(50), default="free", nullable=False)      # 套餐：free/professional/enterprise
    status = Column(String(20), default="active", nullable=False)       # 状态：active/suspended/cancelled

    # 配额限制 / Quota limits
    max_models = Column(Integer, default=10)                            # 最大模型数（free:10, pro:100, ent:unlimited）
    max_storage_bytes = Column(BigInteger, default=1073741824)          # 存储配额(1GB)
    max_ai_generations_monthly = Column(Integer, default=50)            # AI生成次数/月
    max_pages = Column(Integer, default=5)                              # 最大页面数

    # 元数据 / Metadata
    owner_user_id = Column(String(36), ForeignKey("users.id"), nullable=True)
    logo_url = Column(String(500), nullable=True)
    favicon_url = Column(String(500), nullable=True)

    # 时间戳 / Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=True)         # 套餐过期时间

    # 关系 / Relationships
    config = relationship("TenantConfig", back_populates="tenant", uselist=False, cascade="all, delete-orphan")
    users = relationship("User", back_populates="tenant", foreign_keys="User.tenant_id")
    owner = relationship("User", foreign_keys=[owner_user_id])

    def __repr__(self):
        return f"<Tenant(id={self.id}, name={self.name}, slug={self.slug}, plan={self.plan_type})>"


class TenantConfig(Base):
    """
    租户配置表
    Tenant configs table - Stores tenant-specific theme, SEO, and feature settings
    """
    __tablename__ = "tenant_configs"

    # 主键 / Primary key
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 外键关联租户 / Foreign key to tenants table
    tenant_id = Column(String(36), ForeignKey("tenants.id", ondelete="CASCADE"), unique=True, nullable=False, index=True)

    # 主题配置 / Theme configuration
    theme_config = Column(JSON, nullable=True)                          # CSS变量、颜色方案

    # SEO配置 / SEO configuration
    site_title = Column(String(255), nullable=True)
    site_description = Column(Text, nullable=True)
    meta_keywords = Column(String(500), nullable=True)

    # 功能开关 / Feature toggles
    features_enabled = Column(JSON, nullable=True)                      # {"ai_generation": true, "plugin_market": true, ...}

    # 自定义代码注入 / Custom code injection
    custom_head_html = Column(Text, nullable=True)                      # 自定义<head>内容
    custom_footer_html = Column(Text, nullable=True)                    # 自定义footer内容

    # 时间戳 / Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # 关系 / Relationships
    tenant = relationship("Tenant", back_populates="config")

    def __repr__(self):
        return f"<TenantConfig(tenant_id={self.tenant_id})>"
