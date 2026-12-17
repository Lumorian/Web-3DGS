/**
 * ToolSettingsPanel - 工具设置面板（F4：FieldRenderer 字段注册表真实接入）
 *
 * ★ 选中的工具（select/layer 除外）显示其 fields，用 FieldRenderer 按类型分发渲染，
 *   修改 toolDefaults（新建标注默认值）。新增工具字段 = toolConfig 加一条，面板零改动。
 *
 * @date 2026-08-24（S1 · 第三轮）
 */
import React from 'react';
import { FieldRenderer, type FieldDef, type FieldDefType } from '../FieldRenderer';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';
import { TOOL_SETTINGS } from './toolConfig';
import type { ToolFieldType } from './editorTypes';

/** ToolField.type → FieldRenderer 类型 映射（slider→number, chips→select, input→text） */
function mapFieldType(t: ToolFieldType): FieldDefType {
  switch (t) {
    case 'slider': return 'number';
    case 'select':
    case 'chips': return 'select';
    case 'color': return 'color';
    case 'toggle': return 'toggle';
    case 'input':
    default: return 'text';
  }
}

export const ToolSettingsPanel: React.FC = () => {
  const { isZh, activeTool, toolDefaults, setToolDefaults } = useEditorStore(useShallow((s) => ({
    isZh: s.isZh, activeTool: s.activeTool, toolDefaults: s.toolDefaults, setToolDefaults: s.setToolDefaults,
  })));
  const settings = TOOL_SETTINGS[activeTool];
  if (!settings || settings.fields.length === 0) return null;

  const curType = settings.defaultType;
  const defaults = toolDefaults[curType] || {};

  return (
    <div className="aeed-tool-settings">
      <div className="aeed-tool-settings-body">
        {settings.fields.map((f) => {
          const field: FieldDef = {
            key: f.key,
            type: mapFieldType(f.type),
            labelZh: f.labelZh,
            labelEn: f.labelEn,
            defaultValue: f.defaultValue,
            options: (f.options ?? []).map((o) => ({ value: o, labelZh: o, labelEn: o })),
            min: f.min,
            max: f.max,
            step: f.step,
            unit: f.unit,
            placeholder: f.placeholder,
          };
          return (
            <FieldRenderer
              key={f.key}
              field={field}
              value={defaults[f.key]}
              isZh={isZh}
              onChange={(v) => setToolDefaults((prev) => ({
                ...prev,
                [curType]: { ...prev[curType], [f.key]: v },
              }))}
            />
          );
        })}
      </div>
    </div>
  );
};
