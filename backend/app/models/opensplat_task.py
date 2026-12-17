"""
OpenSplat 训练任务模型

OpenSplat train task persistence.

★ 单一真源设计（2026-08-20）：
  训练进度的权威真源 = 本表（DB 持久化），而非日志文件 / .runtime.json 快照。
  - 写入：generation.py 的 _pump 协程每 1s upsert（progress/step_info/phase），
    完成/失败时写入终态（status/error/result_url/finished_at）。
  - 读取：experimental.py 的 /task/{uid}、/tasks、日志抽屉统一优先读本表；
    日志仅作审计/追溯，不再参与进度计算（消除 round/floor 漂移与三处不一致）。
  - 快照 .runtime.json 降级为"进程内热备份"，不再作为唯一真源。
"""
from sqlalchemy import Column, String, DateTime, Integer, Text
from sqlalchemy.sql import func

from app.database import Base


class OpenSplatTask(Base):
    """OpenSplat 训练/精修任务表（进度/状态权威真源）"""
    __tablename__ = "opensplat_tasks"

    uid = Column(String(64), primary_key=True, comment="任务唯一ID（opensplat_xxxx / refine_xxxx）")
    status = Column(
        String(20),
        nullable=False,
        default="processing",
        comment="任务状态: processing/completed/failed/cancelled/lost/resumable",
    )
    progress = Column(Integer, default=0, comment="训练段进度 0-100（floor 口径，与前端一致）")
    step_info = Column(String(64), nullable=True, comment="步数信息，如 5021/12000")
    phase = Column(String(64), nullable=True, comment="阶段标识，如 colmap:feature_extractor / opensplat:train")
    total_iters = Column(Integer, nullable=True, comment="训练总步数（从 step_info 提取）")
    checkpoint_step = Column(Integer, nullable=True, comment="最近检查点步数（断点续训用）")
    message = Column(Text, nullable=True, comment="状态描述")
    task_type = Column(String(16), default="train", comment="train 初训 / refine 精修")
    engine = Column(String(32), default="opensplat", comment="引擎标识")
    device = Column(String(32), default="cpu", comment="运行设备")
    result_url = Column(String(512), nullable=True, comment="产物 URL（PLY/模型）")
    error_detail = Column(Text, nullable=True, comment="失败详情")
    ai_json = Column(Text, nullable=True, comment="AI 决策信息 JSON（早停/图片筛选统计）")
    started_at = Column(DateTime(timezone=True), nullable=True, comment="开始时间")
    finished_at = Column(DateTime(timezone=True), nullable=True, comment="结束时间")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def to_dict(self) -> dict:
        return {
            "uid": self.uid,
            "task_id": self.uid,
            "status": self.status,
            "progress": self.progress,
            "step_info": self.step_info or "",
            "phase": self.phase or "",
            "total_iters": self.total_iters,
            "checkpoint_step": self.checkpoint_step,
            "message": self.message or "",
            "task_type": self.task_type or "train",
            "engine": self.engine or "opensplat",
            "device": self.device or "cpu",
            "result_url": self.result_url or "",
            "error_detail": self.error_detail,
            "ai": self.ai_json,
            "started_at": self.started_at.isoformat() if self.started_at else None,
            "finished_at": self.finished_at.isoformat() if self.finished_at else None,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }
