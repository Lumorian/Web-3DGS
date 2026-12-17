"""
迁移：修复流式/转换模型闭环
1. models_3d.format 字段长度从 VARCHAR(5) 扩到 VARCHAR(12)，兼容 'streaming'。
2. 按 stream_url/model_url 去重，仅保留每条物理资源的最老记录。
3. 来自转换目录（/converted/、/streamings/）的流式模型状态改为 pending，避免官网直接显示未审资源。
"""

import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[2] / "web3d.db"


def migrate():
    conn = sqlite3.connect(str(DB_PATH))
    cur = conn.cursor()

    # 1. 扩字段长度（SQLite 不严格约束，但 schema 应正确）
    cur.execute("""
        CREATE TABLE IF NOT EXISTS models_3d_new (
            id VARCHAR(36) PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            description TEXT,
            category VARCHAR(12) NOT NULL,
            status VARCHAR(8) NOT NULL,
            thumbnail_url VARCHAR,
            model_url VARCHAR NOT NULL,
            format VARCHAR(12) NOT NULL,
            file_size BIGINT NOT NULL,
            polygon_count INTEGER,
            texture_count INTEGER,
            metadata_json JSON,
            tags JSON,
            created_by VARCHAR(36) NOT NULL,
            reviewed_by VARCHAR(36),
            reviewed_at DATETIME,
            rejection_reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            display_name VARCHAR(255),
            icon VARCHAR(50),
            color_hex VARCHAR(7),
            show_on_homepage BOOLEAN DEFAULT 0,
            sort_order INTEGER DEFAULT 0,
            model_url_fallback TEXT,
            show_in_gallery BOOLEAN DEFAULT 0,
            tenant_id VARCHAR(36),
            likes_count INTEGER DEFAULT 0,
            views_count INTEGER DEFAULT 0,
            stream_url TEXT,
            camera_params TEXT,
            data_source TEXT DEFAULT 'official'
        )
    """)
    cur.execute("""
        INSERT INTO models_3d_new
        SELECT * FROM models_3d
    """)
    cur.execute("DROP TABLE models_3d")
    cur.execute("ALTER TABLE models_3d_new RENAME TO models_3d")

    # 2. 去重：同一 stream_url/model_url 保留最老记录
    cur.execute("""
        SELECT stream_url, model_url, MIN(created_at) as keep_at
        FROM models_3d
        WHERE stream_url IS NOT NULL AND stream_url != ''
        GROUP BY stream_url
        HAVING COUNT(*) > 1
    """)
    duplicates = cur.fetchall()
    removed = 0
    for stream_url, model_url, keep_at in duplicates:
        cur.execute("""
            DELETE FROM models_3d
            WHERE stream_url = ? AND created_at > ?
        """, (stream_url, keep_at))
        removed += cur.rowcount

    # 3. 转换目录来源的流式资源状态改为 pending（需人工审核）
    cur.execute("""
        UPDATE models_3d
        SET status = 'pending', updated_at = CURRENT_TIMESTAMP
        WHERE status = 'approved'
          AND format IN ('streaming', 'sog')
          AND (
              stream_url LIKE '%/converted/%'
              OR stream_url LIKE '%/streamings/%'
              OR model_url LIKE '%/converted/%'
              OR model_url LIKE '%/streamings/%'
          )
    """)
    pending_updated = cur.rowcount

    conn.commit()
    conn.close()
    print(f"[fix_streaming_format_and_duplicates] 完成：")
    print(f"  - format 字段已扩至 VARCHAR(12)")
    print(f"  - 删除重复流式记录 {removed} 条")
    print(f"  - 转 pending 审核记录 {pending_updated} 条")


if __name__ == "__main__":
    migrate()
