/**
 * LegacyPage - 遗留页面组件映射桥
 *
 * 当 nav_menu.template_id = null 时使用此组件，
 * 将 page_component 映射到现有的硬编码页面组件。
 *
 * 支持 navItem.config.gallery_layout → 传递 layoutKey prop 给子组件
 *
 * 这是零破坏升级的核心：保证所有现有页面行为完全不变。
 */
import React from 'react';
import { getT, formatMessage } from '../../i18n';
import type { NavMenuItem } from '../../types/template';
import { ErrorBoundary } from './ErrorBoundary';
import { readMenuEngine } from './resolveViewer';

// 需要懒加载的页面组件（均为 named export，需 .then 提取）
const HomePage = React.lazy(() => import('../../pages/Home/HomePage').then(m => ({ default: m.HomePage })));
const GalleryPage = React.lazy(() => import('../../pages/Gallery/GalleryPage').then(m => ({ default: m.GalleryPage })));
const UploadPage = React.lazy(() => import('../../pages/Upload/UploadPage').then(m => ({ default: m.UploadPage })));
const BookViewerPage = React.lazy(() => import('../../pages/BookViewer/BookViewerPage').then(m => ({ default: m.BookViewerPage })));
const SparkEditor = React.lazy(() => import('../../pages/Editor/SparkEditor').then(m => ({ default: m.SparkEditor })));
const Week2ComponentsTest = React.lazy(() => import('../../pages/Test/Week2ComponentsTest').then(m => ({ default: m.Week2ComponentsTest })));
const SuperSplatGalleryPage = React.lazy(() => import('../../pages/SuperSplat/SuperSplatGalleryPage').then(m => ({ default: m.SuperSplatGalleryPage })));
// ★ Showcase 双引擎渲染（独立分包，不影响首屏体积）
const ShowcasePage = React.lazy(() => import('../../showcase/pages/ShowcasePage').then(m => ({ default: m.ShowcasePage })));
// ★ 3D 模型标注编辑器：已迁移到插件化新架构 editor/AnnotationEditorApp（App.tsx 主路由直渲染），
//   不再经 LegacyPage 映射。旧 AnnotationEditorPage.tsx 已删除（死代码）。
// ★ SuperSplat 官方编辑器（iframe 嵌入，含模型库面板）
// 文件位于 src/web-frontend/src/admin/modules/settings/SplatEditorPage.tsx
// 当前文件位于 src/web-frontend/src/core/template/LegacyPage.tsx
// 正确路径：从 template/ 回退 2 层（../../）到达 src/，再进 admin/modules/settings/...
const SplatEditorPage = React.lazy(() => import('../../admin/modules/settings/SplatEditorPage').then(m => ({ default: m.default })));

// 页面组件映射表（page_component -> React Component）
const LEGACY_PAGE_MAP: Record<string, React.LazyExoticComponent<React.ComponentType<any>>> = {
  'home': HomePage,
  'gallery': GalleryPage,
  'upload': UploadPage,
  'spark-editor': SparkEditor,
  'splat-editor': SplatEditorPage,         // ★ 新增：官方 supersplat 编辑器（含模型库切换）
  'book': BookViewerPage,
  'week2-components-test': Week2ComponentsTest,
  'supersplat-gallery': SuperSplatGalleryPage,
  'showcase': ShowcasePage,
};

interface LegacyPageProps {
  /** nav_menu 中的 page_component 字段值 */
  pageComponent: string;
  /** 传递给页面的回调（与 App.tsx 中一致） */
  onNavigate?: (page: string) => void;
  /** 导航菜单数据（从中提取 config.gallery_layout 等） */
  navItem?: NavMenuItem;
}

/**
 * LegacyPage - 渲染遗留模式的页面组件
 *
 * 完全模拟 App.tsx 中的渲染逻辑：
 *   <main>{currentPage === 'home' && <HomePage onNavigate={handlePageChange} />}</main>
 *
 * 支持从 navItem 中提取 gallery_layout 并作为 layoutKey 传递给子组件。
 */
export const LegacyPage: React.FC<LegacyPageProps> = ({ pageComponent, onNavigate, navItem }) => {
  const t = getT();
  const Comp = LEGACY_PAGE_MAP[pageComponent];

  if (!Comp) {
    return (
      <div style={{ padding: '4rem', textAlign: 'center', color: 'rgba(255,255,255,0.5)' }}>
        <h2>{t.system.pageNotFound}</h2>
        <p>{t.system.componentIdentifier}: {pageComponent}</p>
        <p>{formatMessage(t.system.pageComponentMissing, { pageComponent })}</p>
      </div>
    );
  }

  // 兼容不同页面组件的 prop 签名
  // 各页面组件按需使用 onNavigate 或 onSuccess
  const config = (navItem?.config as Record<string, any>) || {};
  // ★ 菜单级引擎版本选配（OK 渲染引擎插件化方案 §3.9.6）：从 navItem.config.render_engine 读出
  const menuEngine = readMenuEngine(config);
  const commonProps = {
    onNavigate: onNavigate,
    onSuccess: onNavigate,
    // ★ 从 navItem.config 提取 gallery_layout → 作为 layoutKey 传给消费页面
    // 页面组件接收后调用 fetchGalleryLayouts() 按 key 取具体配置
    layoutKey: config.gallery_layout || undefined,
    // ★ 完整 config 透传：让页面组件能读取 show_model_switcher / model_switcher_side /
    //   card_height / show_poster / hover_load / hover_preview 等所有后台控制点
    //   兼容旧版只读 layoutKey 的页面（多余 prop 会被忽略）
    pageConfig: config,
    // ★ 菜单级引擎选配：页面组件调用 resolveViewer({ menuEngine }) 使菜单版本生效
    menuEngine,
  };

  return (
    <React.Suspense fallback={
        <div style={{ padding: '4rem', textAlign: 'center', color: 'rgba(255,255,255,0.3)' }}>
        {t.system.loading}
      </div>
    }>
    <ErrorBoundary>
      <Comp {...commonProps} />
    </ErrorBoundary>
    </React.Suspense>
  );
};

export default LegacyPage;
