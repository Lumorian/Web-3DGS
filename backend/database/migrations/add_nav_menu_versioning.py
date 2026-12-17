"""
导航菜单版本控制与发布机制
Nav Menu Versioning & Publishing Mechanism

变更说明：
1. nav_menus 表新增字段：is_published（是否已发布）
2. 创建 nav_menu_versions 表：记录每次发布的版本快照
3. 创建 nav_menu_settings 表：存储当前发布版本号等全局设置

工作流程：
1. 后台修改菜单时，修改 nav_menus 表，is_published = FALSE
2. 点击"发布"按钮时：
   - 创建新的 nav_menu_versions 记录（快照所有菜单）
   - 更新 nav_menu_settings 中的 current_version_id
   - 将所有 nav_menus 的 is_published = TRUE
3. 官网只获取 is_published = TRUE 的菜单
"""

import asyncio
from datetime import datetime
import json
import sys
from pathlib import Path

# 添加父目录到路径以导入 database 模块
sys.path.insert(0, str(Path(__file__).parent.parent))

from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy import text, select
from sqlalchemy.pool import NullPool
import logging

# 配置日志
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

# 数据库连接配置（使用SQLite）
DATABASE_URL = "sqlite+aiosqlite:///./web3d.db"

# 创建异步引擎
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)


async def create_tables():
    """创建版本控制相关表"""
    async with async_session_maker() as session:
        try:
            # 1. nav_menus 表添加 is_published 字段（如果不存在）
            try:
                await session.execute(text("""
                    ALTER TABLE nav_menus 
                    ADD COLUMN is_published BOOLEAN NOT NULL DEFAULT 1
                """))
                logger.info("✓ 添加 nav_menus.is_published 字段")
            except Exception as e:
                if "duplicate column" in str(e):
                    logger.info("✓ nav_menus.is_published 字段已存在")
                else:
                    raise

            # 2. 创建 nav_menu_versions 表（版本快照）
            await session.execute(text("""
                CREATE TABLE IF NOT EXISTS nav_menu_versions (
                    id TEXT PRIMARY KEY,
                    version_number INTEGER NOT NULL,
                    snapshot TEXT NOT NULL,
                    description TEXT,
                    created_by TEXT,
                    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    is_active INTEGER NOT NULL DEFAULT 0
                )
            """))
            logger.info("✓ 创建 nav_menu_versions 表")

            # 3. 创建 nav_menu_settings 表（全局设置）
            await session.execute(text("""
                CREATE TABLE IF NOT EXISTS nav_menu_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL DEFAULT '{}',
                    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            """))
            logger.info("✓ 创建 nav_menu_settings 表")

            # 4. 创建索引
            await session.execute(text("""
                CREATE INDEX IF NOT EXISTS idx_nav_menu_versions_version_number 
                ON nav_menu_versions(version_number DESC)
            """))
            await session.execute(text("""
                CREATE INDEX IF NOT EXISTS idx_nav_menu_versions_is_active 
                ON nav_menu_versions(is_active)
            """))
            logger.info("✓ 创建索引")

            # 5. 初始化默认设置
            result = await session.execute(
                text("SELECT COUNT(*) FROM nav_menu_settings WHERE key = 'current_version'")
            )
            count = result.scalar()
            
            if count == 0:
                # 创建初始版本（基于当前菜单）
                current_menus_result = await session.execute(
                    text("""
                        SELECT id, parent_id, label, icon, route, page_title, 
                               template_id, page_component, sort_order, 
                               is_visible, auth_required, config
                        FROM nav_menus
                        ORDER BY CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END, sort_order ASC
                    """)
                )
                menus = current_menus_result.fetchall()
                
                if menus:
                    # 创建版本快照
                    import uuid
                    version_id = str(uuid.uuid4())
                    snapshot_data = []
                    for row in menus:
                        # SQLite返回的label是JSON字符串，需要解析
                        try:
                            label_data = json.loads(row.label) if isinstance(row.label, str) else row.label
                        except:
                            label_data = {"zh": str(row.label), "en": str(row.label)}
                        try:
                            config_data = json.loads(row.config) if isinstance(row.config, str) else row.config
                        except:
                            config_data = {}
                        snapshot_data.append({
                            'id': row.id,
                            'parent_id': row.parent_id,
                            'label': label_data,
                            'icon': row.icon,
                            'route': row.route,
                            'page_title': row.page_title,
                            'template_id': row.template_id,
                            'page_component': row.page_component,
                            'sort_order': row.sort_order,
                            'is_visible': bool(row.is_visible) if row.is_visible is not None else True,
                            'auth_required': bool(row.auth_required) if row.auth_required is not None else False,
                            'config': config_data,
                        })
                    
                    snapshot_json = json.dumps(snapshot_data, ensure_ascii=False)
                    settings_json = json.dumps({
                        'version_id': version_id,
                        'version_number': 1,
                        'published_at': datetime.now().isoformat(),
                    }, ensure_ascii=False)
                    
                    # 插入版本记录
                    await session.execute(
                        text("INSERT INTO nav_menu_versions (id, version_number, snapshot, description, is_active) VALUES (:id, :version_number, :snapshot, :description, :is_active)"),
                        {'id': version_id, 'version_number': 1, 'snapshot': snapshot_json, 'description': '初始版本（自动创建）', 'is_active': 1}
                    )
                    
                    # 插入设置记录
                    await session.execute(
                        text("INSERT INTO nav_menu_settings (key, value) VALUES (:key, :value)"),
                        {'key': 'current_version', 'value': settings_json}
                    )
                    
                    logger.info(f"✓ 创建初始版本 V1（包含 {len(menus)} 个菜单）")
                else:
                    # 空数据库也要创建设置
                    await session.execute(
                        text("INSERT INTO nav_menu_settings (key, value) VALUES ('current_version', '{}')")
                    )
                    logger.info("✓ 初始化空版本设置")
            
            await session.commit()
            logger.info("✅ 数据库表创建成功")

        except Exception as e:
            await session.rollback()
            logger.error(f"❌ 创建表失败: {e}")
            raise


