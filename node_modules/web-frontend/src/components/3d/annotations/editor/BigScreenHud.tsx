/**
 * BigScreenHud - 智能数据看板 · 平面大屏 HUD（Phase 7 · 数据源驱动 + 插件化 + 模板化）
 *
 * ★ 数据源驱动：useBindingData（mock/rest/ws 轮询）。
 * ★ 图表面板 = dashboardPanels 注册插件；看板布局 = dashboardTemplates(面板序列 + 数据集) 模板。
 * ★ 顶部模板条：选模板套用 / 存为模板。
 */
import React, { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts';
import { useBindingData } from '../binding';
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';
import { listHudPanels, getHudPanel, type HudPanelDef } from './dashboardPanels';
import { listLayouts, getLayout, saveUserTemplate, type DashboardLayout } from '../dashboardTemplates';
import { getDataset, datasetToBinding } from '../dataset/datasetRegistry';

const PANEL_BG = 'rgba(11,40,78,0.5)';
const PANEL_BORDER = '1px solid rgba(64,158,255,0.3)';

function useChart(ref: React.RefObject<HTMLDivElement>, option: echarts.EChartsCoreOption | null) {
  useEffect(() => {
    if (!ref.current || !option) return;
    const inst = echarts.getInstanceByDom(ref.current) || echarts.init(ref.current);
    inst.setOption(option, true);
    const onResize = () => inst.resize();
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); };
  }, [ref, option]);
}

const PanelChart: React.FC<{ def: HudPanelDef; data: number[]; isZh: boolean }> = ({ def, data, isZh }) => {
  const ref = useRef<HTMLDivElement>(null);
  // ★ 用 useMemo 缓存 option：仅 data/def/isZh 变化才重建，避免每次父渲染都重建图表 → 减少渲染风暴
  const option = React.useMemo(() => def.buildOption(data, isZh), [def, data, isZh]);
  useChart(ref, option);
  return (
    <div style={{ background: PANEL_BG, border: PANEL_BORDER, borderRadius: 8, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderBottom: '1px solid rgba(64,158,255,0.2)', color: '#8fd3ff', fontSize: 13, fontWeight: 600 }}>
        <span style={{ width: 4, height: 14, background: '#36cfc9', borderRadius: 2, display: 'inline-block' }} />
        {isZh ? def.labelZh : def.labelEn}
      </div>
      <div ref={ref} style={{ flex: 1, minHeight: 110 }} />
    </div>
  );
};

