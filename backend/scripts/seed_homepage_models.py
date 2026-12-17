"""
数据种子脚本：为现有模型添加首页展示配置
Seed script: Configure existing models for homepage display

用法：cd backend && python scripts/seed_homepage_models.py

此脚本会为一批精选模型设置 show_on_homepage=true，
并分配 display_name / icon / color_hex / sort_order 等首页展示字段。
"""
import sys
import os
from pathlib import Path

# 添加项目根目录到 Python 路径
sys.path.insert(0, str(Path(__file__).parent.parent))

import asyncio
from sqlalchemy import select, text
from loguru import logger

from app.database import engine, async_session_maker
from app.models.model import Model3D

# 首页模型配置（按 sort_order 降序排列，越大越靠前）
# 字段: name_pattern, display_name, icon, color_hex, sort_order
HOMEPAGE_MODELS = [
    # 按 sort_order 降序：先出现的排序值更高（首页轮播靠前）
    {"name_like": "Butterfly Ai",        "display_name": "蓝色大闪蝶",  "icon": "🦋", "color_hex": "#667eea", "sort_order": 100,
     "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
    {"name_like": "Robot Head",          "display_name": "机器人头",    "icon": "🤖", "color_hex": "#06b6d4", "sort_order": 90},
    {"name_like": "Dessert 3DGS",        "display_name": "精致甜点",    "icon": "🍰", "color_hex": "#fd79a8", "sort_order": 80,
     "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
    {"name_like": "Penguin",             "display_name": "南极企鹅",   "icon": "🐧", "color_hex": "#ff6b6b", "sort_order": 70},
    {"name_like": "Woobles",             "display_name": "可爱玩偶",   "icon": "🧸", "color_hex": "#f093fb", "sort_order": 60},
    {"name_like": "Fireplace",           "display_name": "温馨壁炉",   "icon": "🔥", "color_hex": "#ff6b35", "sort_order": 50},
    {"name_like": "Valley",              "display_name": "山谷风光",   "icon": "🏔️", "color_hex": "#00b894", "sort_order": 40},
    {"name_like": "Snow Street",         "display_name": "雪街",       "icon": "❄️", "color_hex": "#74b9ff", "sort_order": 30},
    {"name_like": "Forge",               "display_name": "锻造炉",     "icon": "🔨", "color_hex": "#ff4757", "sort_order": 20},
    {"name_like": "Branzino Amarin",     "display_name": "海鲈鱼",     "icon": "🐟", "color_hex": "#00cec9", "sort_order": 15,
     "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
    {"name_like": "Furry Logo Pedestal", "display_name": "毛绒标志",   "icon": "🦊", "color_hex": "#e17055", "sort_order": 10},
    {"name_like": "Burger From Amboy",   "display_name": "汉堡包",     "icon": "🍔", "color_hex": "#e17055", "sort_order": 5,
     "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
]

# Gallery / Showcase 模型方向校正（不设置首页字段，仅用于纠正倒立的 3DGS 模型）
GALLERY_ORIENTATION_CORRECTIONS = [
    {"name_like": "Clams And Caviar By Ikoyi", "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
    {"name_like": "Coral Caviar",              "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
    {"name_like": "butterfly-ai.spz",         "model_transform": {"rotation": [0, 0, 0], "position": [0, 0, 0], "scale": 1}},
]


async def seed_render_defaults(session) -> bool:
    """初始化全局渲染默认配置（如果尚未存在）"""
    from app.models.settings import HomepageSettings
    
    result = await session.execute(
        select(HomepageSettings).where(HomepageSettings.key == "render_defaults")
    )
    existing = result.scalar_one_or_none()
    if existing:
        logger.info("  ℹ️  全局渲染默认配置已存在，跳过创建")
        return False
    
    # 与 settings.py 中 BUILTIN_RENDER_DEFAULTS 保持同步
    from app.api.v1.settings import BUILTIN_RENDER_DEFAULTS
    setting = HomepageSettings(
        key="render_defaults",
        value=BUILTIN_RENDER_DEFAULTS,
    )
    session.add(setting)
    logger.info("  ✅ 已创建全局渲染默认配置 (particleSize=0.08, margin=4.0)")
    return True


async def seed_homepage_models():
    """为已有模型设置首页展示字段和方向校正"""
    updated_count = 0
    not_found = []
    default_rotated_count = 0

    async with async_session_maker() as session:
        # 1. 处理首页模型配置
        for cfg in HOMEPAGE_MODELS:
            applied = await _apply_model_config(session, cfg, not_found, set_homepage=True)
            if applied:
                updated_count += 1

        # 2. 处理 Gallery/Showcase 方向校正（仅应用模型变换，不覆盖首页字段）
        for cfg in GALLERY_ORIENTATION_CORRECTIONS:
            applied = await _apply_model_config(session, cfg, not_found, set_homepage=False)
            if applied:
                updated_count += 1

        # 3. ★ 为没有方向校正的 3DGS 模型设置默认无旋转（[0,0,0]=无变换）
        #    之前错误地使用了 [π,0,0]（X轴180°），与 viewer26 的 Z轴180° 硬编码冲突。
        #    现在两个引擎都统一使用数据库的 modelTransform，值 [0,0,0] 表示不旋转。
        result = await session.execute(
            select(Model3D).where(
                Model3D.format.in_(['spz', 'ply', 'splat', 'ksplat', 'rad']),
            )
        )
        gs_models = result.scalars().all()
        for model in gs_models:
            metadata = dict(model.metadata_json or {})
            render_config = dict(metadata.get('renderConfig', {}))
            existing = render_config.get('modelTransform')
            if existing:
                # ★ 如果已有 [π,0,0] 旧值，覆盖为 [0,0,0]
                existing_rot = existing.get('rotation', [])
                if existing_rot and existing_rot[0] == 3.141592653589793:
                    existing['rotation'] = [0, 0, 0]
                    render_config['modelTransform'] = existing
                    metadata['renderConfig'] = render_config
                    model.metadata_json = metadata
                    default_rotated_count += 1
                    logger.info(f"  ↺ 修复旧版 [π,0,0] 旋转为 [0,0,0]: {model.name} ({model.format})")
                continue
            render_config['modelTransform'] = {
                "rotation": [0, 0, 0],
                "position": [0, 0, 0],
                "scale": 1,
            }
            metadata['renderConfig'] = render_config
            model.metadata_json = metadata
            default_rotated_count += 1
            logger.info(f"  ↺ 设置无旋转: {model.name} ({model.format})")

        # 4. 初始化全局渲染默认配置（后端唯一数据源）
        render_seeded = await seed_render_defaults(session)

        await session.commit()

    # 输出结果
    total_configured = len([c for c in HOMEPAGE_MODELS + GALLERY_ORIENTATION_CORRECTIONS if c['name_like'] not in not_found])
    logger.success(f"\n✅ 种子数据配置完成！")
    logger.info(f"   首页/Gallery 配置: {total_configured}/{len(HOMEPAGE_MODELS + GALLERY_ORIENTATION_CORRECTIONS)} 个模型")
    if default_rotated_count:
        logger.info(f"   自动 3DGS 方向校正: {default_rotated_count} 个模型")
    if not_found:
        logger.warning(f"   以下模型未在数据库中找到（可忽略，后续上传后再配置）：")
        for name in not_found:
            logger.warning(f"     - {name}")
    return True


async def _apply_model_config(session, cfg, not_found, set_homepage=True):
    """应用单个模型配置，支持首页字段和方向校正"""
    # 使用 ilike 模糊匹配模型名称（同名模型取第一个）
    result = await session.execute(
        select(Model3D).where(Model3D.name.ilike(f"%{cfg['name_like']}%"))
    )
    model = result.scalars().first()

    if not model:
        not_found.append(cfg['name_like'])
        return False

    # 更新首页展示字段（仅首页配置）
    if set_homepage:
        model.display_name = cfg['display_name']
        model.icon = cfg['icon']
        model.color_hex = cfg['color_hex']
        model.show_on_homepage = True
        model.show_in_gallery = True
        model.sort_order = cfg['sort_order']

    # 合并模型级渲染配置（方向校正等）
    metadata = dict(model.metadata_json or {})
    render_config = dict(metadata.get('renderConfig', {}))
    model_transform = cfg.get('model_transform')
    if model_transform:
        render_config['modelTransform'] = model_transform
        metadata['renderConfig'] = render_config
        model.metadata_json = metadata
        logger.info(f"     ↳ 已应用模型变换校正: rotation={model_transform.get('rotation')}")

    logger.info(f"  ✅ {cfg['name_like']:30s} → sort={cfg.get('sort_order', 'N/A')}")
    return True



async def main():
    logger.info("🚀 开始配置首页模型种子数据...")
    logger.info(f"   数据库: {engine.url}")
    
    try:
        success = await seed_homepage_models()
        if success:
            logger.info("\n💡 现在你可以刷新前端页面，首页将从API加载这些模型！")
        return success
    except Exception as e:
        logger.error(f"❌ 种子数据配置失败: {e}")
        import traceback
        traceback.print_exc()
        return False


if __name__ == "__main__":
    success = asyncio.run(main())
    sys.exit(0 if success else 1)
