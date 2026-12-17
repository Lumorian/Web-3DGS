/**
 * screenLayout - 数据屏布局模型 + 模板注册表（数字孪生大屏 · 真实融入 3D 模型）
 *
 * ★ ScreenLayout = 若干【面板】的相对位置与尺寸，可整体作为【数据屏模板】。
 *   - 单个面板也是布局(1 面板)：数据看板里的单面板可独立拖到画布。
 *   - 完整数据屏 = 多面板预排布局：整块拖到画布，内部每块也可编辑。
 * ★ 布局/模板可被【标注】承载 → 锚到 3D 世界坐标点（跟随投影，真实融入模型）。
 * ★ 数据源：每个面板可带 datasetId（复用 datasetRegistry/binding → mock/rest/ws）。
 */
export interface ScreenPanelItem {
  id: string;
  type: string;          // dashboardPanels 注册类型（line/bar/donut/gauge…）
  x: number; y: number;  // 相对布局(百分比 0-100)
  w: number; h: number;  // 相对布局(百分比 0-100)
  title?: string;
  datasetId?: string;
}
export interface ScreenLayout {
  id: string;
  name: string;
  panels: ScreenPanelItem[];
  /** 整体数据集（面板缺省继承） */
  datasetId?: string;
}

const registry = new Map<string, ScreenLayout>();

export function registerScreenLayout(l: ScreenLayout): void {
  registry.set(l.id, l);
}
export function getScreenLayout(id: string | undefined): ScreenLayout | undefined {
  return id ? registry.get(id) : undefined;
}
export function listScreenLayouts(): ScreenLayout[] {
  return Array.from(registry.values());
}

/** 单面板布局（数据看板里单独拖） */
export function singlePanelLayout(type: string, title?: string, datasetId?: string): ScreenLayout {
  return { id: `single-${type}`, name: title || type, datasetId, panels: [{ id: 's1', type, x: 0, y: 0, w: 100, h: 100, title, datasetId }] };
}

/* ============ 内置数据屏模板（预排大屏，可整块拖到画布） ============ */
registerScreenLayout({
  id: 'twin-a', name: '设备数据大屏', datasetId: 'device-monitor',
  panels: [
    { id: 'a1', type: 'gauge', x: 0, y: 0, w: 25, h: 50, title: '实时监控', datasetId: 'device-monitor' },
    { id: 'a2', type: 'donut', x: 25, y: 0, w: 25, h: 50, title: '监控概况', datasetId: 'device-monitor' },
    { id: 'a3', type: 'line', x: 50, y: 0, w: 50, h: 33, title: '告警趋势', datasetId: 'device-monitor' },
    { id: 'a4', type: 'bar', x: 50, y: 33, w: 50, h: 33, title: '柱状分布', datasetId: 'device-monitor' },
    { id: 'a5', type: 'donut', x: 0, y: 50, w: 50, h: 24, title: '状态占比' },
  ],
});
registerScreenLayout({
  id: 'twin-b', name: '维保数据大屏', datasetId: 'maintenance',
  panels: [
    { id: 'b1', type: 'line', x: 0, y: 0, w: 33, h: 50, title: '维保工单趋势' },
    { id: 'b2', type: 'bar', x: 33, y: 0, w: 33, h: 50, title: '维保情况分析' },
    { id: 'b3', type: 'gauge', x: 66, y: 0, w: 34, h: 50, title: '达成率' },
    { id: 'b4', type: 'donut', x: 0, y: 50, w: 50, h: 25, title: '异常占比' },
    { id: 'b5', type: 'bar', x: 50, y: 50, w: 50, h: 25, title: '到期分布' },
  ],
});
registerScreenLayout({
  id: 'twin-c', name: '访客数据大屏', datasetId: 'visitor-flow',
  panels: [
    { id: 'c1', type: 'line', x: 0, y: 0, w: 50, h: 50, title: '访客趋势' },
    { id: 'c2', type: 'bar', x: 50, y: 0, w: 50, h: 50, title: '车流量' },
    { id: 'c3', type: 'gauge', x: 0, y: 50, w: 50, h: 50, title: '入楼率' },
  ],
});
