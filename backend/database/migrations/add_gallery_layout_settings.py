"""
添加画廊布局设置表迁移脚本
Migration: Add gallery_layout_settings table

执行方式：
python -m alembic upgrade head
或直接执行此脚本
"""
import sys
from pathlib import Path

# 添加项目根目录到路径
sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from app.database import get_db, Base
from app.models.settings import GalleryLayoutSettings
import asyncio


# 6 种默认布局配置
DEFAULT_LAYOUTS = {
    "currentLayout": "grid-3x2",
    "layouts": {
        "grid-3x2": {
            "name": "经典 3×2",
            "nameEn": "Classic 3×2",
            "columns": 3,
            "rows": 2,
            "gap": 12,
            "padding": 12,
            "pageSize": 6,
            "thumbnail": "3x2",
            "responsive": [
                {"breakpoint": 1200, "columns": 2, "rows": 3},
                {"breakpoint": 900, "columns": 1, "rows": 6}
            ]
        },
        "grid-2x3": {
            "name": "紧凑 2×3",
            "nameEn": "Compact 2×3",
            "columns": 2,
            "rows": 3,
            "gap": 16,
            "padding": 16,
            "pageSize": 6,
            "thumbnail": "2x3",
            "responsive": [
                {"breakpoint": 900, "columns": 1, "rows": 6}
            ]
        },
        "grid-4x2": {
            "name": "宽屏 4×2",
            "nameEn": "Wide 4×2",
            "columns": 4,
            "rows": 2,
            "gap": 8,
            "padding": 8,
            "pageSize": 8,
            "thumbnail": "4x2",
            "responsive": [
                {"breakpoint": 1400, "columns": 3, "rows": 3},
                {"breakpoint": 1200, "columns": 2, "rows": 4},
                {"breakpoint": 900, "columns": 1, "rows": 8}
            ]
        },
        "grid-2x2": {
            "name": "大图 2×2",
            "nameEn": "Large 2×2",
            "columns": 2,
            "rows": 2,
            "gap": 20,
            "padding": 20,
            "pageSize": 4,
            "thumbnail": "2x2",
            "responsive": [
                {"breakpoint": 900, "columns": 1, "rows": 4}
            ]
        },
        "grid-6x1": {
            "name": "横幅 6×1",
            "nameEn": "Banner 6×1",
            "columns": 6,
            "rows": 1,
            "gap": 6,
            "padding": 6,
            "pageSize": 6,
            "thumbnail": "6x1",
            "responsive": [
                {"breakpoint": 1400, "columns": 4, "rows": 2},
                {"breakpoint": 1200, "columns": 3, "rows": 2},
                {"breakpoint": 900, "columns": 2, "rows": 3}
            ]
        },
        "grid-1x6": {
            "name": "列表 1×6",
            "nameEn": "List 1×6",
            "columns": 1,
            "rows": 6,
            "gap": 12,
            "padding": 12,
            "pageSize": 6,
            "thumbnail": "1x6",
            "responsive": []
        }
    }
}


async def migrate():
    """执行迁移"""
    print("🚀 开始迁移：添加画廊布局设置表...")
    
    from app.database import engine
    
    try:
        # 创建表（如果不存在）
        print("📋 创建 gallery_layout_settings 表...")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        
        print("✅ 表创建成功")
        
        # 获取数据库会话
        from sqlalchemy.ext.asyncio import AsyncSession
        from sqlalchemy import select
        db = AsyncSession(engine)
        
        # 插入或更新默认配置
        print("💾 插入默认布局配置...")
        
        async with db.begin():
            result = await db.execute(
                select(GalleryLayoutSettings).where(
                    GalleryLayoutSettings.key == "layout_presets"
                )
            )
            existing = result.scalar_one_or_none()
            
            if existing:
                print("ℹ️  检测到已有配置，跳过初始化")
                print(f"   当前配置：{existing.value.get('currentLayout', 'unknown')}")
            else:
                # 创建新配置
                new_setting = GalleryLayoutSettings(
                    key="layout_presets",
                    value=DEFAULT_LAYOUTS,
                    is_active=True
                )
                db.add(new_setting)
                print("✅ 默认配置插入成功")
                print(f"   默认布局：{DEFAULT_LAYOUTS['currentLayout']}")
                print(f"   可用布局：{', '.join(DEFAULT_LAYOUTS['layouts'].keys())}")
        
        print("\n✨ 迁移完成！")
        
    except Exception as e:
        print(f"❌ 迁移失败：{str(e)}")
        raise
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(migrate())
