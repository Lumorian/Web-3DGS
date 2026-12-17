"""
迁移脚本: 为 supersplat_tasks 表添加 imported 和 imported_model_id 字段
兼容 SQLite 和 PostgreSQL

执行方式（backend 目录下执行）：
    python database/migrations/add_supersplat_imported_flag.py
"""
import sys
from pathlib import Path

# 添加 backend 目录到 Python 路径
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.database import engine
import asyncio
from sqlalchemy import text
from app.config import settings


async def migrate():
    async with engine.connect() as conn:
        # 检测数据库类型
        is_sqlite = settings.DATABASE_URL.startswith("sqlite")

        # 检查现有列
        if is_sqlite:
            # SQLite 使用 PRAGMA
            result = await conn.execute(text("PRAGMA table_info('supersplat_tasks')"))
            rows = result.fetchall()
            existing_cols = {row[1] for row in rows}
        else:
            # PostgreSQL
            result = await conn.execute(text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_name='supersplat_tasks'"
            ))
            existing_cols = {row[0] for row in result.fetchall()}

        # 添加 imported 列
        if 'imported' not in existing_cols:
            await conn.execute(text(
                "ALTER TABLE supersplat_tasks ADD COLUMN imported INTEGER DEFAULT 0"
            ))
            print("[OK] 已添加 imported 列")
        else:
            print("[OK] imported 列已存在，跳过")

        # 添加 imported_model_id 列
        if 'imported_model_id' not in existing_cols:
            await conn.execute(text(
                "ALTER TABLE supersplat_tasks ADD COLUMN imported_model_id VARCHAR(36)"
            ))
            print("[OK] 已添加 imported_model_id 列")
        else:
            print("[OK] imported_model_id 列已存在，跳过")

        await conn.commit()
    print("迁移完成")


if __name__ == "__main__":
    asyncio.run(migrate())
