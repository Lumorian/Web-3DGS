"""
后台「AI管理 → AI智能助手」菜单种子数据（scope='admin'）

在现有 admin 菜单树（seed_admin_menus.py 已灌入）基础上，补充 AI 管理分组及其子菜单。
幂等：按 route + scope 去重，重复运行安全（已存在则跳过）。

component_key 对应前端 core/menu/registry.ts 的 componentKeyToRoute 键。
icon 存 @ant-design/icons 组件名字符串，前端用 iconMap 名字→组件渲染。
"""
import asyncio
import json
import sys
import uuid
from pathlib import Path
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy import text
import logging

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

# 读取统一配置（数据层可移植性 §17.2-5：不硬编码 DB 路径，SQLite 开发 / PostgreSQL 生产一键切换）
BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))
from app.config import settings

DATABASE_URL = settings.DATABASE_URL
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)

# 节点: (route, zh, en, icon, component_key, perms, menu_type, show_badge, sort)
# menu_type: 0=目录(分组) 1=菜单(叶子)
AI_MENUS = [
    ("/admin/ai-group", "AI管理", "AI Management", "RobotOutlined", None, None, 0, False, 6),
    ("/admin/ai/assistant", "AI智能助手", "AI Assistant", "RobotOutlined", "AiAssistantPage", None, 1, False, 0),
    ("/admin/ai/models", "模型管理", "Model Config", "DatabaseOutlined", "ModelConfigPage", None, 1, False, 1),
    ("/admin/ai/logs", "执行日志", "Exec Logs", "BarsOutlined", "ExecLogPage", None, 1, False, 2),
]

PARENT_MAP = {
    "/admin/ai/assistant": "/admin/ai-group",
    "/admin/ai/models": "/admin/ai-group",
    "/admin/ai/logs": "/admin/ai-group",
}


async def seed():
    async with async_session_maker() as session:
        id_map: dict[str, str] = {}
        for (route, zh, en, icon, component_key, perms, menu_type, show_badge, sort) in AI_MENUS:
            # 幂等：已存在同 route 的 admin 菜单则跳过
            existing = await session.execute(
                text("SELECT id FROM nav_menus WHERE route = :route AND scope = 'admin'"),
                {"route": route},
            )
            row = existing.first()
            if row:
                id_map[route] = row[0]
                logger.info(f"  ~ 已存在，跳过: {route} ({zh})")
                continue

            node_id = str(uuid.uuid4())
            id_map[route] = node_id
            parent_route = PARENT_MAP.get(route)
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
                    'admin', :menu_type, :component_key, :perms, 'web',
                    0, 0, 0, :show_badge,
                    :route_params, :sort_order, 1, 0, '{}'
                )
            """), {
                "id": node_id,
                "parent_id": parent_id,
                "label": label,
                "icon": icon if icon != "None" else None,
                "route": route,
                "page_title": zh,
                "menu_type": menu_type,
                "component_key": component_key,
                "perms": perms,
                "show_badge": 1 if show_badge else 0,
                "route_params": json.dumps({}, ensure_ascii=False),
                "sort_order": sort,
            })
            logger.info(f"  + {route} ({zh})")

        await session.commit()
        logger.info("✅ AI 管理菜单种子完成")


async def main():
    logger.info("=" * 60)
    logger.info("开始灌入「AI管理 → AI智能助手」菜单（scope='admin'）...")
    logger.info("=" * 60)
    await seed()
    logger.info("=" * 60)
    logger.info("✅ 完成!")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
