/**
 * dashboardTemplates - 看板模板（Phase 7 · 模板化）
 *
 * ★ 看板布局 = { panelTypes(已注册面板序列), datasetId(数据源数据集) }，可存为模板一键套用。
 *   预设 3 套（设备监测/访客趋势/维保情况），也可保存自定义模板到 localStorage。
 * ★ 面板类型来自 dashboardPanels 注册表（插件化）；数据集来自 datasetRegistry。
 */
export interface DashboardLayout {
  id: string;
  name: string;
  panelTypes: string[];
  datasetId?: string;
  /** ★ 自定义面板：用户粘贴的 ECharts option（JSON）→ 渲染为「自由代码」面板（可自由编辑代码） */
  customOption?: Record<string, any>;
}

const KEY = 'dsh-dashboard-templates';

export const PRESET_LAYOUTS: DashboardLayout[] = [
  { id: 'preset-device', name: '设备监测', panelTypes: ['line', 'donut', 'gauge', 'bar'], datasetId: 'device-monitor' },
  { id: 'preset-visitor', name: '访客趋势', panelTypes: ['line', 'bar'], datasetId: 'visitor-flow' },
  { id: 'preset-maint', name: '维保情况', panelTypes: ['bar', 'gauge'], datasetId: 'maintenance' },
];

/** localStorage 读用户模板（不含预设） */
export function loadUserTemplates(): DashboardLayout[] {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as DashboardLayout[]) : [];
  } catch {
    return [];
  }
}

export function saveUserTemplate(layout: DashboardLayout): void {
  try {
    const list = loadUserTemplates().filter((l) => l.id !== layout.id);
    list.push(layout);
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

/** 全部可套用模板 = 预设 + 用户 */
export function listLayouts(): DashboardLayout[] {
  return [...PRESET_LAYOUTS, ...loadUserTemplates()];
}

export function getLayout(id: string | undefined): DashboardLayout | undefined {
  return listLayouts().find((l) => l.id === id);
}
