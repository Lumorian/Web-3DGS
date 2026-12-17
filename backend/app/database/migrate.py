"""
SQLite -> PostgreSQL 数据迁移核心模块 (Single source of truth)
==============================================================
开发机默认用 SQLite(web3d.db) 迭代，生产/客户机用 PostgreSQL。
本模块把「开发环境 SQLite 全量数据」同步到「目标 PostgreSQL」，
保证客户开箱即用时数据与开发环境完全一致。

设计要点：
1. 目标表结构以 SQLAlchemy `Base.metadata` 为权威来源 —— 自动建表，
   无需手维护 init_database.sql 与 ORM 的偏差。
2. 类型感知转换：SQLite 存的是 text/int/float/blob，PostgreSQL 有
   JSONB / Boolean / DateTime / UUID / Enum / ARRAY 等，逐列按 ORM 类型转换。
3. 两种模式：
   - upsert  ：按主键冲突更新（保留目标已有数据，补开发侧变更）
   - overwrite：先 TRUNCATE 再全量插入（开发数据完全覆盖目标）
4. 表顺序按 `Base.metadata.sorted_tables`（依赖拓扑序，父表先于子表），
   避免外键插入顺序问题。
5. 失败不致命：单表出错只记录该表错误，继续迁移其余表。
"""
from __future__ import annotations

import os
import json
import uuid
import datetime
import asyncio
from typing import Any, Optional

import aiosqlite
from sqlalchemy import create_engine, make_url, text, MetaData
from sqlalchemy.ext.asyncio import create_async_engine, AsyncEngine
from sqlalchemy.dialects.postgresql import insert as pg_insert, JSONB
from sqlalchemy.types import (
    JSON, Boolean, DateTime, Date, Time, Enum, ARRAY, UUID as SA_UUID,
)

from app.database import Base
import app.models  # noqa: F401  side-effect import，确保 Base.metadata 已登记全部表

# 默认源 SQLite（开发机 web3d.db）
DEFAULT_SQLITE_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "web3d.db"
)


# ---------------------------------------------------------------------------
# 类型感知转换
# ---------------------------------------------------------------------------
def _convert_value(col_type: Any, value: Any) -> Any:
    """把 SQLite 原始值按目标列 ORM 类型转换成 PostgreSQL 可绑定值。"""
    if value is None:
        return None

    # JSON / JSONB：SQLite 里是 JSON 文本，需解析为 dict/list
    if isinstance(col_type, (JSON, JSONB)):
        if isinstance(value, (dict, list)):
            return value
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return None
            try:
                return json.loads(s)
            except (json.JSONDecodeError, ValueError):
                return s
        return value

    # Boolean：SQLite 存 0/1 或 'true'/'false'
    if isinstance(col_type, Boolean):
        if isinstance(value, bool):
            return value
        if isinstance(value, (int, float)):
            return bool(value)
        if isinstance(value, str):
            return value.strip().lower() in ("1", "true", "t", "yes", "y")
        return bool(value)

    # DateTime
    if isinstance(col_type, DateTime):
        if isinstance(value, (datetime.datetime, datetime.date)):
            return value
        if isinstance(value, (int, float)):
            try:
                return datetime.datetime.fromtimestamp(float(value))
            except (ValueError, OverflowError, OSError):
                return None
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return None
            try:
                return datetime.datetime.fromisoformat(s.replace("Z", "+00:00"))
            except ValueError:
                for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M:%S.%f", "%Y-%m-%d"):
                    try:
                        return datetime.datetime.strptime(s, fmt)
                    except ValueError:
                        continue
                return None
        return None

    # Date
    if isinstance(col_type, Date):
        if isinstance(value, datetime.datetime):
            return value.date()
        if isinstance(value, datetime.date):
            return value
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return None
            try:
                return datetime.date.fromisoformat(s[:10])
            except ValueError:
                return None
        return None

    # Time
    if isinstance(col_type, Time):
        if isinstance(value, datetime.time):
            return value
        if isinstance(value, datetime.datetime):
            return value.time()
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return None
            try:
                return datetime.time.fromisoformat(s)
            except ValueError:
                return None
        return None

    # Enum：SQLite 存的是枚举值字符串，直接传字符串即可
    if isinstance(col_type, Enum):
        return value

    # UUID
    if isinstance(col_type, SA_UUID):
        if isinstance(value, uuid.UUID):
            return value
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return None
            try:
                return uuid.UUID(s)
            except (ValueError, AttributeError):
                return None
        return None

    # ARRAY：SQLite 里常以 JSON 文本存储
    if isinstance(col_type, ARRAY):
        if isinstance(value, (list, tuple)):
            return list(value)
        if isinstance(value, str):
            s = value.strip()
            if not s:
                return []
            try:
                return json.loads(s)
            except (json.JSONDecodeError, ValueError):
                return []
        return value

    # 默认原样返回
    return value


