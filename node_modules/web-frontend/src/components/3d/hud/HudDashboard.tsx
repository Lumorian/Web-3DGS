/**
 * HudDashboard - 园区总览看板（PH3-B：复用后台 dashboard-templates 看板库）
 *
 * 设计要点（守「不影响其他界面」硬约束）：
 *   1. **只读复用** `admin/modules/dashboard-templates` 的：
 *      - `DashboardBlock` / `DashboardTheme` 资产模型（templateAssets.ts）
 *      - `ChartBlock` ECharts 图表组件（components/ChartBlock.tsx，已支持 line/bar/pie/radar/gauge）
 *      本文件不改动该模块任何代码，仅消费其导出。
 *   2. 本组件负责「把看板卡按玻璃浮层布局渲染到 3D 大屏右侧」，与 dashboard-templates
 *      的「编辑器画布坐标系」解耦（我们用自己的浮层流布局，不套用它的 px 绝对定位）。
 *   3. 数据：MVP 用确定性 seed（ChartBlock 默认行为）+ 示例 number/list；
 *      后续 PH3-C 把选中标注的 binding 数据喂给对应 card（见 # 接缝 注释）。
 *
 * @date 2026-08-23
 */
import React from 'react';
import type { DashboardBlock, DashboardTheme } from '../../../admin/modules/dashboard-templates/templateAssets';
import ChartBlock from '../../../admin/modules/dashboard-templates/components/ChartBlock';

/** 玻璃质感主题（暗色，匹配 3D 场景；与 templateAssets.DEFAULT_THEME 同源字段） */
const PARK_THEME: DashboardTheme = {
  canvasBg: 'transparent',
  panelBg: 'rgba(18,20,32,0.72)',
  panelBorder: '1px solid rgba(255,255,255,0.12)',
  titleColor: '#8fd3ff',
  textColor: '#e8eaf2',
  subTextColor: 'rgba(232,234,242,0.6)',
  accent: '#36cfc9',
  numberColor: '#ffd666',
  fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
};

const cardBase: React.CSSProperties = {
  background: 'rgba(18,20,32,0.72)',
  backdropFilter: 'blur(12px)',
  WebkitBackdropFilter: 'blur(12px)',
  border: '1px solid rgba(255,255,255,0.12)',
  borderRadius: 12,
  marginBottom: 10,
  overflow: 'hidden',
  boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
  color: '#e8eaf2',
};

/**
 * 园区总览版式（MVP：5 卡）。
 * # 接缝：后续可由后台 dashboard-templates 「绑定配置 Tab」下发的 layout.json 替代，
 * 实现「后台编辑 → 前端总览卡联动」的完整闭环（PH3-E）。
 */
const PARK_BLOCKS: DashboardBlock[] = [
  { id: 'hdr', type: 'header', x: 0, y: 0, w: 320, h: 40, title: '园区数字孪生总览' },
  { id: 'flow', type: 'chart', chartType: 'line', x: 0, y: 48, w: 320, h: 150, title: '人流量趋势' },
  { id: 'pie', type: 'chart', chartType: 'pie', x: 0, y: 196, w: 320, h: 150, title: '产业占比' },
  { id: 'pop', type: 'number', x: 0, y: 344, w: 320, h: 64, title: '在园人数', value: '1280', unit: '人' },
  {
    id: 'alarm',
    type: 'list',
    x: 0,
    y: 416,
    w: 320,
    h: 120,
    title: '实时告警',
    lines: ['G1 厂房 温度偏高 32.5℃', 'G2 仓库 库存预警 75件', 'F1 入口 人流超限'],
  },
];

const HudDashboard: React.FC = () => {
  return (
    <div style={{ width: '100%', maxHeight: 'calc(100vh - 24px)', overflowY: 'auto', paddingRight: 2 }}>
      {PARK_BLOCKS.map((b) => (
        <div key={b.id} style={{ ...cardBase, ...(b.bg ? { background: b.bg } : null) }}>
          {renderBlock(b)}
        </div>
      ))}
    </div>
  );
};

/** 按 block.type 渲染对应卡（chart → 复用 ChartBlock；number/list/header → 轻量玻璃卡） */
function renderBlock(b: DashboardBlock) {
  switch (b.type) {
    case 'header':
      return (
        <div
          style={{
            padding: '10px 14px',
            fontSize: 14,
            fontWeight: 600,
            letterSpacing: 0.5,
            borderLeft: `4px solid ${PARK_THEME.accent}`,
          }}
        >
          {b.title}
        </div>
      );

    case 'chart':
      return (
        <div style={{ padding: '8px 10px 10px' }}>
          <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 4, paddingLeft: 4 }}>{b.title}</div>
          {/* ChartBlock 用 100%×100% 填满父容器，这里给定明确高度 */}
          <div style={{ height: (b.h || 150) - 36 }}>
            <ChartBlock block={b} theme={PARK_THEME} mode="preview" />
          </div>
        </div>
      );

    case 'number':
      return (
        <div
          style={{
            padding: '10px 14px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
          }}
        >
          <span style={{ fontSize: 12, opacity: 0.75 }}>{b.title}</span>
          <span style={{ fontSize: 22, fontWeight: 700, color: PARK_THEME.numberColor }}>
            {b.value}
            {b.unit ? <span style={{ fontSize: 12, marginLeft: 2, opacity: 0.7 }}>{b.unit}</span> : null}
          </span>
        </div>
      );

    case 'list':
      return (
        <div style={{ padding: '8px 14px 12px' }}>
          <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 6 }}>{b.title}</div>
          <div style={{ display: 'grid', gap: 5 }}>
            {(b.lines || []).map((ln: string, i: number) => (
              <div
                key={i}
                style={{
                  fontSize: 11,
                  opacity: 0.85,
                  paddingLeft: 8,
                  borderLeft: `2px solid ${PARK_THEME.accent}`,
                }}
              >
                {ln}
              </div>
            ))}
          </div>
        </div>
      );

    default:
      return null;
  }
}

export default HudDashboard;
