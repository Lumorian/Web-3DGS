"""
Web3D Backend - 系统状态接口
System health & info endpoints (no auth required)
"""
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import text
import socket
import platform

from app.database import get_db
from app.models.user import User
from app.dependencies import require_role

router = APIRouter()


@router.get("/ping", summary="服务器连通性测试", description="返回服务器信息和当前IP，用于小程序真机调试")
async def ping():
    """
    小程序真机调试必备 — 自动返回服务器IP
    """
    hostname = socket.gethostname()
    # 获取所有网卡IP
    ips = set()
    try:
        for info in socket.getaddrinfo(hostname, None):
            addr = info[4][0]
            if addr and not addr.startswith("127."):
                ips.add(addr)
    except Exception:
        pass

    return {
        "status": "ok",
        "server": hostname,
        "ip": list(ips) if ips else ["无法检测，请手动配置"],
        "platform": platform.system(),
        "python_version": platform.python_version()
    }


@router.get("/schema", summary="获取数据库表结构字典", description="返回所有表和字段信息，用于表字典页面")
async def get_schema(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_role("admin")),
):
    """获取数据库所有表和字段的完整结构信息（含中文描述与创建时间）"""
    # 确保 schema_dict 表存在并登记所有现有表（含 created_at / comment）
    await _ensure_schema_dict(db)

    # 获取所有表名
    table_result = await db.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    )
    tables_raw = table_result.fetchall()

    # 读取 schema_dict 中的中文描述与创建时间
    meta_result = await db.execute(
        text("SELECT table_name, table_comment, created_at FROM schema_dict")
    )
    meta_map = {
        r[0]: {"comment": r[1] or "", "created_at": r[2]}
        for r in meta_result.fetchall()
    }

    tables = []
    for (tname,) in tables_raw:
        # 获取每张表的字段信息
        col_result = await db.execute(text(f"PRAGMA table_info(\"{tname}\")"))
        columns_raw = col_result.fetchall()

        # 获取行数
        count_result = await db.execute(text(f"SELECT COUNT(*) FROM \"{tname}\""))
        row_count = count_result.scalar() or 0

        columns = []
        for col in columns_raw:
            cid, name, ctype, notnull, default_val, pk = col
            columns.append({
                "cid": cid,
                "name": name,
                "type": ctype,
                "nullable": not not notnull,  # 0=nullable, 1=not null
                "default": default_val,
                "is_pk": bool(pk),
            })

        # 获取建表SQL
        ddl_result = await db.execute(
            text(f"SELECT sql FROM sqlite_master WHERE type='table' AND name='{tname}'")
        )
        ddl_row = ddl_result.fetchone()
        ddl = ddl_row[0] if ddl_row else ""

        meta = meta_map.get(tname, {})
        tables.append({
            "name": tname,
            "row_count": row_count,
            "columns": columns,
            "ddl": ddl,
            "comment": meta.get("comment", "") or "",
            "created_at": meta.get("created_at") or "",
        })

    # 获取视图
    view_result = await db.execute(
        text("SELECT name, sql FROM sqlite_master WHERE type='view' ORDER BY name")
    )
    views_raw = view_result.fetchall()
    views = [{"name": v[0], "sql": v[1]} for v in views_raw if v[1]]

    return {
        "tables": tables,
        "views": views,
        "total_tables": len(tables),
        "total_views": len(views),
        "total_rows": sum(t["row_count"] for t in tables),
    }


async def _ensure_schema_dict(db: AsyncSession) -> None:
    """确保 schema_dict 表存在，并把所有现有表登记进去（含 created_at / comment）。

    表用于存储每张表的中文描述与创建时间，便于表字典页面展示
    '这张表是什么、什么时候建的'。SQLite 无表创建时间元数据，
    用数据库文件 mtime 作为已有表的登记时间；新建表时由写入逻辑记录精准时间。
    """
    # 1) 建表（兼容 SQLite / PostgreSQL）
    await db.execute(text("""
        CREATE TABLE IF NOT EXISTS schema_dict (
            table_name   VARCHAR(128) PRIMARY KEY,
            table_comment TEXT NOT NULL DEFAULT '',
            created_at   VARCHAR(32) NOT NULL DEFAULT ''
        )
    """))
    await db.commit()

    # 2) 读取数据库文件 mtime 作为已有表的默认登记时间
    from app.database import engine
    created_at_default = ""
    db_url = str(engine.url)
    if "sqlite" in db_url:
        import os
        # sqlite:///./web3d.db -> 解析路径
        path_part = db_url.split("sqlite", 1)[1]
        path_part = path_part.lstrip("+aiosqlite:").lstrip(":///").lstrip("://").strip()
        # 兼容相对路径：相对 backend/ 目录
        import pathlib
        p = pathlib.Path(path_part)
        if not p.is_absolute():
            p = pathlib.Path(__file__).resolve().parents[3] / path_part
        if p.exists():
            import time as _t
            created_at_default = _t.strftime(
                "%Y-%m-%d %H:%M:%S", _t.localtime(p.stat().st_mtime)
            )

    # 3) 把现有表登记进 schema_dict（已存在则跳过，保留用户填写的 comment/created_at）
    existing = await db.execute(text("SELECT table_name FROM schema_dict"))
    existing_names = {r[0] for r in existing.fetchall()}
    table_result = await db.execute(
        text("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    )
    to_insert = [
        (r[0], "", created_at_default)
        for r in table_result.fetchall()
        if r[0] not in existing_names and r[0] != "schema_dict"
    ]
    if to_insert:
        await db.execute(
            text(
                "INSERT INTO schema_dict (table_name, table_comment, created_at) "
                "VALUES (:name, :comment, :created_at)"
            ),
            [{"name": n, "comment": c, "created_at": ca} for n, c, ca in to_insert],
        )
        await db.commit()
