"""
Schema 同步（生产环境健壮性）
================================
本模块在每次启动时【无条件】执行，确保 PostgreSQL 线上 schema 与代码定义始终一致。
分四类情况，缺一不可：

1. ORM 表缺失        -> Base.metadata.create_all 补齐（含枚举类型）
2. ORM 表缺列        -> ALTER TABLE ADD COLUMN 补齐
3. 非 ORM 表缺失      -> 自动扫描 migrations/*.py 里的 CREATE TABLE，
                       启动时 CREATE TABLE IF NOT EXISTS（不再手工维护清单，避免遗漏）
4. 枚举 CHECK 约束    -> 自动与 ORM 的 SQLEnum 取值对齐，缺值则重建约束

设计原则：
- 全部用 CREATE TABLE IF NOT EXISTS / ADD COLUMN（幂等、可重复执行）
- 单步失败只告警跳过（不致命），避免一张表的问题卡死整个启动
- 非 ORM 表通过「扫描建表脚本」自动发现，新增表无需改这里

关于「开发库 / 生产库」的命名约定（务必遵守，避免混淆）：
- 开发环境：SQLite（backend/web3d.db），仅本地快速开发用，不参与生产
- 生产环境：PostgreSQL，所有持久化数据都在这里
- 二者不是「迁移替换」关系，而是「开发态 / 运行态」的并存。
  我们做的是把开发库里的「初始化种子数据」「同步(sync)」到生产库，
  而不是「迁移走、SQLite 就不用了」。生产库运行后产生的业务数据
  （用户上传、训练任务等）只存在于 PostgreSQL，不再回写 SQLite。
"""
from __future__ import annotations

import glob
import logging
import os
import re

from sqlalchemy import inspect, text
from sqlalchemy.dialects import postgresql
from sqlalchemy.schema import CreateColumn

from app.database import Base

logger = logging.getLogger("web3d.schema_sync")


