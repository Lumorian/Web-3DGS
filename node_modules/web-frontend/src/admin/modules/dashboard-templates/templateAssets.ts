/**
 * 看板模板资产加载器
 * Dashboard Template Asset Loader
 *
 * 把 backend/static/dashboard-templates/<folder>/ 下的三件套
 * (manifest.json / theme.json / layout.json) 组装成编辑器可用的资产结构。
 *
 * 设计文档对应：DSH-EChart-动态数据看板设计-v1.0.md 的 L1 图层/版式树。
 * 注意：模板资源通过 /app 静态挂载访问（dev 下经 vite 代理到后端 8000）。
 */
import { DASHBOARD_TEMPLATES, type DashboardTemplate } from './dashboardTemplates';

/** 按 id 查找模板清单（dashboardTemplates.ts 提供） */
function getTemplateById(templateId: string): DashboardTemplate | undefined {
  return DASHBOARD_TEMPLATES.find((t) => t.id === templateId);
}

/** 看板区块类型 */
export type DashboardBlockType =
  | 'header'
  | 'number'
  | 'chart'
  | 'list'
  | 'map'
  | 'text';

/**
 * ★ 看板区块数据绑定：把 3D 标注/场景选中对象 与 看板 联动（数字孪生动态数据核心）。
 * 与标注编辑器的 binding 同构，但独立于 annotation 内核（避免 admin→annotation 耦合）。
 * fields 为「槽位显示名 → 数据源 JSON 字段路径」的映射。
 */
export interface DashboardBinding {
  /** 数据源类型 */
  source: 'mock' | 'rest' | 'ws';
  /** 数据接口地址（rest/ws 用；mock 可省略） */
  endpoint?: string;
  /** 字段映射表：数据源 JSON 路径 → 看板 slot 显示名 */
  fields: Record<string, string>;
  /** 是否启用轮询（默认 5s；true 且 source 支持时定时刷新） */
  live?: boolean;
}

/** chart / map 区块的可视化子类型 */
export type DashboardChartType =
  | 'line'
  | 'bar'
  | 'pie'
  | 'radar'
  | 'map'
  | 'gauge';

/** 单个可编辑区块（绝对定位的版式树节点） */
export interface DashboardBlock {
  id: string;
  type: DashboardBlockType;
  /** 画布坐标 (px, 基于 canvas.width/height) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 区块标题（header/panel 类通用） */
  title?: string;
  /** number 类型：主数值与单位 */
  value?: string;
  unit?: string;
  /** list 类型：列表项 */
  lines?: string[];
  /** chart / map 类型：可视化子类型，未指定时按标题关键词推断 */
  chartType?: DashboardChartType;
  /** chart / map 类型：示例数据（未指定时组件自动生成） */
  data?: number[];
  /** 区块级样式覆盖（可选） */
  bg?: string;
  border?: string;
  /**
   * ★ 数据绑定：该区块动态拉取的数据源（数字孪生看板核心）。
   * 未设置时回退到内置示例数据（静态模板现状）。
   */
  binding?: DashboardBinding;
}

/** 主题（配色/字体），来自 theme.json */
export interface DashboardTheme {
  canvasBg: string;
  panelBg: string;
  panelBorder: string;
  titleColor: string;
  textColor: string;
  subTextColor: string;
  accent: string;
  numberColor: string;
  fontFamily: string;
}

/** manifest.json */
export interface DashboardManifest {
  id: string;
  name: string;
  description?: string;
  folder: string;
  poster?: string;
  canvas: { width: number; height: number };
  createdAt?: string;
}

/** 完整资产 */
export interface DashboardAsset {
  manifest: DashboardManifest;
  theme: DashboardTheme;
  blocks: DashboardBlock[];
}

/** 默认主题（与 001 资产一致，保证未资产化模板也有像样外观） */
const DEFAULT_THEME: DashboardTheme = {
  canvasBg: 'radial-gradient(circle at 50% 0%, #0e3a6b 0%, #061a36 70%)',
  panelBg: 'rgba(11, 40, 78, 0.55)',
  panelBorder: '1px solid rgba(64, 158, 255, 0.35)',
  titleColor: '#8fd3ff',
  textColor: '#d6ecff',
  subTextColor: 'rgba(214, 236, 255, 0.6)',
  accent: '#36cfc9',
  numberColor: '#ffd666',
  fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
};

/** 单个 JSON 拉取：失败返回 null（不抛错，交由上层回退） */
async function fetchJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    return (await r.json()) as T;
  } catch {
    return null;
  }
}

/**
 * 加载指定模板 id 的资产
 * @param templateId 例如 'tpl-001'
 *
 * 说明：仅部分模板已完成「资产化」三件套（manifest/theme/layout.json）。
 * 若模板目录尚未生成三件套，这里会回退到默认资产（标题栏 + 提示块），
 * 保证编辑器始终能打开，而不是整页报错/空白（避免「点击编辑没反应」）。
 */
export async function loadDashboardAsset(templateId: string): Promise<DashboardAsset> {
  const tpl = getTemplateById(templateId);
  if (!tpl) {
    throw new Error(`未找到模板 ${templateId}（请检查 dashboardTemplates.ts 清单）`);
  }
  // folder 含空格，必须编码
  const base = `/app/dashboard-templates/${encodeURIComponent(tpl.folder)}`;
  const [manifest, theme, layout] = await Promise.all([
    fetchJson<DashboardManifest>(`${base}/manifest.json`),
    fetchJson<DashboardTheme>(`${base}/theme.json`),
    fetchJson<{ blocks: DashboardBlock[] }>(`${base}/layout.json`),
  ]);

  // 回退：清单缺失时就地合成（保证 id/name/canvas 完整，编辑器可用）
  const safeManifest: DashboardManifest =
    manifest ?? {
      id: tpl.id,
      name: tpl.name,
      description: tpl.description,
      folder: tpl.folder,
      poster: tpl.poster,
      canvas: { width: 1920, height: 1080 },
    };

  const safeTheme: DashboardTheme = theme ?? DEFAULT_THEME;

  const safeBlocks: DashboardBlock[] =
    layout?.blocks && layout.blocks.length
      ? layout.blocks
      : [
          { id: 'hdr', type: 'header', x: 0, y: 0, w: safeManifest.canvas.width, h: 92, title: safeManifest.name },
          {
            id: 'hint',
            type: 'chart',
            x: 24,
            y: 112,
            w: safeManifest.canvas.width - 48,
            h: safeManifest.canvas.height - 136,
            title: '待资产化版式',
          },
        ];

  return { manifest: safeManifest, theme: safeTheme, blocks: safeBlocks };
}

/** localStorage 持久化的编辑覆盖（按模板 id 隔离） */
export const dashboardEditStorageKey = (templateId: string) => `dsh-edit-${templateId}`;

export function loadDashboardEdits(templateId: string): DashboardBlock[] | null {
  try {
    const raw = localStorage.getItem(dashboardEditStorageKey(templateId));
    return raw ? (JSON.parse(raw) as DashboardBlock[]) : null;
  } catch {
    return null;
  }
}

export function saveDashboardEdits(templateId: string, blocks: DashboardBlock[]): void {
  try {
    localStorage.setItem(dashboardEditStorageKey(templateId), JSON.stringify(blocks));
  } catch {
    /* 容量超限等静默失败 */
  }
}
