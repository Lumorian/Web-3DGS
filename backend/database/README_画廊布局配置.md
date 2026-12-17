# Gallery 画廊布局配置功能说明

## 📋 功能概述

实现了官网模型画廊的动态布局控制功能，后台可配置 6 种预设布局，不影响现有代码。

## 🎯 实现内容

### 1. 后端实现 (Phase 1)

#### 数据模型
- **文件**: `backend/app/models/settings.py`
- **新增**: `GalleryLayoutSettings` 表
- **字段**:
  - `key`: 配置键（layout_presets）
  - `value`: JSON 格式布局配置
  - `is_active`: 是否启用
  - `updated_at`: 更新时间

#### API 端点
- **文件**: `backend/app/api/v1/settings.py`
- **GET** `/api/v1/settings/gallery-layouts` - 获取画廊布局配置（无需认证）
- **PUT** `/api/v1/settings/gallery-layouts` - 更新画廊布局配置（需管理员权限）

#### 默认配置
已初始化 6 种预设布局：
1. **grid-3x2**: 经典 3×2（默认）
2. **grid-2x3**: 紧凑 2×3
3. **grid-4x2**: 宽屏 4×2
4. **grid-2x2**: 大图 2×2
5. **grid-6x1**: 横幅 6×1
6. **grid-1x6**: 列表 1×6

### 2. 前端实现 (Phase 2)

#### TypeScript 类型定义
- **文件**: `src/web-frontend/src/pages/Gallery/gallery.api.ts`
- **新增接口**:
  - `LayoutConfig`: 单个布局配置
  - `GalleryLayoutConfig`: 画廊布局配置响应
  - `DEFAULT_LAYOUTS`: 6 种默认布局预设

#### GalleryPage 改造
- **文件**: `src/web-frontend/src/pages/Gallery/GalleryPage.tsx`
- **改动**:
  - 添加布局配置状态管理
  - 从后端动态加载布局配置
  - 使用 CSS 变量传递布局参数
  - 支持响应式断点配置

#### CSS 变量支持
- **文件**: `src/web-frontend/src/pages/Gallery/GalleryPage.css`
- **CSS 变量**:
  - `--gallery-columns`: 列数
  - `--gallery-rows`: 行数
  - `--gallery-gap`: 间距
  - `--gallery-padding`: 内边距
  - `--gallery-columns-md/sm`: 响应式列数
  - `--gallery-rows-md/sm`: 响应式行数

### 3. 后台管理界面 (Phase 3)

#### Gallery 布局管理组件
- **文件**: `src/web-frontend/src/admin/modules/settings/GalleryLayoutPanel.tsx`
- **功能**:
  - 6 种布局预设可视化选择
  - 实时预览布局效果
  - 显示布局详细配置
  - 保存配置到数据库

#### 路由集成
- **文件**: `src/web-frontend/src/admin/App.tsx`
- **路由**: `/admin/settings/gallery-layouts`

#### 菜单集成
- **文件**: `src/web-frontend/src/admin/layout/components/AdminLayout.tsx`
- **菜单项**: 系统设置 > Gallery 画廊布局

## 🔧 使用方法

### 后台配置
1. 登录管理后台：`http://localhost/admin`
2. 进入 **系统设置 > Gallery 画廊布局**
3. 选择任意一种布局样式
4. 点击"保存配置"

### 前端验证
1. 访问官网画廊页面
2. 刷新页面即可看到新布局效果

## 📊 布局配置结构

```json
{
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
        {
          "breakpoint": 1200,
          "columns": 2,
          "rows": 3
        },
        {
          "breakpoint": 900,
          "columns": 1,
          "rows": 6
        }
      ]
    }
    // ...其他布局
  }
}
```

## 🧪 测试验证

### 1. 数据库验证
```bash
cd backend
python database/migrations/add_gallery_layout_settings.py
```
应显示：
```
✅ 表创建成功
✅ 默认配置插入成功
   默认布局：grid-3x2
   可用布局：grid-3x2, grid-2x3, grid-4x2, grid-2x2, grid-6x1, grid-1x6
```

### 2. API 验证
```bash
# 获取布局配置
curl http://localhost/api/v1/settings/gallery-layouts

# 应返回 JSON 格式的布局配置
```

### 3. 前端验证
1. 打开浏览器开发者工具
2. 访问官网画廊页面
3. 检查 Network 面板，应看到 `/api/v1/settings/gallery-layouts` 请求
4. 检查 Console，不应有错误信息
5. 检查 Elements 面板，`.gallery-grid-container` 应有 CSS 变量内联样式

### 4. 响应式测试
调整浏览器窗口宽度，验证：
- > 1200px: 使用默认布局
- 900-1200px: 使用中屏适配布局
- < 900px: 使用小屏适配布局

## 🎨 6 种布局详解

| 布局名称 | 网格规格 | 每页数量 | 适用场景 |
|---------|---------|---------|---------|
| 经典 3×2 | 3 列×2 行 | 6 个 | 默认布局，平衡展示 |
| 紧凑 2×3 | 2 列×3 行 | 6 个 | 突出单个模型 |
| 宽屏 4×2 | 4 列×2 行 | 8 个 | 宽屏展示更多模型 |
| 大图 2×2 | 2 列×2 行 | 4 个 | 高质量模型展示 |
| 横幅 6×1 | 6 列×1 行 | 6 个 | 横向浏览体验 |
| 列表 1×6 | 1 列×6 行 | 6 个 | 垂直滚动浏览 |

## 🔒 权限控制

- **读取配置**: 无需登录（官网画廊页面需要）
- **更新配置**: 需管理员权限

## 📝 技术亮点

1. **向后兼容**: 默认配置与原固定布局完全一致
2. **优雅降级**: API 失败时自动使用默认配置
3. **性能优化**: CSS 变量比 state 更新性能更好
4. **响应式支持**: 完整的断点配置系统
5. **类型安全**: 完整的 TypeScript 类型定义

## 🚀 后续扩展

预留扩展能力：
- 自定义布局配置
- 按分类设置不同布局
- 混合布局（不同行不同列数）
- 主题色配置
- 动画效果配置

## ⚠️ 注意事项

1. 修改布局后需刷新官网页面才能生效
2. 响应式断点配置会自动应用到对应屏幕尺寸
3. 每页数量（pageSize）变化会影响分页效果
4. 建议在低峰期调整布局配置

## 📞 问题排查

### 布局不生效
1. 检查浏览器 Console 是否有错误
2. 检查 Network 面板 API 请求是否成功
3. 清除浏览器缓存后重试

### 后台无法保存
1. 确认已管理员身份登录
2. 检查浏览器 Network 面板 PUT 请求
3. 查看后端日志

### 响应式不工作
1. 检查 CSS 变量是否正确设置
2. 验证浏览器窗口尺寸是否触发断点
3. 检查媒体查询是否正常生效

---

**完成时间**: 2026-05-26  
**开发状态**: ✅ 已完成 Phase 1-3，可投入使用
