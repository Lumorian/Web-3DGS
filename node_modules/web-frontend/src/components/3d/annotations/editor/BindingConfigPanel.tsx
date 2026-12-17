/**
 * BindingConfigPanel - 标注数据绑定可视化配置（Phase 3）
 *
 * ★ 由 schema.bindingFields（缺省 BASE_BINDING_FIELDS）生成基础字段
 *   （source 数据源 / endpoint 接口地址），
 *   + 动态「字段映射」行编辑器（槽位显示名 → 数据源 JSON 路径），写入 ann.binding。
 *   把 binding.fields 从裸 JSON 变成业务人员可配置的可视化表单（数据商业化缺口 B）。
 *
 * ★ 由 PropertiesPanel 以 key={selected.id} 挂载（切换选中标注时重置草稿）。
 */
import React from 'react';
import { FieldRenderer, type FieldDef } from '../FieldRenderer';
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';
import type { ExtendedAnnotation } from './editorTypes';

interface FieldRow {
  slot: string;
  path: string;
}

const inputStyle: React.CSSProperties = {
  background: '#0a1a30', color: '#d6ecff',
  border: '1px solid rgba(64,158,255,0.35)', borderRadius: 4,
  padding: '4px 6px', fontSize: 12, outline: 'none', flex: 1, minWidth: 0,
};

export const BindingConfigPanel: React.FC<{
  ann: ExtendedAnnotation;
  bindingFields: FieldDef[];
  isZh: boolean;
  onBindingChange: (binding: AnnotationBinding) => void;
}> = ({ ann, bindingFields, isZh, onBindingChange }) => {
  const binding: AnnotationBinding = ann.binding ?? { source: 'mock', fields: {}, refreshCards: [] };
  const fields = binding.fields ?? {};
  const [rows, setRows] = React.useState<FieldRow[]>(Object.entries(fields).map(([slot, path]) => ({ slot, path })));

  const patchBinding = (patch: Partial<AnnotationBinding>) => onBindingChange({ ...binding, ...patch });

  const syncRows = (next: FieldRow[]) => {
    setRows(next);
    const nextFields: Record<string, string> = {};
    next.forEach((r) => {
      if (r.slot.trim() && r.path.trim()) nextFields[r.slot.trim()] = r.path.trim();
    });
    patchBinding({ fields: nextFields });
  };

  const updateRow = (i: number, patch: Partial<FieldRow>) => {
    const next = rows.map((r, j) => (j === i ? { ...r, ...patch } : r));
    syncRows(next);
  };

  return (
    <div className="aeed-binding-config">
      {/* 基础字段（source/endpoint）由 schema.bindingFields 驱动 */}
      {bindingFields.map((f) => (
        <FieldRenderer
          key={f.key}
          field={f}
          value={(binding as Record<string, any>)[f.key]}
          isZh={isZh}
          onChange={(v) => patchBinding({ [f.key]: v } as Partial<AnnotationBinding>)}
        />
      ))}

      <div style={{ marginTop: 8, fontSize: 12, color: 'rgba(214,236,255,0.7)' }}>
        {isZh ? '字段映射（显示名 → JSON 路径）' : 'Field mapping (label → JSON path)'}
      </div>
      {rows.length === 0 && (
        <div style={{ fontSize: 11, color: 'rgba(214,236,255,0.45)', margin: '4px 0' }}>
          {isZh ? '暂无映射，点击下方按钮添加' : 'No mappings yet. Add one below.'}
        </div>
      )}
      {rows.map((r, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 4 }}>
          <input
            style={inputStyle}
            placeholder={isZh ? '显示名，如 温度' : 'Label, e.g. Temp'}
            value={r.slot}
            onChange={(e) => updateRow(i, { slot: e.target.value })}
          />
          <input
            style={inputStyle}
            placeholder="JSON 路径，如 env.temperature"
            value={r.path}
            onChange={(e) => updateRow(i, { path: e.target.value })}
          />
          <button
            style={{ border: 'none', background: 'transparent', color: '#ff6b6b', cursor: 'pointer', fontSize: 13, padding: '0 4px' }}
            onClick={() => syncRows(rows.filter((_, j) => j !== i))}
            title={isZh ? '删除该映射' : 'Remove mapping'}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        style={{
          marginTop: 4, background: '#13294d', color: '#d6ecff',
          border: '1px solid rgba(64,158,255,0.4)', borderRadius: 4,
          padding: '4px 10px', cursor: 'pointer', fontSize: 12,
        }}
        onClick={() => syncRows([...rows, { slot: '', path: '' }])}
      >
        ＋ {isZh ? '添加字段映射' : 'Add field map'}
      </button>
    </div>
  );
};

export default BindingConfigPanel;
