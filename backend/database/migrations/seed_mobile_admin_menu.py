"""
后台「手机端管理」菜单种子
Seed Mobile Admin Menu (scope='admin')

在后台侧边栏新增一组「手机端」菜单，用于维护手机端 App 相关数据：
  - /admin/mobile-group  (目录, 不跳转)
  - /admin/mobile        (手机端管理页, component_key=MobileManagement, icon=MobileOutlined)

幂等：已存在对应 route 则跳过（不影响现有 admin 菜单）。
"""
import asyncio
import json
import uuid
from pathlib import Path
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import text
import logging

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

DATABASE_URL = "sqlite+aiosqlite:///./web3d.db"
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)

# 后台「手机端」分组（scope='admin'）
# (route, zh, en, icon, component_key, menu_type, sort, parent_route)
MOBILE_ADMIN_MENUS = [
    ("/admin/mobile-group", "手机端", "Mobile", "MobileOutlined", None, 0, 6, None),
    ("/admin/mobile", "手机端管理", "Mobile Management", "MobileOutlined", "MobileManagement", 1, 0, "/admin/mobile-group"),
]

# 手机端 App 底部/顶部分类菜单（scope='mobile'），供 index.html 动态拉取渲染
# (route, zh, en, component_key, menu_type, sort, parent_route)
MOBILE_APP_CATEGORIES = [
    ("/mobile/cat/all", "全部", "All", "All", 1, 0, None),
    ("/mobile/cat/streaming", "流式加载", "Streaming", "Streaming", 1, 1, None),
    ("/mobile/cat/pointcloud", "3DGS点云", "3DGS Point Cloud", "PointCloud", 1, 2, None),
    ("/mobile/cat/mesh", "网格模型", "Mesh", "Mesh", 1, 3, None),
]


async def seed():
    async with async_session_maker() as session:
        try:
            id_map = {}
            # 1) 后台管理菜单（scope='admin'）
            for (route, zh, en, icon, component_key, menu_type, sort, parent_route) in MOBILE_ADMIN_MENUS:
                result = await session.execute(
                    text("SELECT COUNT(*) FROM nav_menus WHERE route = :route AND scope = 'admin'"),
                    {"route": route},
                )
                if result.scalar() > 0:
                    logger.info(f"  ✓ 已存在 {route} (admin)，跳过")
                    continue

                parent_id = id_map.get(parent_route) if parent_route else None
                label = json.dumps({"zh": zh, "en": en}, ensure_ascii=False)
                await session.execute(text("""
                    INSERT INTO nav_menus (
                        id, parent_id, label, icon, route, page_title,
                        scope, menu_type, component_key, perms, terminal,
                        is_hidden, always_show, keep_alive, show_badge,
                        route_params, sort_order, is_visible, auth_required, config
                    ) VALUES (
                        :id, :parent_id, :label, :icon, :route, :page_title,
                        'admin', :menu_type, :component_key, NULL, 'web',
                        0, 0, 0, 0,
                        '{}', :sort_order, 1, 0, '{}'
                    )
                """), {
                    "id": str(uuid.uuid4()),
                    "parent_id": parent_id,
                    "label": label,
                    "icon": icon,
                    "route": route,
                    "page_title": zh,
                    "menu_type": menu_type,
                    "component_key": component_key,
                    "sort_order": sort,
                })
                res = await session.execute(
                    text("SELECT id FROM nav_menus WHERE route = :route AND scope = 'admin'"),
                    {"route": route},
                )
                id_map[route] = res.scalar()
                logger.info(f"  + {route} (admin / {zh})")

            # 2) 手机端 App 分类菜单（scope='mobile'）
            for (route, zh, en, component_key, menu_type, sort, parent_route) in MOBILE_APP_CATEGORIES:
                result = await session.execute(
                    text("SELECT COUNT(*) FROM nav_menus WHERE route = :route AND scope = 'mobile'"),
                    {"route": route},
                )
                if result.scalar() > 0:
                    logger.info(f"  ✓ 已存在 {route} (mobile)，跳过")
                    continue

                label = json.dumps({"zh": zh, "en": en}, ensure_ascii=False)
                await session.execute(text("""
                    INSERT INTO nav_menus (
                        id, parent_id, label, icon, route, page_title,
                        scope, menu_type, component_key, perms, terminal,
                        is_hidden, always_show, keep_alive, show_badge,
                        route_params, sort_order, is_visible, auth_required, config
                    ) VALUES (
                        :id, NULL, :label, NULL, :route, :page_title,
                        'mobile', :menu_type, :component_key, NULL, 'app',
                        0, 0, 0, 0,
                        '{}', :sort_order, 1, 0, '{}'
                    )
                """), {
                    "id": str(uuid.uuid4()),
                    "label": label,
                    "route": route,
                    "page_title": zh,
                    "menu_type": menu_type,
                    "component_key": component_key,
                    "sort_order": sort,
                })
                logger.info(f"  + {route} (mobile / {zh})")

            await session.commit()
            logger.info(f"✅ 手机端管理菜单 + 手机端 App 分类菜单种子完成")
        except Exception as e:
            await session.rollback()
            logger.error(f"❌ 种子失败: {e}")
            raise


async def main():
    logger.info("=" * 60)
    logger.info("开始灌入后台「手机端管理」菜单...")
    logger.info("=" * 60)
    await seed()
    logger.info("=" * 60)
    logger.info("✅ 完成!")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
