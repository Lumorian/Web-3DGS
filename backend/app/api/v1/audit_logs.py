"""审计日志 API - 仪表盘最近活动数据源。"""
from datetime import datetime, timedelta
from typing import Optional
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import select, desc
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models.audit_log import AuditLog
from app.dependencies import get_current_user
from app.models.user import User

router = APIRouter()


class AuditLogOut(BaseModel):
    id: int
    user_id: Optional[str] = None
    username: Optional[str] = None
    action: str
    target_type: str
    target_id: Optional[str] = None
    target_name: Optional[str] = None
    status: Optional[str] = None
    detail: Optional[str] = None
    created_at: Optional[datetime] = None

    class Config:
        from_attributes = True


@router.get("/recent", response_model=list[AuditLogOut])
async def get_recent_audit_logs(
    limit: int = Query(10, ge=1, le=100),
    days: int = Query(7, ge=1, le=90),
    target_type: Optional[str] = Query(None, description="按对象类型过滤，如 model/page"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """获取最近审计日志，用于仪表盘最近活动列表。"""
    since = datetime.utcnow() - timedelta(days=days)
    stmt = select(AuditLog).where(AuditLog.created_at >= since)
    if target_type:
        stmt = stmt.where(AuditLog.target_type == target_type)
    stmt = stmt.order_by(desc(AuditLog.created_at)).limit(limit)
    result = await db.execute(stmt)
    return result.scalars().all()


class AuditLogCreate(BaseModel):
    action: str
    target_type: str
    target_id: Optional[str] = None
    target_name: Optional[str] = None
    status: Optional[str] = None
    detail: Optional[str] = None


@router.post("/", response_model=AuditLogOut)
async def create_audit_log(
    payload: AuditLogCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """手动写入审计日志（一般由 service 层调用）。"""
    log = AuditLog(
        user_id=str(current_user.id) if current_user else None,
        username=current_user.username if current_user else None,
        action=payload.action,
        target_type=payload.target_type,
        target_id=payload.target_id,
        target_name=payload.target_name,
        status=payload.status,
        detail=payload.detail,
    )
    db.add(log)
    await db.commit()
    await db.refresh(log)
    return log