def _discover_non_orm_ddl() -> dict[str, str]:
    """
    自动扫描 backend/database/migrations/*.py，提取 CREATE TABLE 语句。
    返回 {表名: 完整建表 DDL}，只保留「不在 ORM Base.metadata 中」的表。
    这样新增非 ORM 表只要写了建表脚本，启动就会自动建，无需手工登记。
    """
    orm_tables = set(Base.metadata.tables.keys())
    ddl_map: dict[str, str] = {}
    migrations_dir = os.path.join(os.path.dirname(__file__), "migrations")
    if not os.path.isdir(migrations_dir):
        return ddl_map

    for path in sorted(glob.glob(os.path.join(migrations_dir, "*.py"))):
        if os.path.basename(path).startswith("test_"):
            continue
        try:
            src = open(path, encoding="utf-8", errors="ignore").read()
        except OSError:
            continue
        # 匹配 CREATE TABLE [IF NOT EXISTS] "name" ( ... );
        for m in re.finditer(
            r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[\"'`]?([a-zA-Z_][a-zA-Z0-9_]*)[\"'`]?\s*\(.*?\);",
            src,
            re.IGNORECASE | re.DOTALL,
        ):
            name = m.group(1).lower()
            if name in orm_tables or name in ddl_map:
                continue
            ddl_map[name] = m.group(0)
    return ddl_map


def _enum_check_constraints() -> dict[str, dict[str, tuple[str, list[str]]]]:
    """
    从 ORM 模型的 SQLEnum 列自动推导 CHECK 约束应有的允许值。
    返回 {表名: {列名: (约束名, [允许值])}}。
    启动时会比对线上约束，缺值则重建——彻底避免「ORM 新增枚举值但 PG 约束过期
    导致整表同步失败」这类问题。
    """
    result: dict[str, dict[str, tuple[str, list[str]]]] = {}
    for table in Base.metadata.sorted_tables:
        for col in table.columns:
            enum_type = getattr(col.type, "native_enum", False) and getattr(
                col.type, "enums", None
            )
            if not enum_type:
                continue
            allowed = [str(v) for v in col.type.enums]  # type: ignore[attr-defined]
            ck_name = f"{table.name}_{col.name}_check"
            result.setdefault(table.name, {})[col.name] = (ck_name, allowed)
    return result


async def sync_schema(engine) -> None:
    """让线上库表结构完整且与 ORM 模型一致。"""
    # 1) 补齐 ORM 缺失的表（也会创建模型引用的枚举类型）
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    non_orm_ddl = _discover_non_orm_ddl()
    enum_constraints = _enum_check_constraints()

    # 2) 给已存在的 ORM 表追加缺失列
    async with engine.begin() as conn:

        def _sync_cols(sync_conn):
            inspector = inspect(sync_conn)
            pg_dialect = postgresql.dialect()
            for table in Base.metadata.sorted_tables:
                try:
                    cols = inspector.get_columns(table.name)
                except Exception:
                    continue
                existing = {c["name"] for c in cols}
                for col in table.columns:
                    if col.name in existing:
                        continue
                    try:
                        col_ddl = str(
                            CreateColumn(col).compile(dialect=pg_dialect)
                        ).strip()
                        sync_conn.execute(
                            text(
                                f'ALTER TABLE "{table.name}" ADD COLUMN {col_ddl}'
                            )
                        )
                        logger.info(f"[SchemaSync] +col {table.name}.{col.name}")
                    except Exception as e:
                        logger.warning(
                            f"[SchemaSync] skip +col {table.name}.{col.name}: {e}"
                        )

        await conn.run_sync(_sync_cols)

    # 3) 创建非 ORM 独立 DDL 表（自动发现，无需手工维护）
    async with engine.begin() as conn:
        for tname, ddl in non_orm_ddl.items():
            try:
                await conn.execute(text(ddl))
                logger.info(f"[SchemaSync] +table {tname} (non-ORM, auto-discovered)")
            except Exception as e:
                logger.warning(f"[SchemaSync] skip +table {tname}: {e}")

    # 4) 同步枚举列 CHECK 约束（ORM 新增枚举值后自动补齐）
    async with engine.begin() as conn:

        def _sync_checks(sync_conn):
            inspector = inspect(sync_conn)
            for tname, cols in enum_constraints.items():
                try:
                    inspector.get_columns(tname)  # 表是否存在
                except Exception:
                    continue
                for cname, (ck_name, allowed) in cols.items():
                    try:
                        row = sync_conn.execute(
                            text(
                                f"SELECT pg_get_constraintdef(oid) "
                                f"FROM pg_constraint "
                                f"WHERE conrelid='{tname}'::regclass "
                                f"AND conname='{ck_name}' AND contype='c'"
                            )
                        ).fetchone()
                        values_sql = ",".join(f"'{v}'" for v in allowed)
                        if not row:
                            sync_conn.execute(
                                text(
                                    f'ALTER TABLE "{tname}" ADD CONSTRAINT {ck_name} '
                                    f"CHECK ({cname}::text = ANY (ARRAY[{values_sql}]::text[]))"
                                )
                            )
                            logger.info(f"[SchemaSync] +check {tname}.{ck_name}")
                            continue
                        current_def = row[0] or ""
                        missing = [v for v in allowed if f"'{v}'" not in current_def]
                        if not missing:
                            continue
                        sync_conn.execute(
                            text(
                                f'ALTER TABLE "{tname}" DROP CONSTRAINT IF EXISTS {ck_name};'
                                f'ALTER TABLE "{tname}" ADD CONSTRAINT {ck_name} '
                                f"CHECK ({cname}::text = ANY (ARRAY[{values_sql}]::text[]))"
                            )
                        )
                        logger.info(
                            f"[SchemaSync] ~check {tname}.{ck_name} (+{missing})"
                        )
                    except Exception as e:
                        logger.warning(
                            f"[SchemaSync] skip check {tname}.{ck_name}: {e}"
                        )

        await conn.run_sync(_sync_checks)
