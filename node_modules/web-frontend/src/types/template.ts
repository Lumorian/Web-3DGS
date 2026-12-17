/**
 * 官网模板系统类型定义
 * Website Template System TypeScript types
 */

// ===== 导航菜单 =====

export interface NavMenuItem {
  id: string;
  parent_id: string | null;
  /** 多语言标签 {"zh": "画廊", "en": "Gallery"} */
  label: Record<string, string>;
  /** emoji 或 iconify ID */
  icon: string | null;
  /** 前端路由路径 */
  route: string;
  page_title: string | null;

  /** 模板块ID（非空 = 模板模式，空 = 遗留组件模式） */
  template_id: string | null;
  /** 遗留组件标识 */
  page_component: string | null;

  sort_order: number;
  is_visible: boolean;
  auth_required: boolean;
  config: Record<string, unknown> | null;
  children: NavMenuItem[] | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface NavMenuListResponse {
  data: NavMenuItem[];
  total: number;
}

// ===== 菜单级引擎版本选配（OK 渲染引擎插件化方案 §3.9.6）=====
// NavMenuItem.config.render_engine 承载菜单级引擎版本选配，向后兼容（旧菜单无此字段）。
// ★ 字段保持 snake_case：渲染链路（templateService / resolveViewer / TemplateRenderer 等）用原生 fetch，
//   不经过 axios interceptor，数据是 snake_case。只有 AdminMenuManagement 用 axiosInstance（转 camel），
//   它在取值处用 as 断言 + 兼容处理（见该文件 openEdit）。
//   引擎类型用字符串，避免与 showcase 模块循环依赖；取值与后端 render_engines.engine_key 对齐。
export type NavEngineKey = string;
export interface NavEngineConfig {
  /** 引擎类型（spark/iframe/playcanvas...），与后端 render_engines.engine_key 对齐 */
  engine_key: NavEngineKey;
  /** 指定版本；缺省/null = 用后台全局 stable */
  version?: string;
  /** 显式 viewer 路径（相对路径 /app/...）；缺省由 resolveViewer 解析 */
  viewer_path?: string;
}

// ===== 模板定义 =====

export interface TemplateSection {
  id: string;
  width: 'full' | 'contained' | 'narrow';
  style?: Record<string, string>;
  /** 子元素：可直接是 slot key 或嵌套 section */
  children: string[];
  /** 网格配置（多列时） */
  grid?: { columns: number };
}

export interface LayoutConfig {
  grid?: {
    columns: number;
    gap: number;
    maxWidth: number | null;
  };
  sections: TemplateSection[];
}

export interface ThemeConfig {
  cssVariables?: Record<string, string>;
  fonts?: Record<string, string>;
}

export interface WebsiteTemplate {
  id: string;
  name: string;
  description: string | null;
  thumbnail_url: string | null;
  category: string;
  layout_type: string;
  status: string;
  version: string;
  is_default: boolean;
  layout_config: LayoutConfig;
  theme_config: ThemeConfig | null;
  meta_info: Record<string, unknown> | null;
  created_by: string;
  created_at: string | null;
  updated_at: string | null;
  /** 阶段 6：模板级渲染引擎轻量引用 {engine_key, version}（优先级低于菜单、高于全局 stable） */
  render_engine?: { engine_key: string; version?: string; viewer_path?: string } | null;
  slots?: TemplateSlot[] | null;
}

export interface TemplateListResponse {
  data: WebsiteTemplate[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

// ===== 模板插槽 =====

export interface DataSourceConfig {
  type: 'api' | 'static' | 'context';
  endpoint?: string;
  method?: string;
  params?: Record<string, unknown>;
  data?: unknown;
  key?: string;
}

export interface SlotComponentConfig {
  dataSource?: DataSourceConfig;
  props?: Record<string, unknown>;
  renderConfig?: Record<string, unknown>;
  filterConfig?: Record<string, unknown>;
}

export interface TemplateSlot {
  id: string;
  template_id: string;
  slot_key: string;
  component_type: string;
  sort_order: number;
  component_config: SlotComponentConfig;
  is_dynamic: boolean;
  created_at: string | null;
}

// ===== 注册组件 =====

export interface PropSchemaItem {
  key: string;
  type: 'boolean' | 'number' | 'string' | 'select' | 'color' | 'image' | 'richtext' | 'datasource' | 'renderConfig' | 'array' | 'object';
  label: string;
  default?: unknown;
  min?: number;
  max?: number;
  options?: Array<{ value: string; label: string }>;
}

export interface RegisteredComponent {
  id: string;
  component_type: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  category: string;
  prop_schema: {
    props: PropSchemaItem[];
  };
  is_builtin: boolean;
  is_active: boolean;
  created_at: string | null;
}

export interface ComponentListResponse {
  data: RegisteredComponent[];
  total: number;
}

// ===== 页面上下文（渲染时传递） =====

export interface PageContext {
  route: string;
  params: Record<string, string>;
  query: Record<string, string>;
  language: string;
  user: unknown | null;
  /** 阶段 6：模板级渲染引擎（来自 website_templates.render_engine），供 slot 组件调用 resolveViewer 时透传 */
  templateEngine?: NavEngineConfig | null;
}

// ===== ARenderProps：模板组件统一 Props =====

export interface TemplateComponentProps {
  config: SlotComponentConfig;
  context: PageContext;
  templateScope?: Record<string, unknown>;
}
