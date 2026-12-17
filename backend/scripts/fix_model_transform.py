"""
数据库修复脚本：清除所有错误的 modelTransform 旋转值

问题描述：
- seed_homepage_models.py 之前为所有 3DGS 模型设置了 rotation=[π,0,0]（X轴180°翻转）
- viewer26 中同时存在硬编码的 entity.setLocalEulerAngles(0, 0, 180)（Z轴180°翻转）
- 两者冲突导致坐标混乱：viewer26 不读 DB，Spark 读 DB，结果不一致

修复内容：
- 将所有 modelTransform.rotation=[π,0,0] 改为 [0,0,0]
- 删除空的 renderConfig 对象（如果只剩 modelTransform 一项）
- viewer26 的 Z-180 硬编码也已移除，统一使用 DB 的 [0,0,0]

用法：cd backend && python scripts/fix_model_transform.py
"""
import sys
import os
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent))

import asyncio
from sqlalchemy import select
from loguru import logger

from app.database import async_session_maker
from app.models.model import Model3D

PI = 3.141592653589793


async def fix_all_model_transforms():
    """将所有错误的 modelTransform.rotation=[π,0,0] 改为 [0,0,0]"""
    fixed_count = 0
    cleaned_config_count = 0
    skipped_count = 0

    async with async_session_maker() as session:
        # 查询所有 GSplat 格式的模型
        result = await session.execute(
            select(Model3D).where(
                Model3D.format.in_(['spz', 'ply', 'splat', 'ksplat', 'rad', 'spz']),
            )
        )
        models = result.scalars().all()
        logger.info(f"找到 {len(models)} 个 3DGS 模型")

        for model in models:
            metadata = dict(model.metadata_json or {})
            render_config = dict(metadata.get('renderConfig', {}))
            model_transform = render_config.get('modelTransform')

            if not model_transform:
                skipped_count += 1
                continue

            rotation = model_transform.get('rotation', [])
            if not rotation or len(rotation) < 3:
                skipped_count += 1
                continue

            # ★ 检查是否为 [π, 0, 0] 或近似值
            is_wrong_rotation = (
                abs(rotation[0] - PI) < 0.001 and
                abs(rotation[1] - 0) < 0.001 and
                abs(rotation[2] - 0) < 0.001
            )

            if not is_wrong_rotation:
                skipped_count += 1
                continue

            # ★ 修复为 [0, 0, 0]
            model_transform['rotation'] = [0, 0, 0]
            render_config['modelTransform'] = model_transform
            metadata['renderConfig'] = render_config
            model.metadata_json = metadata
            fixed_count += 1
            logger.info(f"  ✅ 修复 [{model.name}]({model.id}): rotation [π,0,0] → [0,0,0]")

            # ★ 如果 renderConfig 只有 modelTransform 且值为 [0,0,0]，删除整个 renderConfig
            keys = [k for k in render_config.keys() if k != 'modelTransform']
            if not keys and all(v == 0 for v in model_transform.get('rotation', [])):
                del metadata['renderConfig']
                model.metadata_json = metadata
                cleaned_config_count += 1
                logger.info(f"     ↳ 已删除空的 renderConfig")

        await session.commit()

    logger.success(f"\n✅ 修复完成！")
    logger.info(f"   已修复: {fixed_count} 个模型")
    logger.info(f"   已清理空配置: {cleaned_config_count} 个")
    logger.info(f"   已跳过: {skipped_count} 个（无旋转或已经是 [0,0,0]）")
    return fixed_count


async def main():
    logger.info("🚀 开始修复 modelTransform 旋转值...")
    logger.info("   目标：将所有错误的 [π,0,0] 改为 [0,0,0]")
    try:
        return await fix_all_model_transforms()
    except Exception as e:
        logger.error(f"❌ 修复失败: {e}")
        import traceback
        traceback.print_exc()
        return False


if __name__ == "__main__":
    success = asyncio.run(main())
    sys.exit(0 if success else 1)
