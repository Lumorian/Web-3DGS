"""
数据库迁移：为 model_annotations 新增同步字段（sync_uuid / sync_version）
Add sync fields to model_annotations for offline-first mobile sync.

★ 零破坏设计（2026-08-24）：
  - 新增列 ADD COLUMN IF NOT EXISTS，不影响现有 annotation_id/version/data 等列。
  - 存量行回填 sync_uuid（uuid4），保证同步键全局唯一；sync_version 默认 0（待首次同步时由服务端赋值）。
  - 表不存在则跳过。

执行方式：python -m database.migrations.add_sync_fields
"""
import asyncio
import logging
import sys
import uuid
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))
from app.config import settings

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)


async def add_sync_fields():
    engine = create_async_engine(settings.DATABASE_URL, echo=False)
    async with engine.begin() as conn:
        # 确认表存在（SQLite / PG 双分支）
        if settings.DATABASE_URL.startswith('sqlite'):
            res = await conn.execute(text(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='model_annotations'"))
        else:
            res = await conn.execute(text(
                "SELECT 1 FROM information_schema.tables WHERE table_name='model_annotations'"))
        if not res.fetchone():
            logger.warning("model_annotations 表不存在，跳过迁移")
            await engine.dispose()
            return False

        # 列存在校验（兼容 SQLite / PG）
        def get_columns(sync_conn):
            from sqlalchemy import inspect
            return [c["name"] for c in inspect(sync_conn).get_columns("model_annotations")]
        existing = await conn.run_sync(get_columns)
        logger.info(f"model_annotations 现有字段: {existing}")

        # 1. 新增 sync_uuid（UNIQUE）。注意 SQLite 不支持在 ADD COLUMN 上加 UNIQUE 约束，
        #    先加普通列，再用索引保证唯一性（SQLite 下 UNIQUE 索引等效）。
        if 'sync_uuid' not in existing:
            try:
                await conn.execute(text(
                    "ALTER TABLE model_annotations ADD COLUMN sync_uuid VARCHAR(36)"))
                logger.info("  ✅ 新增字段: sync_uuid")
            except Exception as e:
                logger.warning(f"  ⚠️ 新增 sync_uuid 失败: {e}")
        # SQLite 用唯一索引；PG 用 ADD CONSTRAINT（若已是 UNIQUE 会跳过）
        try:
            if settings.DATABASE_URL.startswith('sqlite'):
                await conn.execute(text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_annotation_sync_uuid "
                    "ON model_annotations (sync_uuid)"))
            else:
                await conn.execute(text(
                    "ALTER TABLE model_annotations ADD CONSTRAINT uq_annotation_sync_uuid "
                    "UNIQUE (sync_uuid)"))
            logger.info("  ✅ sync_uuid 唯一约束就绪")
        except Exception as e:
            logger.warning(f"  ⚠️ sync_uuid 唯一约束失败（可能已存在）: {e}")

        if 'sync_version' not in existing:
            try:
                await conn.execute(text(
                    "ALTER TABLE model_annotations ADD COLUMN sync_version INTEGER NOT NULL DEFAULT 0"))
                logger.info("  ✅ 新增字段: sync_version")
            except Exception as e:
                logger.warning(f"  ⚠️ 新增 sync_version 失败: {e}")

        # 2. 存量回填 sync_uuid（对缺失或空值的行）
        res = await conn.execute(text(
            "SELECT id FROM model_annotations WHERE sync_uuid IS NULL OR sync_uuid = ''"))
        rows = res.fetchall()
        backfilled = 0
        for (row_id,) in rows:
            await conn.execute(text(
                "UPDATE model_annotations SET sync_uuid = :u WHERE id = :i"),
                {"u": str(uuid.uuid4()), "i": row_id})
            backfilled += 1
        logger.info(f"sync_uuid 存量回填完成: {backfilled} 条")

        # 3. 校验：不应存在重复 sync_uuid
        dup = await conn.execute(text(
            "SELECT sync_uuid, COUNT(*) c FROM model_annotations GROUP BY sync_uuid HAVING c > 1"))
        dups = dup.fetchall()
        if dups:
            logger.warning(f"  ⚠️ 发现重复 sync_uuid: {dups}")
        else:
            logger.info("  ✅ sync_uuid 无重复")

    await engine.dispose()
    return True


if __name__ == '__main__':
    ok = asyncio.run(add_sync_fields())
    sys.exit(0 if ok else 1)
