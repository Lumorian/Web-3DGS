"""
Web3D Backend - 模型资产数据模型
Model Asset: stores derived files (LOD versions, thumbnails, analysis results, etc.)
"""
from sqlalchemy import Column, String, Integer, Text, DateTime, ForeignKey, Index
from sqlalchemy.sql import func
import uuid

from app.database import Base


class ModelAsset(Base):
    """
    模型资产表
    Model Assets table - Stores derived files (LOD versions, thumbnails, analysis, etc.)
    """
    __tablename__ = "model_assets"

    # 主键
    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))

    # 关联模型
    model_id = Column(String(36), ForeignKey("models_3d.id"), nullable=False, index=True)

    # 资产类型
    # lod_high / lod_medium / lod_low / thumbnail_front / thumbnail_side / analysis / compressed
    asset_type = Column(String(50), nullable=False, index=True)

    # 文件路径
    file_path = Column(String(500), nullable=False)

    # 文件大小（字节）
    file_size = Column(Integer, nullable=True)

    # 额外信息（JSON格式，存储面数、分辨率等）
    metadata_json = Column(Text, nullable=True)

    # 创建时间
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # 复合索引：按model_id + asset_type查询
    __table_args__ = (
        Index("ix_model_assets_model_type", "model_id", "asset_type"),
    )

    def __repr__(self):
        return f"<ModelAsset(id={self.id}, model_id={self.model_id}, type={self.asset_type})>"
