"""
ConvertTask - 模型格式转换任务持久化模型
将转换记录存入数据库，刷新不丢失
"""
from sqlalchemy import Column, String, Integer, DateTime, Text, ForeignKey
from sqlalchemy.sql import func
import uuid

from app.database import Base


class ConvertTask(Base):
    """模型格式转换任务表"""
    __tablename__ = "convert_tasks"

    id = Column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    file_name = Column(String(255), nullable=False)
    source_format = Column(String(32), nullable=False)
    target_format = Column(String(32), nullable=False)
    file_size = Column(String(32), nullable=True)       # 前端显示用，如 "22.1MB"
    status = Column(String(16), nullable=False, default="running", index=True)  # running/completed/failed
    progress = Column(Integer, nullable=False, default=0)
    message = Column(Text, nullable=True)
    output_path = Column(String(512), nullable=True)
    quality = Column(String(16), nullable=True, default="standard")
    task_id = Column(String(36), nullable=False, unique=True, index=True)  # 对应文件目录 UUID

    created_by = Column(String(36), ForeignKey("users.id"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "file_name": self.file_name,
            "source_format": self.source_format,
            "target_format": self.target_format,
            "targetFormat": self.target_format,  # 前端 camelCase 兼容
            "sourceFormat": self.source_format,
            "fileName": self.file_name,
            "file_size": self.file_size or "",
            "fileSize": self.file_size or "",
            "status": self.status,
            "progress": self.progress,
            "message": self.message or "",
            "output_path": self.output_path or "",
            "outputPath": self.output_path or "",
            "quality": self.quality or "standard",
            "task_id": self.task_id,
            "taskId": self.task_id,
            "created_at": self.created_at.isoformat() if self.created_at else "",
            "createdAt": self.created_at.isoformat() if self.created_at else "",
            "updated_at": self.updated_at.isoformat() if self.updated_at else "",
            "updatedAt": self.updated_at.isoformat() if self.updated_at else "",
        }
