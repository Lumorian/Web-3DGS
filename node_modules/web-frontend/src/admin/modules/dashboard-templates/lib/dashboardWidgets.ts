/**
 * dashboardWidgets - 看板图表/组件插件注册表（plugin-ization 核心）
 *
 * ★ 设计：把 ChartBlock 里写死的 switch(type) 改为「按类型注册的 widget 插件」。
 *   新增一种可视化（如 3D 柱 / 地图 / 桑基图 / 表格）= registerDashboardWidget 注册，
 *   ChartBlock / 编辑器零改动；类型缺省时回退内置 bar。
 *
 * ★ 每个 widget 只负责「把一个区块 + 一组数值 → ECharts option」，数据绑定由
 *   dashboardBinding 层负责，与视觉解耦。
 *
 * @date 2026-08-25（看板插件化 · 组件层）
 */
import * as echarts from 'echarts';
import type { EChartsCoreOption } from 'echarts';
import type { DashboardBlock, DashboardChartType, DashboardTheme } from '../templateAssets';

/** widget 插件契约 */
export interface DashboardWidget {
  /** 注册到哪种可视化类型 */
  type: DashboardChartType;
  /** 展示名（右侧「图表类型」下拉用） */
  label: string;
  /**
   * 构建 ECharts option；返回 null 表示该类型不由 ECharts 渲染（如 map 需 GeoJSON），
   * 由渲染端回退到自定义占位。
   */
  buildOption(block: DashboardBlock, data: number[], theme: DashboardTheme): EChartsCoreOption | null;
}

const registry = new Map<string, DashboardWidget>();

/** 注册一个 widget（同类型重复注册后者覆盖） */
export function registerDashboardWidget(w: DashboardWidget): void {
  registry.set(w.type, w);
}

/** 注销某类型（回到内置 bar 回退） */
export function unregisterDashboardWidget(type: DashboardChartType): void {
  registry.delete(type);
}

/** 取某类型 widget；无则返回 undefined（渲染端回退 bar） */
export function getDashboardWidget(type: DashboardChartType | undefined): DashboardWidget | undefined {
  if (type) return registry.get(type);
  return undefined;
}

/** 便捷构建：取 widget 并调 buildOption */
export function buildWidgetOption(
  type: DashboardChartType | undefined,
  block: DashboardBlock,
  data: number[],
  theme: DashboardTheme,
): EChartsCoreOption | null {
  const w = getDashboardWidget(type);
  if (!w) return null;
  return w.buildOption(block, data, theme);
}

/** 已注册的所有类型（供「图表类型」下拉生成选项） */
export function listDashboardWidgets(): DashboardWidget[] {
  return Array.from(registry.values());
}

/** echarts 渐变构造器（跨版本安全） */
function linearGradient(x0: number, y0: number, x1: number, y1: number, stops: [number, string][]): unknown {
  return new (echarts as any).graphic.LinearGradient(x0, y0, x1, y1, stops);
}

/* ============ 内置 widgets：line / bar / pie / radar / gauge / map ============ */

const CATEGORIES = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

const lineWidget: DashboardWidget = {
  type: 'line',
  label: '折线图',
  buildOption(block, data, theme) {
    const accent = theme.accent;
    const sub = theme.subTextColor;
    return {
      backgroundColor: 'transparent',
      grid: { left: 10, right: 10, top: 30, bottom: 20, containLabel: true },
      tooltip: { trigger: 'axis' },
      xAxis: {
        type: 'category',
        data: CATEGORIES.slice(0, data.length),
        axisLine: { lineStyle: { color: sub } },
        axisLabel: { color: sub, fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(64,158,255,0.12)' } },
        axisLabel: { color: sub, fontSize: 10 },
      },
      series: [
        {
          name: block.title ?? '',
          type: 'line',
          smooth: true,
          symbol: 'none',
          lineStyle: { color: accent, width: 2 },
          areaStyle: { color: linearGradient(0, 0, 0, 1, [[0, accent + '80'], [1, accent + '05']]) },
          data,
        },
      ],
    };
  },
};

const barWidget: DashboardWidget = {
  type: 'bar',
  label: '柱状图',
  buildOption(block, data, theme) {
    const accent = theme.accent;
    const sub = theme.subTextColor;
    const cats = data.map((_, i) => `Item${i + 1}`);
    return {
      backgroundColor: 'transparent',
      grid: { left: 10, right: 10, top: 20, bottom: 20, containLabel: true },
      tooltip: { trigger: 'item' },
      xAxis: {
        type: 'category',
        data: cats,
        axisLine: { lineStyle: { color: sub } },
        axisLabel: { color: sub, fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: 'rgba(64,158,255,0.12)' } },
        axisLabel: { color: sub, fontSize: 10 },
      },
      series: [
        {
          name: block.title ?? '',
          type: 'bar',
          itemStyle: {
            color: linearGradient(0, 0, 0, 1, [[0, accent], [1, accent + '60']]),
            borderRadius: [3, 3, 0, 0],
          },
          data,
        },
      ],
    };
  },
};

