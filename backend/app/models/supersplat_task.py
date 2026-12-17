"""
SuperSplat 模型下载任务模型
"""
from sqlalchemy import Column, String, DateTime, Integer, Float, JSON, Text
from sqlalchemy.sql import func
import uuid

from app.database import Base


class SuperSplatTask(Base):
    """
    SuperSplat 模型下载/转换任务表
    """
    __tablename__ = "supersplat_tasks"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    model_id = Column(String(64), nullable=False, index=True, comment="SuperSplat 模型ID")
    version = Column(Integer, default=1, comment="模型版本号")
    title = Column(String(256), nullable=True, comment="模型标题(用户自定义)")
    remark = Column(String(512), nullable=True, comment="备注")
    status = Column(
        String(20),
        nullable=False,
        default="pending",
        comment="任务状态: pending/downloading/converting/completed/failed",
    )
    progress = Column(Integer, default=0, comment="进度 0-100")
    message = Column(String(512), nullable=True, comment="状态描述")
    gaussian_count = Column(Integer, nullable=True, comment="高斯点数")
    compressed_size = Column(Float, nullable=True, comment="压缩包大小(MB)")
    ply_size = Column(Float, nullable=True, comment="PLY文件大小(MB)")
    meta_json = Column(JSON, nullable=True, comment="模型 meta.json 信息")
    file_list = Column(JSON, nullable=True, comment="已下载文件列表")
    output_dir = Column(String(512), nullable=True, comment="输出目录路径")
    ply_path = Column(String(512), nullable=True, comment="PLY文件路径")
    error_detail = Column(Text, nullable=True, comment="错误详情")
    cdn_used = Column(String(256), nullable=True, comment="实际使用的CDN地址")
    downloaded_files = Column(Integer, nullable=True, comment="成功下载的分片数")
    imported = Column(Integer, default=0, comment="是否已导入模型管理: 0=否, 1=是")
    imported_model_id = Column(String(36), nullable=True, comment="导入后在 Model3D 表中的记录ID")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def to_dict(self):
        return {
            "id": self.id,
            "model_id": self.model_id,
            "version": self.version,
            "title": self.title or self.model_id,
            "remark": self.remark,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "gaussian_count": self.gaussian_count,
            "compressed_size": self.compressed_size,
            "ply_size": self.ply_size,
            "file_list": self.file_list,
            "ply_path": self.ply_path,
            "error_detail": self.error_detail,
            "output_dir": self.output_dir,
            "downloaded_files": self.downloaded_files,
            "imported": bool(self.imported) if self.imported else False,
            "imported_model_id": self.imported_model_id,
            "cdn_used": self.cdn_used,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
