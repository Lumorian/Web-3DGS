"""
空间标注模型（model_annotations）

★ 顶尖可扩展设计（2026-08-23）：
  标注业务成败在数据层。本表采用「结构化键列 + data JSON 文档」双轨：
    - 键列（model_id/annotation_id/parent_id/level/kind/min_dist/max_dist/sort_order/
      tenant_id/deleted_at/version/created_by）用于索引、过滤、层级、LOD、软删、租户隔离、乐观锁；
    - data(JSON) 存前端 ModelAnnotation 的完整对象，作为权威载荷。
  前端新增/改名标注字段 → 只需改前端，后端零迁移（满足"表结构可随时扩展"）。
  坐标统一存模型局部坐标（position），跟随 modelTransform 自动跟随（前端已验证）。
"""
from sqlalchemy import (
    Column, String, Integer, Float, DateTime, JSON, Boolean, ForeignKey, Index,
)
from sqlalchemy.sql import func

from app.database import Base


class Annotation(Base):
    """模型空间标注表（按 model_id 维度，支持层级/LOD/绑定/租户）"""
    __tablename__ = "model_annotations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # 业务主键（前端生成的标注 id，如 uuid 或 'a1'）
    annotation_id = Column(String(64), nullable=False, index=True)
    model_id = Column(
        String(36), ForeignKey("models_3d.id", ondelete="CASCADE"),
        nullable=False, index=True,
    )
    tenant_id = Column(String(36), nullable=True, index=True)  # 随模型继承租户

    # —— 结构化键列（用于过滤/层级/LOD/排序）——
    parent_id = Column(String(64), nullable=True, index=True)
    level = Column(Integer, default=0, nullable=False)        # 0-3 层级
    kind = Column(String(32), default="pin", nullable=False)  # 对应前端 type
    min_dist = Column(Float, nullable=True)                   # LOD 近距
    max_dist = Column(Float, nullable=True)                   # LOD 远距
    sort_order = Column(Integer, default=0, nullable=False)

    # —— 权威载荷：前端 ModelAnnotation 完整对象 ——
    data = Column(JSON, nullable=False)

    # —— 并发/审计 ——
    version = Column(Integer, default=1, nullable=False)      # 乐观锁（web 编辑计数）
    # —— 同步专用（离线优先 mobile sync，2026-08-24）——
    # sync_uuid：全局唯一同步键（v4），push/pull/冲突匹配全靠它；annotation_id 仅本地展示
    sync_uuid = Column(String(36), nullable=True, unique=True, index=True)
    # sync_version：同步逻辑时钟，仅同步模块读写；与上面 version（编辑计数）物理隔离
    sync_version = Column(Integer, default=0, nullable=False)
    created_by = Column(String(36), nullable=True)
    deleted_at = Column(DateTime(timezone=True), nullable=True, index=True)  # 软删

    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    __table_args__ = (
        Index("ix_annotation_model_active", "model_id", "deleted_at"),
    )

    def to_payload(self) -> dict:
        """返回前端可直接消费的标注对象（data 原样回放）。"""
        payload = dict(self.data or {}) if isinstance(self.data, dict) else {}
        # 强制以键列 id 为准：data 内 id 与表 annotation_id 必须一致，
        # 否则前端读回后 upsert 匹配不上 → 软删+重建产生重复历史行
        payload["id"] = self.annotation_id
        if "parentId" not in payload and self.parent_id is not None:
            payload["parentId"] = self.parent_id
        if "level" not in payload:
            payload["level"] = self.level
        if "type" not in payload:
            payload["type"] = self.kind
        if "minDist" not in payload:
            payload["minDist"] = self.min_dist
        if "maxDist" not in payload:
            payload["maxDist"] = self.max_dist
        if "sortOrder" not in payload:
            payload["sortOrder"] = self.sort_order
        payload["version"] = self.version
        return payload