export const BigScreenHud: React.FC<{ binding?: AnnotationBinding; isZh?: boolean; layoutId?: string }> = ({ binding, isZh = true, layoutId }) => {
  const [layoutIdState, setLayoutIdState] = useState<string>(layoutId ?? 'preset-device');
  const tl: DashboardLayout | undefined = getLayout(layoutIdState);
  const panels = (tl?.panelTypes?.length ? tl.panelTypes : listHudPanels().map((p) => p.type))
    .map((t) => getHudPanel(t)).filter(Boolean) as HudPanelDef[];
  // ★ 数据源：标注 binding 优先；无则用模板数据集（预设/mock）。useMemo 稳定引用，避免 useBindingData 效果循环
  const dsBinding = React.useMemo(() => {
    const ds = tl?.datasetId ? getDataset(tl.datasetId) : undefined;
    return binding ?? (ds ? datasetToBinding(ds) : undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding, tl?.datasetId]);
  const { rows } = useBindingData(dsBinding, 5000);
  const data = React.useMemo(() => {
    const nums = rows.map((r) => Number(r.raw)).filter((n) => Number.isFinite(n));
    return nums.length ? nums.slice(0, 7) : [86, 42, 128, 64, 95, 71, 60];
  }, [rows]);
  const kpi = React.useMemo(() => rows.length
    ? rows.slice(0, 4).map((r) => ({ label: r.label, value: r.value, unit: '' }))
    : [{ label: isZh ? '告警总量' : 'Alerts', value: '24', unit: '' }, { label: isZh ? '正常状态' : 'OK', value: '15', unit: '' }, { label: isZh ? '异常状态' : 'Abnormal', value: '9', unit: '' }, { label: '在线率', value: '98.2', unit: '%' }],
    [rows, isZh]);

  const saveAs = () => {
    const name = window.prompt(isZh ? '模板名称' : 'Template name', tl?.name || '我的看板');
    if (!name) return;
    saveUserTemplate({ id: `u-${Date.now()}`, name, panelTypes: panels.map((p) => p.type), datasetId: tl?.datasetId, customOption: parseCustom() });
    setLayoutIdState((s) => s);
    window.location.reload();
  };

  // ★ 自定义代码（自由编辑）：
  const [showCode, setShowCode] = useState(false);
  const [customCode, setCustomCode] = useState<string>(() => (getLayout('preset-device')?.customOption ? JSON.stringify(getLayout('preset-device')!.customOption, null, 2) : ''));
  const parseCustom = (): Record<string, any> | undefined => {
    try { const o = customCode.trim() ? JSON.parse(customCode) : null; return o || undefined; } catch { return undefined; }
  };
  const customOption = tl?.customOption ?? parseCustom();
  const hasCustom = !!customOption && Object.keys(customOption).length > 0;

  const panelStyle: React.CSSProperties = { background: PANEL_BG, border: PANEL_BORDER, borderRadius: 8, display: 'flex', flexDirection: 'column', overflow: 'hidden' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {/* 模板条 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <select
          value={layoutIdState}
          onChange={(e) => setLayoutIdState(e.target.value)}
          style={{ background: '#0a1a30', color: '#d6ecff', border: '1px solid rgba(64,158,255,0.35)', borderRadius: 4, padding: '4px 8px', fontSize: 12, outline: 'none' }}
        >
          {listLayouts().map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
        <button onClick={saveAs} style={{ background: '#13294d', color: '#d6ecff', border: '1px solid rgba(64,158,255,0.4)', borderRadius: 4, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}>
          💾 {isZh ? '存为模板' : 'Save template'}
        </button>
        <button onClick={() => setShowCode((v) => !v)} style={{ background: '#13294d', color: '#d6ecff', border: '1px solid rgba(64,158,255,0.4)', borderRadius: 4, padding: '4px 10px', fontSize: 12, cursor: 'pointer' }}>
          ▤ {isZh ? (showCode ? '收起代码' : '自定义代码') : (showCode ? 'Hide code' : 'Custom code')}
        </button>
      </div>

      {/* 自定义代码（自由编辑 ECharts option） */}
      {showCode && (
        <textarea
          value={customCode}
          onChange={(e) => { setCustomCode(e.target.value); setLayoutIdState((s) => s); }}
          placeholder={'{\n  "series": [{ "type": "bar", "data": [60,80,50] }]\n}'}
          spellCheck={false}
          style={{ width: '100%', minHeight: 110, background: '#081426', color: '#d6ecff', border: '1px solid rgba(64,158,255,0.35)', borderRadius: 6, padding: 8, fontSize: 12, fontFamily: 'monospace', boxSizing: 'border-box' }}
        />
      )}

      <div style={{ padding: 10, display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(150px, 1fr))`, gap: 10, minHeight: 260 }}>
        <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: `repeat(${kpi.length}, 1fr)`, gap: 10 }}>
          {kpi.map((k, i) => (
            <div key={i} style={{ ...panelStyle, alignItems: 'center', justifyContent: 'center', padding: '10px 6px' }}>
              <div style={{ fontSize: 24, fontWeight: 700, color: '#36cfc9' }}>{k.value}<span style={{ fontSize: 13, marginLeft: 3, color: '#8fa3cc' }}>{k.unit}</span></div>
              <div style={{ fontSize: 11, color: '#8fa3cc', marginTop: 2 }}>{k.label}</div>
            </div>
          ))}
        </div>
        {panels.map((def) => <PanelChart key={def.type} def={def} data={data} isZh={isZh} />)}
        {hasCustom && <CustomPanel option={customOption!} isZh={isZh} />}
      </div>
    </div>
  );
};

/** 自定义代码面板（渲染用户粘贴的 ECharts option） */
const CustomPanel: React.FC<{ option: Record<string, any>; isZh: boolean }> = ({ option, isZh }) => {
  const ref = useRef<HTMLDivElement>(null);
  useChart(ref, option as echarts.EChartsCoreOption);
  return (
    <div style={{ background: PANEL_BG, border: PANEL_BORDER, borderRadius: 8, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderBottom: '1px solid rgba(64,158,255,0.2)', color: '#8fd3ff', fontSize: 13, fontWeight: 600 }}>
        <span style={{ width: 4, height: 14, background: '#36cfc9', borderRadius: 2, display: 'inline-block' }} />
        {isZh ? '自定义' : 'Custom'}
      </div>
      <div ref={ref} style={{ flex: 1, minHeight: 110 }} />
    </div>
  );
};

export default BigScreenHud;
