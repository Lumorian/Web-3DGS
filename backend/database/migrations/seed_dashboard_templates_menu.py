"""
看板模板库菜单种子（DSH-EChart 产品线 · 后台入口）

在 nav_menus(scope='admin') 中新增「看板模板」菜单项，
挂在「模板管理」分组(/admin/templates-group)下，路由 /admin/dashboard-templates。
幂等：若 route 已存在则跳过。

使用标准库 sqlite3（无需 sqlalchemy 依赖）。
用法（在 backend/ 目录下）：
    venv\\Scripts\\python.exe database/migrations/seed_dashboard_templates_menu.py
"""
import json
import sqlite3
import uuid
import os
import sys

logging = __import__("logging")
logger = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')

ROUTE = "/admin/dashboard-templates"
PARENT_ROUTE = "/admin/templates-group"
COMPONENT_KEY = "DashboardTemplates"
LABEL = {"zh": "看板模板", "en": "Dashboard Templates"}


def seed():
    db_path = os.path.join(os.path.dirname(__file__), "..", "..", "web3d.db")
    db_path = os.path.abspath(db_path)
    if not os.path.exists(db_path):
        logger.error(f"❌ 找不到数据库文件: {db_path}")
        sys.exit(1)

    conn = sqlite3.connect(db_path)
    cur = conn.cursor()
    try:
        cur.execute("SELECT COUNT(*) FROM nav_menus WHERE route = ?", (ROUTE,))
        if cur.fetchone()[0] > 0:
            logger.info(f"✓ 菜单 {ROUTE} 已存在，跳过")
            return

        cur.execute("SELECT id FROM nav_menus WHERE route = ?", (PARENT_ROUTE,))
        row = cur.fetchone()
        parent_id = row[0] if row else None
        if not parent_id:
            logger.warning(f"⚠ 未找到父级 {PARENT_ROUTE}，将作为一级菜单（parent_id=null）")

        if parent_id:
            cur.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM nav_menus WHERE parent_id = ?",
                (parent_id,),
            )
        else:
            cur.execute(
                "SELECT COALESCE(MAX(sort_order), 0) + 1 FROM nav_menus WHERE parent_id IS NULL"
            )
        sort_order = cur.fetchone()[0] or 3

        cur.execute("""
            INSERT INTO nav_menus (
                id, parent_id, label, icon, route, page_title,
                scope, menu_type, component_key, perms, terminal,
                is_hidden, always_show, keep_alive, show_badge,
                route_params, sort_order, is_visible, auth_required, config
            ) VALUES (?,?,?,?,?,?, 'admin', 1, ?, NULL, 'web', 0,0,0,0, '{}', ?, 1, 0, '{}')
        """, (
            str(uuid.uuid4()),
            parent_id,
            json.dumps(LABEL, ensure_ascii=False),
            "AppstoreOutlined",
            ROUTE,
            LABEL["zh"],
            COMPONENT_KEY,
            sort_order,
        ))
        conn.commit()
        logger.info(f"✅ 已新增菜单 {ROUTE}（{LABEL['zh']}），排序 {sort_order}")
    except Exception as e:
        conn.rollback()
        logger.error(f"❌ 种子失败: {e}")
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    logger.info("开始灌入「看板模板」菜单...")
    seed()
    logger.info("✅ 完成!")
