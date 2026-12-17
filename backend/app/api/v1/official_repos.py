"""
Web3D Backend - PlayCanvas 官方开源套件同步清单 API
Official Repos (backup manifest) API endpoints.

用于引擎中心「官方套件」页签：记录每个官方仓库的本地路径/实际版本/commit/同步日期/状态，
作为后续实验界面选用官方最新版本的备份说明。

  GET    /api/v1/official-repos           列表
  POST   /api/v1/official-repos           新增同步记录
  GET    /api/v1/official-repos/{id}      详情
  PUT    /api/v1/official-repos/{id}      更新
  DELETE /api/v1/official-repos/{id}      删除
  POST   /api/v1/official-repos/reset-seed 重置为官方初始清单（seed）
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select, delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, Dict, Optional

from app.database import get_db
from app.models.render_engine import OfficialRepo, INITIAL_OFFICIAL_REPOS
from loguru import logger

router = APIRouter()

VALID_STATUS = {"synced", "outdated", "untracked"}


# ---------- Pydantic 模型 ----------
class OfficialRepoCreate(BaseModel):
    repo_key: str = Field(..., min_length=1, max_length=64)
    display_name: str = Field(..., min_length=1, max_length=64)
    upstream: Optional[str] = None
    repo_type: Optional[str] = None
    local_path: Optional[str] = None
    version: Optional[str] = None
    commit: Optional[str] = None
    branch: Optional[str] = "main"
    synced_at: Optional[str] = None
    status: str = "synced"
    note: Optional[str] = None


class OfficialRepoUpdate(BaseModel):
    display_name: Optional[str] = None
    upstream: Optional[str] = None
    repo_type: Optional[str] = None
    local_path: Optional[str] = None
    version: Optional[str] = None
    commit: Optional[str] = None
    branch: Optional[str] = None
    synced_at: Optional[str] = None
    status: Optional[str] = None
    note: Optional[str] = None


# ---------- seed ----------
async def ensure_seed_official_repos(db: AsyncSession) -> None:
    """
    首次访问时若 official_repos 为空，写入官方初始清单（幂等 + 并发安全）。
    """
    result = await db.execute(select(OfficialRepo).limit(1))
    if result.scalars().first() is not None:
        return
    for item in INITIAL_OFFICIAL_REPOS:
        db.add(OfficialRepo(
            repo_key=item["repo_key"],
            display_name=item["display_name"],
            upstream=item.get("upstream"),
            repo_type=item.get("repo_type"),
            local_path=item.get("local_path"),
            version=item.get("version"),
            commit=item.get("commit"),
            branch=item.get("branch", "main"),
            status=item.get("status", "synced"),
            note=item.get("note"),
        ))
    try:
        await db.commit()
        logger.info(f"✅ Seeded {len(INITIAL_OFFICIAL_REPOS)} official repos (官方套件备份清单)")
    except IntegrityError:
        await db.rollback()
        logger.debug("official_repos 已由并发请求完成 seed，跳过")


# ---------- 路由 ----------
@router.get("/official-repos")
async def list_official_repos(
    status: Optional[str] = Query(None, description="按状态过滤: synced/outdated/untracked"),
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    await ensure_seed_official_repos(db)
    stmt = select(OfficialRepo)
    if status:
        if status not in VALID_STATUS:
            raise HTTPException(status_code=400, detail=f"status 必须是 {sorted(VALID_STATUS)} 之一")
        stmt = stmt.where(OfficialRepo.status == status)
    stmt = stmt.order_by(OfficialRepo.created_at.desc())
    result = await db.execute(stmt)
    rows = result.scalars().all()
    return {"success": True, "total": len(rows), "data": [r.to_dict() for r in rows]}


@router.post("/official-repos")
async def create_official_repo(
    payload: OfficialRepoCreate,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    if payload.status not in VALID_STATUS:
        raise HTTPException(status_code=400, detail=f"status 必须是 {sorted(VALID_STATUS)} 之一")
    repo = OfficialRepo(
        repo_key=payload.repo_key,
        display_name=payload.display_name,
        upstream=payload.upstream,
        repo_type=payload.repo_type,
        local_path=payload.local_path,
        version=payload.version,
        commit=payload.commit,
        branch=payload.branch or "main",
        status=payload.status,
        note=payload.note,
    )
    db.add(repo)
    try:
        await db.commit()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(status_code=409, detail=f"repo_key={payload.repo_key} 已存在")
    await db.refresh(repo)
    return {"success": True, "data": repo.to_dict()}


@router.get("/official-repos/{repo_id}")
async def get_official_repo(repo_id: str, db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    row = (await db.execute(select(OfficialRepo).where(OfficialRepo.id == repo_id))).scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail="记录不存在")
    return {"success": True, "data": row.to_dict()}


@router.put("/official-repos/{repo_id}")
async def update_official_repo(
    repo_id: str,
    payload: OfficialRepoUpdate,
    db: AsyncSession = Depends(get_db),
) -> Dict[str, Any]:
    row = (await db.execute(select(OfficialRepo).where(OfficialRepo.id == repo_id))).scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail="记录不存在")
    data = payload.model_dump(exclude_unset=True)
    if "status" in data and data["status"] not in VALID_STATUS:
        raise HTTPException(status_code=400, detail=f"status 必须是 {sorted(VALID_STATUS)} 之一")
    for k, v in data.items():
        setattr(row, k, v)
    await db.commit()
    await db.refresh(row)
    return {"success": True, "data": row.to_dict()}


@router.delete("/official-repos/{repo_id}")
async def delete_official_repo(repo_id: str, db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    row = (await db.execute(select(OfficialRepo).where(OfficialRepo.id == repo_id))).scalars().first()
    if not row:
        raise HTTPException(status_code=404, detail="记录不存在")
    await db.execute(delete(OfficialRepo).where(OfficialRepo.id == repo_id))
    await db.commit()
    return {"success": True, "message": "已删除"}


@router.post("/official-repos/reset-seed")
async def reset_seed_official_repos(db: AsyncSession = Depends(get_db)) -> Dict[str, Any]:
    """清空并重置为官方初始清单（用于恢复默认备份说明）"""
    await db.execute(delete(OfficialRepo))
    await ensure_seed_official_repos(db)
    result = await db.execute(select(OfficialRepo))
    rows = result.scalars().all()
    return {"success": True, "total": len(rows), "data": [r.to_dict() for r in rows]}
