"""审计日志模型 - 记录模型/页面等关键操作，供仪表盘最近活动展示。"""
from sqlalchemy import Column, String, DateTime, Text, Integer
from sqlalchemy.sql import func
from app.database import Base


class AuditLog(Base):
    """审计日志：记录谁、什么时候、对什么对象做了什么操作。"""
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, autoincrement=True, index=True)
    user_id = Column(String(36), nullable=True, index=True, comment="操作人ID")
    username = Column(String(100), nullable=True, comment="操作人名称")
    action = Column(String(50), nullable=False, index=True, comment="操作类型：upload/approve/reject/update/delete/publish")
    target_type = Column(String(50), nullable=False, comment="对象类型：model/page/template/menu/engine")
    target_id = Column(String(36), nullable=True, index=True, comment="对象ID")
    target_name = Column(String(255), nullable=True, comment="对象名称")
    status = Column(String(50), nullable=True, comment="操作后的状态，用于前端标签展示")
    detail = Column(Text, nullable=True, comment="额外详情（JSON或简短描述）")
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True, comment="操作时间")
