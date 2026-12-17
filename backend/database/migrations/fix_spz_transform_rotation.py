"""
迁移：清理 SPZ/SPLAT 模型中历史硬编码的 modelTransform.rotation

背景：早期代码在部分 SPZ/SPLAT 记录的 metadata_json.renderConfig.modelTransform.rotation
中硬编码了 [Math.PI, 0, 0]（≈ [3.1416, 0, 0]）来"修复倒立"。2026-08-16 已在引擎层移除
硬编码旋转并改为自适应相机，但数据库中的旧 rotation 仍会被 SparkEngineAdapter 应用，
反而把正立的模型翻转成倒立。

本迁移：
1. 遍历 format IN ('spz', 'splat') 的 approved 记录。
2. 若 metadata_json.renderConfig.modelTransform.rotation 近似 [π, 0, 0] 或 [-π, 0, 0]，
   则删除整个 modelTransform（等价于关闭"自定义变换"开关）。
3. 输出受影响的记录 id/name 供审计。
"""

import json
import sqlite3
import math
from pathlib import Path

DB_PATH = Path(__file__).resolve().parents[2] / "web3d.db"


def _is_pi_rotation(rotation):
    """判断 rotation 是否为早期硬编码的 [±π, 0, 0]"""
    if not isinstance(rotation, (list, tuple)) or len(rotation) != 3:
        return False
    try:
        rx, ry, rz = float(rotation[0]), float(rotation[1]), float(rotation[2])
    except (TypeError, ValueError):
        return False
    return (
        abs(abs(rx) - math.pi) < 0.01
        and abs(ry) < 0.01
        and abs(rz) < 0.01
    )


def migrate():
    conn = sqlite3.connect(str(DB_PATH))
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    cur.execute("""
        SELECT id, name, format, metadata_json
        FROM models_3d
        WHERE format IN ('spz', 'splat')
          AND status = 'approved'
    """)
    rows = cur.fetchall()

    cleaned = []
    for row in rows:
        meta_raw = row["metadata_json"]
        if not meta_raw:
            continue
        try:
            meta = json.loads(meta_raw) if isinstance(meta_raw, str) else meta_raw
        except json.JSONDecodeError:
            continue

        if not isinstance(meta, dict):
            continue

        render_config = meta.get("renderConfig") or {}
        if not isinstance(render_config, dict):
            continue

        model_transform = render_config.get("modelTransform")
        if not isinstance(model_transform, dict):
            continue

        rotation = model_transform.get("rotation")
        if _is_pi_rotation(rotation):
            new_render_config = {k: v for k, v in render_config.items() if k != "modelTransform"}
            new_meta = {**meta}
            if new_render_config:
                new_meta["renderConfig"] = new_render_config
            else:
                new_meta.pop("renderConfig", None)

            cur.execute(
                "UPDATE models_3d SET metadata_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (json.dumps(new_meta, ensure_ascii=False), row["id"]),
            )
            cleaned.append((row["id"], row["name"], row["format"], rotation))

    conn.commit()
    conn.close()

    print(f"[fix_spz_transform_rotation] 完成：清理硬编码 rotation 记录 {len(cleaned)} 条")
    for mid, name, fmt, rotation in cleaned:
        print(f"  - id={mid}, name={name}, format={fmt}, removed_rotation={rotation}")


if __name__ == "__main__":
    migrate()
