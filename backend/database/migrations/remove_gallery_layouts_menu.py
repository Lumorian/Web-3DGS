"""
迁移：删除独立的 Gallery 画廊布局菜单项

背景：
- Gallery 布局现在通过「后台菜单管理 /admin/templates/nav-menus」的「布局属性」tab
  按菜单配置 config.gallery_layout，不再需要独立的 /admin/settings/gallery-layouts 页面。
- 本脚本从 nav_menus 表中删除对应的菜单项（component_key = GalleryLayoutPanel，route = /admin/settings/gallery-layouts）。
- GET/PUT /api/v1/settings/gallery-layouts 接口仍保留，GalleryPage 与 AdminMenuManagement
  继续用它拉取可选布局列表，仅前端设置面板被移除。
"""
import asyncio
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", ".."))

from app.core.database import async_session_maker
from sqlalchemy import text


async def migrate():
    async with async_session_maker() as session:
        result = await session.execute(
            text("""
                SELECT id, route, component_key FROM nav_menus
                WHERE scope = 'admin' AND (route = '/admin/settings/gallery-layouts' OR component_key = 'GalleryLayoutPanel')
            """)
        )
        rows = result.mappings().all()
        if not rows:
            print("✓ 不存在 /admin/settings/gallery-layouts 菜单项，无需清理")
            return

        for row in rows:
            print(f"  - 将删除菜单: id={row['id']} route={row['route']} component_key={row['component_key']}")

        await session.execute(
            text("""
                DELETE FROM nav_menus
                WHERE scope = 'admin' AND (route = '/admin/settings/gallery-layouts' OR component_key = 'GalleryLayoutPanel')
            """)
        )
        await session.commit()
        print(f"✅ 已删除 {len(rows)} 条独立的 Gallery 布局菜单项")


if __name__ == "__main__":
    asyncio.run(migrate())
