"""
OpenSplat 训练任务表（opensplat_tasks）建表迁移
Create opensplat_tasks table migration.

★ 单一真源设计（2026-08-20）：
  训练进度/状态的权威真源从「日志 + .runtime.json 快照」升级为「DB 表」。
  本迁移幂等：表已存在则跳过；后续如需加列，写新的 ALTER 迁移。

执行方式：python -m database.migrations.create_opensplat_tasks_table
"""
import asyncio
import logging
import sys
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))
from app.config import settings

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

DDL = """
CREATE TABLE IF NOT EXISTS opensplat_tasks (
    uid VARCHAR(64) PRIMARY KEY,
    status VARCHAR(20) NOT NULL DEFAULT 'processing',
    progress INTEGER DEFAULT 0,
    step_info VARCHAR(64),
    phase VARCHAR(64),
    total_iters INTEGER,
    checkpoint_step INTEGER,
    message TEXT,
    task_type VARCHAR(16) DEFAULT 'train',
    engine VARCHAR(32) DEFAULT 'opensplat',
    device VARCHAR(32) DEFAULT 'cpu',
    result_url VARCHAR(512),
    error_detail TEXT,
    ai_json TEXT,
    started_at DATETIME,
    finished_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
"""


async def run():
    engine = create_async_engine(settings.DATABASE_URL, echo=False)
    async with engine.begin() as conn:
        await conn.execute(text(DDL))
        if settings.DATABASE_URL.startswith('sqlite'):
            rows = await conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='table' AND name='opensplat_tasks'")
            )
        else:
            rows = await conn.execute(
                text("SELECT 1 FROM information_schema.tables WHERE table_name='opensplat_tasks'")
            )
        logger.info(f"opensplat_tasks 表迁移完成: {rows.fetchone() is not None}")
    await engine.dispose()


if __name__ == '__main__':
    asyncio.run(run())
