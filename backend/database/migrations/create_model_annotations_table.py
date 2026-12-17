"""
模型空间标注表（model_annotations）建表迁移 + 旧 blob 标注回填
Create model_annotations table and backfill existing metadata_json.annotations.

★ 零破坏设计（2026-08-23）：
  - 表已存在则跳过（幂等）。
  - 启动后一次性把 models_3d.metadata_json.annotations 中已有的标注
    复制到 model_annotations 表，确保旧数据不丢、showcase/编辑器读表优先也能看到。
  - 已存在于表的标注（按 annotation_id+model_id 去重）不重复插入。

执行方式：python -m database.migrations.create_model_annotations_table
"""
import asyncio
import logging
import sys
import uuid
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

_BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))
from app.config import settings

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
logger = logging.getLogger(__name__)

DDL = """
CREATE TABLE IF NOT EXISTS model_annotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    annotation_id VARCHAR(64) NOT NULL,
    model_id VARCHAR(36) NOT NULL,
    tenant_id VARCHAR(36),
    parent_id VARCHAR(64),
    level INTEGER NOT NULL DEFAULT 0,
    kind VARCHAR(32) NOT NULL DEFAULT 'pin',
    min_dist FLOAT,
    max_dist FLOAT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    data JSON NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    created_by VARCHAR(36),
    deleted_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
"""

INDEX_DDL = [
    "CREATE INDEX IF NOT EXISTS ix_annotation_annotation_id ON model_annotations (annotation_id);",
    "CREATE INDEX IF NOT EXISTS ix_annotation_model_id ON model_annotations (model_id);",
    "CREATE INDEX IF NOT EXISTS ix_annotation_parent_id ON model_annotations (parent_id);",
    "CREATE INDEX IF NOT EXISTS ix_annotation_tenant_id ON model_annotations (tenant_id);",
    "CREATE INDEX IF NOT EXISTS ix_annotation_deleted_at ON model_annotations (deleted_at);",
    "CREATE INDEX IF NOT EXISTS ix_annotation_model_active ON model_annotations (model_id, deleted_at);",
]


def _norm(v, default):
    if v is None:
        return default
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    try:
        return float(str(v))
    except (TypeError, ValueError):
        return default


async def run():
    engine = create_async_engine(settings.DATABASE_URL, echo=False)
    async with engine.begin() as conn:
        await conn.execute(text(DDL))
        for idx in INDEX_DDL:
            await conn.execute(text(idx))

        # 幂等校验
        if settings.DATABASE_URL.startswith('sqlite'):
            rows = await conn.execute(text(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='model_annotations'"))
        else:
            rows = await conn.execute(text(
                "SELECT 1 FROM information_schema.tables WHERE table_name='model_annotations'"))
        logger.info(f"model_annotations 表迁移完成: {rows.fetchone() is not None}")

        # —— 回填：把已有 metadata_json.annotations 拷入新表 ——
        res = await conn.execute(text(
            "SELECT id, tenant_id, metadata_json FROM models_3d WHERE metadata_json IS NOT NULL"))
        models = res.fetchall()
        backfilled = 0
        for model_id, tenant_id, meta in models:
            if not isinstance(meta, dict):
                continue
            raw = meta.get("annotations")
            if not isinstance(raw, list) or not raw:
                continue
            for a in raw:
                if not isinstance(a, dict):
                    continue
                aid = str(a.get("id") or uuid.uuid4())
                # 去重：已存在则跳过
                exist = await conn.execute(text(
                    "SELECT 1 FROM model_annotations WHERE model_id=:m AND annotation_id=:a AND deleted_at IS NULL"))
                if exist.fetchone():
                    continue
                level = int(a.get("level") or 0)
                parent_id = a.get("parentId")
                kind = str(a.get("type") or "pin")
                min_dist = _norm(a.get("minDist"), None)
                max_dist = _norm(a.get("maxDist"), None)
                sort_order = int(a.get("sortOrder") or 0)
                data_json = a
                await conn.execute(text(
                    """INSERT INTO model_annotations
                       (annotation_id, model_id, tenant_id, parent_id, level, kind,
                        min_dist, max_dist, sort_order, data, version, created_at, updated_at)
                       VALUES (:aid, :mid, :tid, :pid, :lvl, :kind, :mind, :maxd, :so, :data, 1,
                               CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""),
                    {
                        "aid": aid, "mid": model_id, "tid": tenant_id, "pid": parent_id,
                        "lvl": level, "kind": kind, "mind": min_dist, "maxd": max_dist,
                        "so": sort_order, "data": data_json,
                    },
                )
                backfilled += 1
        logger.info(f"旧 blob 标注回填完成: {backfilled} 条")
    await engine.dispose()


if __name__ == '__main__':
    asyncio.run(run())
