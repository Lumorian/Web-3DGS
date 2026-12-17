"""
添加 stream_url 字段到 models_3d 表
Add stream_url column to models_3d table

在 DEBUG 模式下使用 SQLite，直接 ALTER TABLE 即可
"""
import os
import sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..'))

from pathlib import Path
import sqlite3

backend_dir = Path(__file__).resolve().parent.parent.parent

# 查找数据库文件
db_candidates = [
    backend_dir / "web3d.db",
    backend_dir / "database" / "web3d.db",
]

for db_path in db_candidates:
    if not db_path.exists():
        continue
    print(f"Checking: {db_path}")
    conn = sqlite3.connect(str(db_path))
    c = conn.cursor()
    # 检查列是否存在
    c.execute("PRAGMA table_info(models_3d)")
    columns = [row[1] for row in c.fetchall()]
    if 'stream_url' not in columns:
        print("  Adding stream_url column...")
        c.execute("ALTER TABLE models_3d ADD COLUMN stream_url TEXT")
        conn.commit()
        print("  Done.")
    else:
        print("  stream_url column already exists.")
    conn.close()

print("Migration complete.")