const pieWidget: DashboardWidget = {
  type: 'pie',
  label: '饼图',
  buildOption(block, data, theme) {
    const text = theme.textColor;
    const sub = theme.subTextColor;
    const names = ['线上', '线下', '渠道A', '渠道B', '其它'];
    const pieData = data.slice(0, 5).map((v, i) => ({ value: v, name: names[i] || `项${i + 1}` }));
    return {
      backgroundColor: 'transparent',
      tooltip: { trigger: 'item' },
      legend: { show: false },
      series: [
        {
          name: block.title ?? '',
          type: 'pie',
          radius: ['40%', '65%'],
          center: ['50%', '55%'],
          itemStyle: { borderRadius: 4, borderColor: '#0a1a30', borderWidth: 2 },
          label: { color: text, fontSize: 10 },
          labelLine: { lineStyle: { color: sub } },
          data: pieData,
        },
      ],
    };
  },
};

const radarWidget: DashboardWidget = {
  type: 'radar',
  label: '雷达图',
  buildOption(block, data, theme) {
    const accent = theme.accent;
    const sub = theme.subTextColor;
    const indicators = [
      { name: '活跃度', max: 100 },
      { name: '留存', max: 100 },
      { name: '转化', max: 100 },
      { name: '客单价', max: 100 },
      { name: '满意度', max: 100 },
    ];
    return {
      backgroundColor: 'transparent',
      tooltip: {},
      radar: {
        indicator: indicators,
        axisName: { color: sub, fontSize: 10 },
        splitArea: { areaStyle: { color: ['rgba(64,158,255,0.05)', 'rgba(64,158,255,0.1)'] } },
        axisLine: { lineStyle: { color: sub } },
        splitLine: { lineStyle: { color: sub } },
      },
      series: [
        {
          name: block.title ?? '',
          type: 'radar',
          lineStyle: { color: accent, width: 2 },
          areaStyle: { color: accent + '40' },
          data: [{ value: data.slice(0, 5), name: block.title ?? '' }],
        },
      ],
    };
  },
};

const gaugeWidget: DashboardWidget = {
  type: 'gauge',
  label: '仪表盘',
  buildOption(_block, data, theme) {
    const number = theme.numberColor;
    const sub = theme.subTextColor;
    return {
      backgroundColor: 'transparent',
      series: [
        {
          type: 'gauge',
          startAngle: 200,
          endAngle: -20,
          min: 0,
          max: 100,
          splitNumber: 10,
          itemStyle: { color: number },
          progress: { show: true, width: 12 },
          pointer: { show: false },
          axisLine: { lineStyle: { width: 12, color: [[1, 'rgba(64,158,255,0.15)']] } },
          axisTick: { show: false },
          splitLine: { length: 8, lineStyle: { width: 2, color: sub } },
          axisLabel: { distance: 14, color: sub, fontSize: 10 },
          title: { show: false },
          detail: {
            valueAnimation: true,
            fontSize: 22,
            color: number,
            offsetCenter: [0, '20%'],
            formatter: '{value}',
          },
          data: [{ value: Math.round(data[0] ?? 72) }],
        },
      ],
    };
  },
};

const mapWidget: DashboardWidget = {
  type: 'map',
  label: '地图（需 GeoJSON）',
  buildOption(_block, _data, _theme): EChartsCoreOption | null {
    // ★ Phase 2：传入 block.geoData 渲染分级设色地图。当前返回 null → 渲染端占位。
    return null;
  },
};

// 内置注册
registerDashboardWidget(lineWidget);
registerDashboardWidget(barWidget);
registerDashboardWidget(pieWidget);
registerDashboardWidget(radarWidget);
registerDashboardWidget(gaugeWidget);
registerDashboardWidget(mapWidget);
