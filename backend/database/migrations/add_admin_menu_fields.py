"""
导航菜单后台动态管控字段迁移
Nav Menu Admin Dynamic Control — Field Migration

变更说明（对齐 FastAPIAdmin 菜单管理）：
nav_menus 表新增后台动态管控字段：
  - scope            TEXT    'website' | 'admin'   菜单作用域
  - menu_type        INT     0=目录 1=菜单 2=按钮
  - component_key     TEXT    前端组件注册表 key
  - perms            TEXT    权限标识（如 model:review）
  - redirect         TEXT    重定向地址
  - terminal         TEXT    'web' | 'app'
  - is_hidden        BOOL    侧边栏隐藏
  - always_show      BOOL    始终显示
  - keep_alive       BOOL    缓存页面
  - show_badge       BOOL    红点角标
  - route_params     TEXT(JSON) 路由参数

所有字段均为可空/有默认值，向后兼容现有官网菜单（scope 默认 'website'）。
"""
import asyncio
import sys
from pathlib import Path
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import text
import logging

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

DATABASE_URL = "sqlite+aiosqlite:///./web3d.db"
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)

# 新增字段定义：(列名, 类型+默认值, 注释)
NEW_COLUMNS = [
    ("scope", "TEXT NOT NULL DEFAULT 'website'"),
    ("menu_type", "INTEGER NOT NULL DEFAULT 1"),
    ("component_key", "TEXT"),
    ("perms", "TEXT"),
    ("redirect", "TEXT"),
    ("terminal", "TEXT NOT NULL DEFAULT 'web'"),
    ("is_hidden", "BOOLEAN NOT NULL DEFAULT 0"),
    ("always_show", "BOOLEAN NOT NULL DEFAULT 0"),
    ("keep_alive", "BOOLEAN NOT NULL DEFAULT 0"),
    ("show_badge", "BOOLEAN NOT NULL DEFAULT 0"),
    ("route_params", "TEXT"),
]


async def migrate():
    async with async_session_maker() as session:
        try:
            # 检查现有列
            result = await session.execute(text("PRAGMA table_info(nav_menus)"))
            existing_cols = {row[1] for row in result.fetchall()}

            for col_name, col_def in NEW_COLUMNS:
                if col_name in existing_cols:
                    logger.info(f"  ✓ {col_name} 已存在，跳过")
                    continue
                try:
                    await session.execute(text(f"ALTER TABLE nav_menus ADD COLUMN {col_name} {col_def}"))
                    logger.info(f"  + 新增 {col_name}")
                except Exception as e:
                    if "duplicate column" in str(e).lower():
                        logger.info(f"  ✓ {col_name} 已存在，跳过")
                    else:
                        raise

            # 索引
            await session.execute(text(
                "CREATE INDEX IF NOT EXISTS idx_nav_menus_scope ON nav_menus(scope)"))
            await session.execute(text(
                "CREATE INDEX IF NOT EXISTS idx_nav_menus_component_key ON nav_menus(component_key)"))
            logger.info("  ✓ 创建索引 idx_nav_menus_scope / component_key")

            await session.commit()
            logger.info("✅ nav_menus 后台管控字段迁移完成")
        except Exception as e:
            await session.rollback()
            logger.error(f"❌ 迁移失败: {e}")
            raise


async def main():
    logger.info("=" * 60)
    logger.info("开始 nav_menus 后台动态管控字段迁移...")
    logger.info("=" * 60)
    await migrate()
    logger.info("=" * 60)
    logger.info("✅ 完成! 下一步: 运行 seed_admin_menus.py 灌入后台菜单")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
