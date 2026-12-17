"""
后台管理菜单种子数据
Seed Admin Menus (scope='admin')

把 AdminLayout.tsx 中硬编码的 menuItems 迁移为 nav_menus 表数据（scope='admin'），
使后台侧边栏支持动态管控。幂等：已存在 scope='admin' 菜单则跳过。

component_key 对应前端 componentRegistry 的 key（App.tsx 中定义）。
icon 存 @ant-design/icons 组件名字符串，前端用名字→组件映射渲染。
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
_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))
from app.config import settings

DATABASE_URL = settings.DATABASE_URL
engine = create_async_engine(DATABASE_URL, echo=False)
async_session_maker = async_sessionmaker(engine, expire_on_commit=False)

# 菜单树定义（对齐 AdminLayout.tsx menuItems）
# 每个节点: (route, zh, en, icon, component_key, perms, menu_type, show_badge, sort)
ADMIN_MENUS = [
    # 一级
    ("/admin", "仪表盘", "Dashboard", "DashboardOutlined", "Dashboard", None, 1, False, 0),
    ("/admin/models-group", "模型管理", "Model Management", "BoxPlotOutlined", None, None, 0, False, 1),
    ("/admin/templates-group", "模板管理", "Template Management", "AppstoreOutlined", None, None, 0, False, 2),
    ("/admin/experimental-group", "AI生成实验", "AI Generation", "ExperimentOutlined", None, None, 0, False, 3),
    ("/admin/opensplat-group", "OpenSplat 高斯生成", "OpenSplat", "ExperimentOutlined", None, None, 0, False, 4),
    ("/admin/settings-group", "系统设置", "System Settings", "SettingOutlined", None, None, 0, False, 5),
    # 模型管理 children
    ("/admin/models", "模型列表", "Models", "None", "ModelList", "model:view", 1, False, 0),
    ("/admin/models/review", "模型审核", "Model Review", "None", "ModelList", "model:review", 1, True, 1),
    # 模板管理 children
    ("/admin/templates/nav-menus", "导航菜单", "Nav Menus", "None", "AdminMenuManagement", "menu:manage", 1, False, 0),
    ("/admin/templates", "资产中心", "Asset Center", "None", "AssetCenter", None, 1, False, 1),
    ("/admin/templates/official", "官网模板", "Official Templates", "None", "OfficialTemplateManagement", None, 1, False, 2),
    # AI生成实验 children
    ("/admin/experimental/generation", "3D生成", "3D Generation", "None", "ExperimentalGeneration", None, 1, False, 0),
    ("/admin/professional/generation", "3D官方模型", "Official 3D Models", "None", "ProfessionalGenerationPage", None, 1, False, 1),
    ("/admin/experimental/threepipe-editor", "Threepipe 3D编辑器", "Threepipe Editor", "None", "ThreepipeEditorPage", None, 1, False, 2),
    ("/admin/experimental/supersplat", "SuperSplat编辑器", "SuperSplat Editor", "None", "SuperSplatPage", None, 1, False, 3),
    # OpenSplat children
    ("/admin/opensplat/generation", "本地高斯生成", "Local Gaussian", "None", "OpenSplatTabs", None, 1, False, 0),
    # 系统设置 children
    ("/admin/settings/api-keys", "API 密钥配置", "API Keys", "None", "SettingsPage", None, 1, False, 0),
    ("/admin/settings/supersplat", "SuperSplat 模型抓取", "Supersplat Fetch", "None", "SupersplatDownloadPage", None, 1, False, 1),
    ("/admin/settings/model-convert", "模型转换工具", "Model Convert", "SwapOutlined", "ModelConvertPage", None, 1, False, 2),
    ("/admin/settings/streaming-test", "流式加载测试", "Streaming Test", "DashboardOutlined", "StreamingTestPage", None, 1, False, 3),
    ("/admin/settings/schema-dict", "数据库字典", "Schema Dict", "DatabaseOutlined", "SchemaDictPage", None, 1, False, 4),
    # AI 管理（新增：AI 智能体驱动编辑器系统入口）
    ("/admin/ai-group", "AI管理", "AI Management", "RobotOutlined", None, None, 0, False, 6),
    ("/admin/ai/assistant", "AI智能助手", "AI Assistant", "RobotOutlined", "AiAssistantPage", None, 1, False, 0),
]

# 父级路由 → 子路由映射，用于设置 parent_id
PARENT_MAP = {
    "/admin/models": "/admin/models-group",
    "/admin/models/review": "/admin/models-group",
    "/admin/templates/nav-menus": "/admin/templates-group",
    "/admin/templates": "/admin/templates-group",
    "/admin/templates/official": "/admin/templates-group",
    "/admin/experimental/generation": "/admin/experimental-group",
    "/admin/professional/generation": "/admin/experimental-group",
    "/admin/experimental/threepipe-editor": "/admin/experimental-group",
    "/admin/experimental/supersplat": "/admin/experimental-group",
    "/admin/opensplat/generation": "/admin/opensplat-group",
    "/admin/settings/api-keys": "/admin/settings-group",
    "/admin/settings/supersplat": "/admin/settings-group",
    "/admin/settings/model-convert": "/admin/settings-group",
    "/admin/settings/streaming-test": "/admin/settings-group",
    "/admin/settings/schema-dict": "/admin/settings-group",
    "/admin/ai/assistant": "/admin/ai-group",
}


async def seed():
    async with async_session_maker() as session:
        try:
            # 幂等检查
            result = await session.execute(
                text("SELECT COUNT(*) FROM nav_menus WHERE scope = 'admin'"))
            if result.scalar() > 0:
                logger.info("✓ 已存在 admin 菜单，跳过种子（如需重置请先清空 scope='admin' 数据）")
                return

            # 生成 id 映射
            id_map = {route: str(uuid.uuid4()) for (route, *_rest) in ADMIN_MENUS}

            for (route, zh, en, icon, component_key, perms, menu_type, show_badge, sort) in ADMIN_MENUS:
                parent_route = PARENT_MAP.get(route)
                parent_id = id_map.get(parent_route) if parent_route else None
                label = json.dumps({"zh": zh, "en": en}, ensure_ascii=False)
                route_params = json.dumps({}, ensure_ascii=False)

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
                    "id": id_map[route],
                    "parent_id": parent_id,
                    "label": label,
                    "icon": icon if icon != "None" else None,
                    "route": route,
                    "page_title": zh,
                    "menu_type": menu_type,
                    "component_key": component_key,
                    "perms": perms,
                    "show_badge": 1 if show_badge else 0,
                    "route_params": route_params,
                    "sort_order": sort,
                })
                logger.info(f"  + {route} ({zh})")

            await session.commit()
            logger.info(f"✅ 已灌入 {len(ADMIN_MENUS)} 条 admin 菜单")
        except Exception as e:
            await session.rollback()
            logger.error(f"❌ 种子失败: {e}")
            raise


async def main():
    logger.info("=" * 60)
    logger.info("开始灌入后台管理菜单（scope='admin'）...")
    logger.info("=" * 60)
    await seed()
    logger.info("=" * 60)
    logger.info("✅ 完成!")
    logger.info("=" * 60)


if __name__ == "__main__":
    asyncio.run(main())
