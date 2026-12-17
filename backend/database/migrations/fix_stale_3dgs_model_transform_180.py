r"""
批量设置 3DGS 模型方向校正（数据库驱动，替代前端硬编码）

背景：
- Base3DViewer 之前对 Spark 渲染路径（spz/splat）硬编码 rotation=[π,0,0] 作为默认
  翻转，导致后台无法真正关闭校正、且不同文件坐标系差异被一刀切掩盖。
- 现已移除前端硬编码默认翻转，方向校正完全由数据库驱动：每个模型的 modelTransform
  存在 metadata_json.renderConfig 中，由后台「模型变换」开关设置，可动态调整联动。

本脚本把需要正立的 Spark 3DGS 模型（format ∈ {spz, splat}）批量写入
modelTransform = {rotation:[π,0,0], position:[0,0,0], scale:1}：
- 若该模型没有 modelTransform，或仅有一个单轴 180°/零旋转的「默认补偿」值，则统一
  归一化为 X 轴 180°（Spark 坐标系下正立所需的朝向）。这同时修复了此前被误写成
  Z 轴 180° 的 spz 模型（Spark 需要的是 X 轴）。
- 若该模型已有真实的自定义变换（scale≠1 或 position≠[0,0,0]，或多轴旋转），则保留，
  不覆盖用户意图。

其它格式（ply/streaming/sog/ksplat/rad/glb/gltf/stl）保持原样，不动其已有值。

运行：cd backend && ..\.venv312\Scripts\python.exe -m database.migrations.fix_stale_3dgs_model_transform_180
"""
from sqlalchemy import select
from sqlalchemy.orm.attributes import flag_modified
import asyncio, json, math

from app.database import async_session_maker
from app.models.model import Model3D

# Spark 渲染路径（Base3DViewer）下需要 X 轴 180° 才能正立的 3DGS 格式
SPARK_3DGS_FORMATS = {'spz', 'splat'}


def _is_real_custom(mt: dict) -> bool:
    """判断是否为用户真实自定义变换（不应被脚本覆盖）。"""
    if not mt:
        return False
    rot = mt.get('rotation', [0, 0, 0])
    pos = mt.get('position', [0, 0, 0])
    scale = mt.get('scale', 1)
    # position 非零
    if len(pos) == 3 and any(abs(v) > 0.001 for v in pos):
        return True
    # scale 非 1
    if isinstance(scale, (list, tuple)):
        if len(scale) == 3 and any(abs(v - 1) > 0.001 for v in scale):
            return True
    elif abs(float(scale) - 1) > 0.001:
        return True
    # 多轴同时旋转（不是单一轴 180° 的默认补偿）
    if len(rot) == 3:
        non_zero_axes = sum(1 for v in rot if abs(v) > 0.01)
        if non_zero_axes >= 2:
            return True
    return False


async def main():
    async with async_session_maker() as session:
        result = await session.execute(select(Model3D))
        set_count = 0
        skipped = 0
        for m in result.scalars():
            if (m.format or '').lower() not in SPARK_3DGS_FORMATS:
                continue

            meta = m.metadata_json or {}
            if isinstance(meta, str):
                try:
                    meta = json.loads(meta)
                except Exception:
                    meta = {}
            if not isinstance(meta, dict):
                meta = {}

            rc = meta.setdefault('renderConfig', {})
            mt = rc.get('modelTransform')

            if _is_real_custom(mt):
                # 保留用户真实自定义变换，不覆盖
                skipped += 1
                continue

            # 归一化为 Spark 正立朝向：X 轴 180°
            rc['modelTransform'] = {
                'rotation': [math.pi, 0.0, 0.0],
                'position': [0.0, 0.0, 0.0],
                'scale': 1,
            }
            m.metadata_json = json.loads(json.dumps(meta, ensure_ascii=False))
            flag_modified(m, 'metadata_json')
            set_count += 1

        await session.commit()
        print(f'[OK] Batch-set modelTransform=[π,0,0] for {set_count} Spark 3DGS models (spz/splat)')
        print(f'[OK] Skipped {skipped} models with real custom transforms')


if __name__ == '__main__':
    asyncio.run(main())