# ---------------------------------------------------------------------------
# 主迁移函数
# ---------------------------------------------------------------------------
async def migrate_sqlite_to_pg(
    sqlite_path: Optional[str] = None,
    pg_url: Optional[str] = None,
    mode: str = "upsert",
    tables: Optional[list[str]] = None,
    exclude_tables: Optional[list[str]] = None,
    progress_cb=None,
) -> dict:
    """
    把 SQLite 数据迁移到 PostgreSQL。

    Args:
        sqlite_path: 源 SQLite 文件路径（默认开发机 web3d.db）
        pg_url:       目标 PostgreSQL 连接串（默认 settings.DATABASE_URL）
        mode:         'upsert' | 'overwrite'
        tables:       限定迁移的表名列表（默认全部）
        progress_cb:  可选回调，每处理完一张表调用 progress_cb(table_result)

    Returns:
        { source, target, mode, total_rows, tables: [...] }
    """
    from app.config import settings  # 延迟导入避免循环

    src = sqlite_path or DEFAULT_SQLITE_PATH
    if not os.path.exists(src):
        raise FileNotFoundError(f"Source SQLite not found: {src}")

    target = pg_url or os.getenv("MIGRATION_PG_URL") or settings.DATABASE_URL
    if target.startswith("sqlite"):
        raise ValueError("Target must be PostgreSQL, not SQLite")

    # 确保使用异步驱动
    url = make_url(target)
    if url.drivername == "postgresql":
        url = url.set(drivername="postgresql+asyncpg")

    pg_engine: AsyncEngine = create_async_engine(url, future=True, pool_pre_ping=True)

    result: dict = {
        "source": src,
        "target": str(url),
        "mode": mode,
        "total_rows": 0,
        "tables": [],
    }

    try:
        # 1) 确保目标 PG 表结构与 ORM 一致（自动建表）
        async with pg_engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            # 防御：移除 models_3d.format 上可能存在的遗留 CHECK 约束。
            # 历史 init_database.sql 把 format 限制为旧枚举（不含 sog/streaming），
            # 而 ORM 模型本身无此约束，导致 dev(SQLite 不强制) 与 prod(PG 强制) 不一致，
            # 种子数据含 sog/streaming 时整表迁移失败。此处自愈，保证任意 PG 卷均可迁移。
            try:
                await conn.execute(
                    text("ALTER TABLE models_3d DROP CONSTRAINT IF EXISTS models_3d_format_check")
                )
            except Exception as e:  # noqa: BLE001 防御性：约束不存在/无权限都不应阻断迁移
                logger.warning("移除 models_3d.format CHECK 约束时忽略: %s", e)

        # 2) 读取源表清单
        async with aiosqlite.connect(src) as sconn:
            sconn.row_factory = aiosqlite.Row
            cur = await sconn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
            src_tables = {r[0] for r in await cur.fetchall()}

            # overwrite 模式：先清空目标（按依赖逆序，CASCADE 处理外键）
            if mode == "overwrite":
                ordered = list(Base.metadata.sorted_tables)
                for table in reversed(ordered):
                    tname = table.name
                    if tables and tname not in tables:
                        continue
                    if exclude_tables and tname in exclude_tables:
                        continue
                    if tname not in src_tables:
                        continue
                    try:
                        async with pg_engine.begin() as conn:
                            await conn.execute(
                                text(f'TRUNCATE TABLE "{tname}" RESTART IDENTITY CASCADE')
                            )
                    except Exception as e:  # 表不存在等，忽略
                        result["tables"].append(
                            {"table": tname, "status": "truncate_skip", "error": str(e), "rows": 0}
                        )

            # 3) 逐表迁移（父表先于子表）
            # 加载前禁用目标表全部触发器（含外键即时校验），避免 tenants/users
            # 等循环依赖或表顺序问题导致插入失败；加载完成后恢复。
            try:
                async with pg_engine.begin() as conn:
                    for _t in Base.metadata.tables.values():
                        await conn.execute(text(f'ALTER TABLE "{_t.name}" DISABLE TRIGGER ALL'))
            except Exception:
                pass  # 无权限等场景下退化为依赖插入顺序

            for table in Base.metadata.sorted_tables:
                tname = table.name
                if tables and tname not in tables:
                    continue
                if exclude_tables and tname in exclude_tables:
                    continue
                if tname not in src_tables:
                    tresult = {"table": tname, "status": "skipped_no_source", "rows": 0}
                    result["tables"].append(tresult)
                    if progress_cb:
                        await progress_cb(tresult)
                    continue

                # 读源数据
                try:
                    srows = await sconn.execute(f'SELECT * FROM "{tname}"')
                    rows = [dict(r) for r in await srows.fetchall()]
                except Exception as e:
                    tresult = {"table": tname, "status": "read_error", "error": str(e), "rows": 0}
                    result["tables"].append(tresult)
                    if progress_cb:
                        await progress_cb(tresult)
                    continue

                # 按 ORM 列类型转换
                converted = []
                for row in rows:
                    d = {}
                    for col in table.columns:
                        if col.name in row:
                            d[col.name] = _convert_value(col.type, row[col.name])
                    converted.append(d)

                # 写入目标（分批）
                copied = 0
                try:
                    batch = 500
                    pk_cols = list(table.primary_key.columns)
                    for i in range(0, len(converted), batch):
                        chunk = converted[i:i + batch]
                        stmt = pg_insert(table).values(chunk)
                        if mode == "upsert" and pk_cols:
                            upd = {
                                c.name: getattr(stmt.excluded, c.name)
                                for c in table.columns
                                if not c.primary_key
                            }
                            if upd:
                                stmt = stmt.on_conflict_do_update(
                                    index_elements=[c.name for c in pk_cols],
                                    set_=upd,
                                )
                            else:
                                stmt = stmt.on_conflict_do_nothing(
                                    index_elements=[c.name for c in pk_cols]
                                )
                        elif pk_cols:
                            stmt = stmt.on_conflict_do_nothing(
                                index_elements=[c.name for c in pk_cols]
                            )
                        async with pg_engine.begin() as conn:
                            await conn.execute(stmt)
                        copied += len(chunk)
                    tresult = {"table": tname, "status": "ok", "rows": copied}
                except Exception as e:
                    tresult = {"table": tname, "status": "write_error", "error": str(e), "rows": copied}

                result["tables"].append(tresult)
                if progress_cb:
                    await progress_cb(tresult)

        # 迁移完成后恢复外键触发器
        try:
            async with pg_engine.begin() as conn:
                for _t in Base.metadata.tables.values():
                    await conn.execute(text(f'ALTER TABLE "{_t.name}" ENABLE TRIGGER ALL'))
        except Exception:
            pass

        result["total_rows"] = sum(t.get("rows", 0) for t in result["tables"])
        return result
    finally:
        await pg_engine.dispose()


async def preview_migration(
    sqlite_path: Optional[str] = None,
    pg_url: Optional[str] = None,
) -> dict:
    """返回源/目标的表与行数概览，供前端迁移前确认。"""
    from app.config import settings

    src = sqlite_path or DEFAULT_SQLITE_PATH
    target = pg_url or os.getenv("MIGRATION_PG_URL") or settings.DATABASE_URL

    preview = {"source_exists": os.path.exists(src), "source": src, "target": target, "tables": []}

    if not os.path.exists(src):
        return preview

    async with aiosqlite.connect(src) as sconn:
        sconn.row_factory = aiosqlite.Row
        cur = await sconn.execute("SELECT name FROM sqlite_master WHERE type='table'")
        src_tables = {r[0] for r in await cur.fetchall()}
        for table in Base.metadata.sorted_tables:
            tname = table.name
            info = {"table": tname, "in_orm": True, "in_source": tname in src_tables, "source_rows": 0}
            if tname in src_tables:
                try:
                    c = await sconn.execute(f'SELECT COUNT(*) AS n FROM "{tname}"')
                    info["source_rows"] = (await c.fetchone())["n"]
                except Exception:
                    info["source_rows"] = -1
            preview["tables"].append(info)
    return preview
