"""
迁移：添加 models_3d.homepage_added 字段
1. 添加 homepage_added BOOLEAN DEFAULT 0 列。
2. 将当前 show_on_homepage=1 的模型同步为 homepage_added=1（保证已加入首页配置的模型在后台官网套件管理中可见）。
"""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[2] / "web3d.db"


def migrate():
    conn = sqlite3.connect(str(DB_PATH))
    cur = conn.cursor()

    # 检查列是否已存在
    cur.execute("PRAGMA table_info(models_3d)")
    columns = {row[1] for row in cur.fetchall()}

    if "homepage_added" not in columns:
        cur.execute("""
            ALTER TABLE models_3d
            ADD COLUMN homepage_added BOOLEAN DEFAULT 0
        """)
        print("[add_homepage_added_field] 已添加 homepage_added 列")
    else:
        print("[add_homepage_added_field] homepage_added 列已存在，跳过添加")

    # 初始化：已设置 show_on_homepage 的模型视为已加入首页配置
    cur.execute("""
        UPDATE models_3d
        SET homepage_added = 1
        WHERE show_on_homepage = 1
    """)
    updated = cur.rowcount

    conn.commit()
    conn.close()
    print(f"[add_homepage_added_field] 完成：已同步 {updated} 条 show_on_homepage=1 的记录")


if __name__ == "__main__":
    migrate()
