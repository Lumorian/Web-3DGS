"""
数据库迁移 API —— 开发机 SQLite -> PostgreSQL 全量数据同步
==========================================================
仅管理员可用。供前端「表结构字典」页的「数据迁移」抽屉调用，
也支持 deploy 阶段通过 AUTO_MIGRATE_SEED 环境变量由后端自启。
"""
from __future__ import annotations

from typing import Optional
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.database.migrate import migrate_sqlite_to_pg, preview_migration
from app.models.user import User
from app.dependencies import require_role

router = APIRouter(prefix="/system/db", tags=["数据库迁移"])


class MigrateRequest(BaseModel):
    sqlite_path: Optional[str] = None  # 默认开发机 web3d.db
    pg_url: Optional[str] = None       # 默认 settings.DATABASE_URL
    mode: str = "upsert"               # upsert | overwrite
    tables: Optional[list[str]] = None # 限定表；默认全部


@router.post("/migrate/sqlite-to-pg", summary="迁移 SQLite 数据到 PostgreSQL")
async def api_migrate_sqlite_to_pg(
    req: MigrateRequest,
    current_user: User = Depends(require_role("admin")),
):
    """把开发环境 SQLite 全量数据同步到目标 PostgreSQL（客户/本地 PG）。"""
    return await migrate_sqlite_to_pg(
        sqlite_path=req.sqlite_path,
        pg_url=req.pg_url,
        mode=req.mode,
        tables=req.tables,
    )


@router.post("/migrate/preview", summary="迁移前预览（表与行数）")
async def api_preview_migration(
    current_user: User = Depends(require_role("admin")),
    req: Optional[MigrateRequest] = None,
):
    """返回源/目标表清单与行数，供迁移前确认。"""
    sp = req.sqlite_path if req else None
    pu = req.pg_url if req else None
    return await preview_migration(sqlite_path=sp, pg_url=pu)
