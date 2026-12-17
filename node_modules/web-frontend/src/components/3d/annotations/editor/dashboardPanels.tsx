/**
 * dashboardPanels - 看板面板插件注册表（Phase 7 · 插件化）
 *
 * ★ 大屏每个图表面板（折线/柱状/环图/仪表盘…）= 注册的插件：registerHudPanel({ type, labelZh, labelEn, buildOption })
 *   → BigScreenHud 自动渲染。新增图表类型=加一个注册，可自由扩展。
 * ★ buildOption(data, isZh) 只负责"一份数据 → ECharts option"。
 */
import * as echarts from 'echarts';
import type { EChartsCoreOption } from 'echarts';

export interface HudPanelDef {
  type: string;
  labelZh: string;
  labelEn: string;
  buildOption(data: number[], isZh: boolean): EChartsCoreOption | null;
}

const registry = new Map<string, HudPanelDef>();

export function registerHudPanel(p: HudPanelDef): void {
  registry.set(p.type, p);
}
export function getHudPanel(type: string): HudPanelDef | undefined {
  return registry.get(type);
}
export function listHudPanels(): HudPanelDef[] {
  return Array.from(registry.values());
}

/* ============ 内置面板插件 ============ */

const linePanel: HudPanelDef = {
  type: 'line', labelZh: '趋势', labelEn: 'Trend',
  buildOption(data) {
    return {
      backgroundColor: 'transparent', tooltip: { trigger: 'axis' },
      grid: { left: 8, right: 8, top: 24, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: ['3/19', '3/20', '3/21', '3/22', '3/23', '3/24', '3/25'].slice(0, data.length), axisLabel: { color: '#8fa3cc', fontSize: 10 }, axisLine: { lineStyle: { color: '#8fa3cc' } } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: 'rgba(64,158,255,0.15)' } }, axisLabel: { color: '#8fa3cc', fontSize: 10 } },
      series: [{ type: 'line', smooth: true, symbol: 'none', lineStyle: { color: '#36cfc9', width: 2 }, areaStyle: { color: new (echarts as any).graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: 'rgba(54,207,201,0.5)' }, { offset: 1, color: 'rgba(54,207,201,0.05)' }]) }, data }],
    };
  },
};

const barPanel: HudPanelDef = {
  type: 'bar', labelZh: '柱状', labelEn: 'Bar',
  buildOption(data) {
    return {
      backgroundColor: 'transparent', tooltip: { trigger: 'item' },
      grid: { left: 8, right: 8, top: 16, bottom: 8, containLabel: true },
      xAxis: { type: 'category', data: data.map((_, i) => `项${i + 1}`), axisLabel: { color: '#8fa3cc', fontSize: 10 }, axisLine: { lineStyle: { color: '#8fa3cc' } } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: 'rgba(64,158,255,0.15)' } }, axisLabel: { color: '#8fa3cc', fontSize: 10 } },
      series: [{ type: 'bar', itemStyle: { color: new (echarts as any).graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: '#4f8cff' }, { offset: 1, color: 'rgba(79,140,255,0.4)' }]), borderRadius: [3, 3, 0, 0] }, data }],
    };
  },
};

const donutPanel: HudPanelDef = {
  type: 'donut', labelZh: '占比', labelEn: 'Donut',
  buildOption(data) {
    return {
      backgroundColor: 'transparent', tooltip: { trigger: 'item' },
      series: [{ type: 'pie', radius: ['42%', '68%'], center: ['50%', '55%'], itemStyle: { borderRadius: 4, borderColor: '#061a36', borderWidth: 2 }, label: { color: '#8fa3cc', fontSize: 10 }, data: [{ value: data[0] ?? 60, name: '正常' }, { value: data[1] ?? 25, name: '异常' }, { value: data[2] ?? 15, name: '维护' }] }],
    };
  },
};

const gaugePanel: HudPanelDef = {
  type: 'gauge', labelZh: '仪表', labelEn: 'Gauge',
  buildOption(data) {
    return {
      backgroundColor: 'transparent',
      series: [{ type: 'gauge', startAngle: 200, endAngle: -20, min: 0, max: 100, progress: { show: true, width: 10 }, pointer: { show: false }, axisLine: { lineStyle: { width: 10, color: [[1, 'rgba(64,158,255,0.15)']] } }, axisLabel: { color: '#8fa3cc', fontSize: 9 }, splitLine: { show: false }, axisTick: { show: false }, detail: { fontSize: 20, color: '#36cfc9', offsetCenter: [0, '20%'], formatter: '{value}' }, data: [{ value: Math.round(data[0] ?? 80) }] }],
    };
  },
};

// 内置注册
registerHudPanel(linePanel);
registerHudPanel(barPanel);
registerHudPanel(donutPanel);
registerHudPanel(gaugePanel);
