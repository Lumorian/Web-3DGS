"""
Database migration: Add model like/view functionality
- models_3d table: add likes_count, views_count columns
- Create model_likes table (track unique likes)
"""
import sqlite3
import os
import sys

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), 'web3d.db')


def migrate():
    print("Database:", DB_PATH)

    if not os.path.exists(DB_PATH):
        print("Database file not found:", DB_PATH)
        return False

    conn = sqlite3.connect(DB_PATH)
    cursor = conn.cursor()

    try:
        # Check models_3d table
        cursor.execute("PRAGMA table_info(models_3d)")
        columns = {row[1] for row in cursor.fetchall()}
        print("models_3d columns:", columns)

        if 'likes_count' not in columns:
            cursor.execute("ALTER TABLE models_3d ADD COLUMN likes_count INTEGER NOT NULL DEFAULT 0")
            print("Added likes_count column")
        else:
            print("likes_count column already exists")

        if 'views_count' not in columns:
            cursor.execute("ALTER TABLE models_3d ADD COLUMN views_count INTEGER NOT NULL DEFAULT 0")
            print("Added views_count column")
        else:
            print("views_count column already exists")

        # Check model_likes table
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='model_likes'")
        if not cursor.fetchone():
            cursor.execute("""
                CREATE TABLE model_likes (
                    id VARCHAR(36) PRIMARY KEY,
                    model_id VARCHAR(36) NOT NULL REFERENCES models_3d(id) ON DELETE CASCADE,
                    visitor_id VARCHAR(64) NOT NULL,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                )
            """)
            cursor.execute("CREATE INDEX ix_model_likes_model_id ON model_likes(model_id)")
            cursor.execute("CREATE INDEX ix_model_likes_visitor_id ON model_likes(visitor_id)")
            print("Created model_likes table + indexes")
        else:
            print("model_likes table already exists")

        conn.commit()
        print("Migration completed successfully!")

        cursor.execute("SELECT COUNT(*) FROM models_3d")
        count = cursor.fetchone()[0]
        print(f"Total models: {count}")

        return True
    except Exception as e:
        conn.rollback()
        print(f"Migration failed: {e}")
        return False
    finally:
        conn.close()


if __name__ == '__main__':
    success = migrate()
    sys.exit(0 if success else 1)
