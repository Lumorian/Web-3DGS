"""
模型数据来源字段迁移
Model3D.data_source Field Migration

变更说明（对齐需求⑤：手机端数据库与官网数据 ID 区分）：
models_3d 表新增 data_source 列：
  - data_source    TEXT    'official' | 'mobile'    数据来源（官网/手机端）

默认值 'official'，向后兼容现有官网模型。手机端 App 同步上传时写入 'mobile'，
后台可据此区分两端数据并分别维护。
"""
import asyncio
from pathlib import Path
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import text
import logging

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

DATABASE_URL = "sqlite+aiosqlite:///./web3d.db"
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)

NEW_COLUMNS = [
    ("data_source", "TEXT NOT NULL DEFAULT 'official'"),
]


async def migrate():
    async with async_session_maker() as session:
        try:
            result = await session.execute(text("PRAGMA table_info(models_3d)"))
            existing_cols = {row[1] for row in result.fetchall()}

            for col_name, col_def in NEW_COLUMNS:
                if col_name in existing_cols:
                    logger.info(f"  ✓ {col_name} 已存在，跳过")
                    continue
                try:
                    await session.execute(text(f"ALTER TABLE models_3d ADD COLUMN {col_name} {col_def}"))
                    logger.info(f"  + 新增 {col_name}")
                except Exception as e:
                    if "duplicate column" in str(e).lower():
                        logger.info(f"  ✓ {col_name} 已存在，跳过")
                    else:
                        raise

            await session.execute(text(
                "CREATE INDEX IF NOT EXISTS idx_models_3d_data_source ON models_3d(data_source)"))
            logger.info("  ✓ 创建索引 idx_models_3d_data_source")

            await session.commit()
            logger.info("✅ models_3d.data_source 迁移完成")
        except Exception as e:
            await session.rollback()
            logger.error(f"❌ 迁移失败: {e}")
            raise


async def main():
    logger.info("=" * 60)
    logger.info("开始 models_3d 数据来源字段迁移...")
    logger.info("=" * 60)
    await migrate()
    logger.info("=" * 60)
    logger.info("✅ 完成! 手机端/官网数据现已可通过 data_source 区分")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
