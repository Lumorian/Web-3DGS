/**
 * DataBindPanel - 右侧「数据」页签
 *
 * ★ 选中标注的【数据源】配置：数据集(指标/维度) + 字段映射（复用 DatasetConfigPanel / BindingConfigPanel）。
 */
import React from 'react';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';
import { getAnnotationType, BASE_BINDING_FIELDS } from '../annotationTypeSchema';
import { DatasetConfigPanel } from './DatasetConfigPanel';
import { BindingConfigPanel } from './BindingConfigPanel';

export const DataBindPanel: React.FC = () => {
  const { annotations, selectedIds, isZh, updateAnnotation } = useEditorStore(useShallow((s) => ({
    annotations: s.annotations, selectedIds: s.selectedIds, isZh: s.isZh, updateAnnotation: s.updateAnnotation,
  })));
  const ann = annotations.find((a) => selectedIds.has(a.id));
  if (!ann) return <div className="aeed-empty" style={{ padding: 30 }}>{isZh ? '选中标注以配置数据源' : 'Select an annotation'}</div>;
  const schema = getAnnotationType(ann.type);
  const bindingFields = schema?.bindingFields ?? BASE_BINDING_FIELDS;
  return (
    <div className="aeed-data-panel" style={{ padding: 12 }}>
      <div style={{ fontSize: 11, color: '#7ea6ff', fontWeight: 600, marginBottom: 6 }}>▌{isZh ? '数据集 / 指标' : 'Dataset / metrics'}</div>
      <DatasetConfigPanel key={ann.id} ann={ann} isZh={isZh} onBindingChange={(binding) => updateAnnotation(ann.id, { binding } as any)} />
      <div style={{ fontSize: 11, color: '#7ea6ff', fontWeight: 600, margin: '10px 0 6px' }}>▌{isZh ? '字段映射（高级）' : 'Field map'}</div>
      <BindingConfigPanel key={ann.id} ann={ann} bindingFields={bindingFields} isZh={isZh} onBindingChange={(binding) => updateAnnotation(ann.id, { binding } as any)} />
    </div>
  );
};

export default DataBindPanel;
