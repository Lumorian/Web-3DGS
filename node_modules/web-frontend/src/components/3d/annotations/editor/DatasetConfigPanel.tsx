/**
 * DatasetConfigPanel - 数据集配置（数据源优先 · 简洁）
 *
 * ★ 选一个【数据集】→ 勾选指标 → 自动生成 binding 绑定到标注 → 看板按此渲染。
 *   这是"看板=数据源驱动"的第一等操作；下方 BindingConfigPanel 为高级（源/字段精调）。
 */
import React, { useState } from 'react';
import { listDatasets, getDataset, datasetToBinding, type DatasetModel } from '../dataset/datasetRegistry';
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';
import type { ExtendedAnnotation } from './editorTypes';

const inputS: React.CSSProperties = {
  width: '100%', background: '#0a1a30', color: '#d6ecff',
  border: '1px solid rgba(64,158,255,0.35)', borderRadius: 4,
  padding: '6px 8px', fontSize: 12, outline: 'none', marginBottom: 6,
};

export const DatasetConfigPanel: React.FC<{
  ann: ExtendedAnnotation;
  isZh: boolean;
  onBindingChange: (binding: AnnotationBinding) => void;
}> = ({ ann, isZh, onBindingChange }) => {
  const datasets = listDatasets();
  const [selId, setSelId] = useState<string>(() => {
    // 若已有 binding 且字段命中某数据集，则默认选中它
    const fields = ann.binding?.fields ?? {};
    const hit = datasets.find((d) => d.metrics.some((m) => fields[m.label] !== undefined));
    return hit?.id ?? (datasets[0]?.id ?? '');
  });
  const ds: DatasetModel | undefined = getDataset(selId);
  const [selMetrics, setSelMetrics] = useState<string[]>(() => {
    const d = getDataset(selId);
    return d ? d.metrics.map((m) => m.key) : [];
  });

  const apply = (datasetId: string, metricKeys: string[]) => {
    const d = getDataset(datasetId);
    if (!d) return;
    const subset: DatasetModel = {
      ...d,
      metrics: d.metrics.filter((m) => metricKeys.includes(m.key)),
    };
    onBindingChange(datasetToBinding(subset));
  };

  const onPickDataset = (id: string) => {
    setSelId(id);
    const d = getDataset(id);
    const keys = d ? d.metrics.map((m) => m.key) : [];
    setSelMetrics(keys);
    apply(id, keys);
  };
  const onToggleMetric = (key: string) => {
    const next = selMetrics.includes(key) ? selMetrics.filter((k) => k !== key) : [...selMetrics, key];
    setSelMetrics(next);
    apply(selId, next);
  };

  return (
    <div className="aeed-dataset-config">
      <label style={{ fontSize: 11, color: 'rgba(214,236,255,0.7)', display: 'block', marginBottom: 4 }}>{isZh ? '数据集' : 'Dataset'}</label>
      <select style={inputS} value={selId} onChange={(e) => onPickDataset(e.target.value)}>
        {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        {datasets.length === 0 && <option value="">{isZh ? '(无数据集)' : '(no dataset)'}</option>}
      </select>
      {ds && (
        <>
          <label style={{ fontSize: 11, color: 'rgba(214,236,255,0.7)', display: 'block', marginBottom: 4 }}>
            {isZh ? '指标（勾选）' : 'Metrics'} · 维度: {ds.dimensions.map((x) => x.label).join(' / ') || '—'}
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 4 }}>
            {ds.metrics.map((m) => {
              const on = selMetrics.includes(m.key);
              return (
                <label key={m.key} className={`aeed-toggle-pill ${on ? 'on' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', borderRadius: 12, border: '1px solid rgba(120,160,255,0.2)', cursor: 'pointer', fontSize: 11 }}>
                  <input type="checkbox" checked={on} onChange={() => onToggleMetric(m.key)} />
                  {m.label}{m.unit ? `(${m.unit})` : ''}
                </label>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};

export default DatasetConfigPanel;
