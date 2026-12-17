"""
Web3D Backend - 页面搭建器数据模型
Page Builder database models - Pages and version management
"""
from sqlalchemy import Column, String, Integer, Boolean, DateTime, Text, ForeignKey
from sqlalchemy.sql import func
from sqlalchemy.orm import relationship
import uuid

from app.database import Base


class Page(Base):
    """
    页面表
    Pages table - Stores page builder pages with draft/published schema
    """
    __tablename__ = "pages"

    # 主键 / Primary key
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 租户关联 / Tenant association
    tenant_id = Column(String(36), ForeignKey("tenants.id"), nullable=True, index=True)

    # 基本信息 / Basic information
    title = Column(String(200), nullable=False)
    slug = Column(String(200), nullable=False)
    description = Column(Text, nullable=True)

    # 状态与版本 / Status and version
    status = Column(String(20), default="draft")  # draft/published/archived
    current_version = Column(Integer, default=1)

    # Schema JSON / Schema data
    schema_json = Column(Text, nullable=True)  # 当前草稿JSON
    published_schema_json = Column(Text, nullable=True)  # 已发布版本JSON

    # SEO / Search engine optimization
    seo_title = Column(String(200), nullable=True)
    seo_description = Column(Text, nullable=True)

    # 首页标记 / Homepage flag
    is_homepage = Column(Boolean, default=False)

    # 创建者 / Creator
    created_by = Column(String(36), ForeignKey("users.id"), nullable=True)

    # 时间戳 / Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # 关系 / Relationships
    versions = relationship(
        "PageVersion",
        back_populates="page",
        order_by="PageVersion.version_number.desc()",
        cascade="all, delete-orphan",
    )
    creator = relationship("User", foreign_keys=[created_by])

    def __repr__(self):
        return f"<Page(id={self.id}, title={self.title}, status={self.status})>"


class PageVersion(Base):
    """
    页面版本表
    Page versions table - Stores versioned schema snapshots for rollback
    """
    __tablename__ = "page_versions"

    # 主键 / Primary key
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 外键关联页面 / Foreign key to pages table
    page_id = Column(String(36), ForeignKey("pages.id", ondelete="CASCADE"), nullable=False, index=True)

    # 版本信息 / Version info
    version_number = Column(Integer, nullable=False)
    schema_json = Column(Text, nullable=False)
    change_summary = Column(String(500), nullable=True)

    # 创建者 / Creator
    created_by = Column(String(36), ForeignKey("users.id"), nullable=True)

    # 时间戳 / Timestamps
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # 关系 / Relationships
    page = relationship("Page", back_populates="versions")

    def __repr__(self):
        return f"<PageVersion(id={self.id}, page_id={self.page_id}, v={self.version_number})>"
