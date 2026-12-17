/**
 * HudPanel - 玻璃质感悬浮看板卡片（数字孪生看板基础组件）
 *
 * 设计：与后台浅色后台一致的玻璃拟态（backdrop-filter 毛玻璃），
 * 可作为「看板插件」的基础载体——后续每个 HudChartCard / HudMetricCard
 * 都基于此扩展（满足「组件化、易扩展」）。
 *
 * 纯展示组件，无外部依赖，可独立复用。
 *
 * @date 2026-08-23
 */
import React from 'react';

export interface HudRow {
  label: string;
  value: string | number;
  unit?: string;
}

export interface HudPanelProps {
  title: string;
  rows: HudRow[];
  /** 主题强调色（左侧色条 + 数值高亮） */
  accent?: string;
}

const HudPanel: React.FC<HudPanelProps> = ({ title, rows, accent = '#667eea' }) => {
  return (
    <div
      style={{
        background: 'rgba(18,20,32,0.72)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: 12,
        padding: 14,
        color: '#e8eaf2',
        boxShadow: '0 8px 32px rgba(0,0,0,0.45)',
        fontFamily: 'system-ui, -apple-system, "PingFang SC", sans-serif',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <span style={{ width: 4, height: 14, background: accent, borderRadius: 2 }} />
        <span style={{ fontSize: 13, fontWeight: 600, letterSpacing: 0.5 }}>{title}</span>
      </div>
      <div style={{ display: 'grid', gap: 8 }}>
        {rows.map((r, i) => (
          <div
            key={i}
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: 12 }}
          >
            <span style={{ opacity: 0.7 }}>{r.label}</span>
            <span style={{ fontSize: 16, fontWeight: 600, color: accent }}>
              {r.value}
              {r.unit ? (
                <span style={{ fontSize: 11, opacity: 0.7, marginLeft: 2 }}>{r.unit}</span>
              ) : null}
            </span>
          </div>
        ))}
        {rows.length === 0 && (
          <div style={{ opacity: 0.5, fontSize: 12 }}>暂无数据</div>
        )}
      </div>
    </div>
  );
};

export default HudPanel;