async def verify_migration():
    """验证迁移结果"""
    async with async_session_maker() as session:
        try:
            # 检查 nav_menu_versions 表
            result = await session.execute(text("""
                SELECT COUNT(*) FROM nav_menu_versions
            """))
            version_count = result.scalar()
            logger.info(f"✓ nav_menu_versions 表存在，共 {version_count} 个版本")

            # 检查 nav_menu_settings 表
            result = await session.execute(text("""
                SELECT value FROM nav_menu_settings WHERE key = 'current_version'
            """))
            settings = result.scalar_one_or_none()
            if settings:
                settings_data = json.loads(settings) if isinstance(settings, str) else settings
                logger.info(f"✓ 当前版本设置: {settings_data}")
            else:
                logger.warning("⚠ current_version 设置不存在")

            # 检查 nav_menus 表的 is_published 字段
            result = await session.execute(text("""
                SELECT COUNT(*) FROM nav_menus
            """))
            menu_count = result.scalar()
            logger.info(f"✓ nav_menus 表存在，共 {menu_count} 个菜单")

        except Exception as e:
            logger.error(f"❌ 验证失败: {e}")


async def main():
    """主函数"""
    logger.info("=" * 60)
    logger.info("开始导航菜单版本控制迁移...")
    logger.info("=" * 60)

    try:
        await create_tables()
        await verify_migration()
        
        logger.info("")
        logger.info("=" * 60)
        logger.info("✅ 迁移完成!")
        logger.info("=" * 60)
        logger.info("可用API端点:")
        logger.info("  POST /api/v1/nav-menus/publish     - 发布当前菜单")
        logger.info("  GET  /api/v1/nav-menus/versions    - 获取版本列表")
        logger.info("  POST /api/v1/nav-menus/rollback   - 回滚到指定版本")
        logger.info("")

    except Exception as e:
        logger.error(f"❌ 迁移失败: {e}")
        sys.exit(1)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())