"""
测试画廊布局配置 API
"""
import asyncio
from app.database import get_db, engine
from app.models.settings import GalleryLayoutSettings
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


async def test_gallery_layouts():
    """测试画廊布局配置"""
    print("=" * 60)
    print("🧪 测试画廊布局配置 API")
    print("=" * 60)
    
    # 创建数据库会话
    db = AsyncSession(engine)
    
    try:
        # 1. 测试读取配置
        print("\n📖 测试 1: 读取画廊布局配置")
        result = await db.execute(
            select(GalleryLayoutSettings).where(
                GalleryLayoutSettings.key == "layout_presets"
            )
        )
        setting = result.scalar_one_or_none()
        
        if setting:
            print(f"✅ 配置存在")
            print(f"   Key: {setting.key}")
            print(f"   Active: {setting.is_active}")
            print(f"   当前布局：{setting.value.get('currentLayout', 'N/A')}")
            print(f"   可用布局：{', '.join(setting.value.get('layouts', {}).keys())}")
        else:
            print("❌ 配置不存在")
        
        # 2. 测试布局配置结构
        print("\n📖 测试 2: 验证布局配置结构")
        if setting:
            layouts = setting.value.get('layouts', {})
            for key, config in layouts.items():
                print(f"\n   布局：{key}")
                print(f"      名称：{config.get('name')} / {config.get('nameEn')}")
                print(f"      网格：{config.get('columns')}列 × {config.get('rows')}行")
                print(f"      每页：{config.get('pageSize')} 个")
                print(f"      间距：{config.get('gap')}px")
                print(f"      响应式：{len(config.get('responsive', []))} 个断点")
        
        # 3. 验证默认布局
        print("\n📖 测试 3: 验证默认布局 (grid-3x2)")
        if setting:
            default = setting.value.get('layouts', {}).get('grid-3x2')
            if default:
                assert default.get('columns') == 3, "列数应该是 3"
                assert default.get('rows') == 2, "行数应该是 2"
                assert default.get('pageSize') == 6, "每页应该是 6 个"
                print("✅ 默认布局配置正确")
            else:
                print("❌ 默认布局不存在")
        
        print("\n" + "=" * 60)
        print("✨ 所有测试完成！")
        print("=" * 60)
        
    except Exception as e:
        print(f"\n❌ 测试失败：{str(e)}")
        import traceback
        traceback.print_exc()
    finally:
        await db.close()


if __name__ == "__main__":
    asyncio.run(test_gallery_layouts())
