/**
 * FieldRenderer - 字段渲染器注册表（数据模型驱动 UI，F4）
 *
 * ★ 设计：属性面板的每个字段按 `type` 分发渲染，加新字段类型 = registerFieldRenderer 注册，
 *   面板（PropertiesEditor 等）零改动。内置 text/number/color/select/image/toggle。
 *
 * ★ 与 TOOL_SETTINGS.fields（AnnotationEditorPage 的 ToolField）兼容：FieldDef 是其子集，
 *   渲染层以本组件为统一入口，避免各面板重复 if/switch。
 *
 * @date 2026-08-24（S1 · 字段插件化）
 */
import React, { createElement } from 'react';

/** 字段渲染器注册表 */
export type FieldDefType = 'text' | 'number' | 'color' | 'select' | 'image' | 'toggle';

/** 字段定义（与 TOOL_SETTINGS.fields 的 ToolField 兼容子集） */
export interface FieldDef {
  key: string;
  type: FieldDefType;
  labelZh: string;
  labelEn: string;
  defaultValue?: any;
  options?: { value: any; labelZh: string; labelEn: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  placeholder?: string;
}

/** 字段渲染器 props（所有内置/自定义渲染器共用） */
export interface FieldRendererProps {
  field: FieldDef;
  value: any;
  isZh?: boolean;
  onChange: (value: any) => void;
  disabled?: boolean;
}

export type FieldRendererComponent = React.FC<FieldRendererProps>;

/** 渲染器注册表（类型 → 组件），内置 6 类 */
const renderers = new Map<FieldDefType, FieldRendererComponent>();

/* ---------- 内置渲染器 ---------- */

const TextRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field">
    <label>{isZh ? field.labelZh : field.labelEn}</label>
    <input
      value={value ?? ''}
      placeholder={field.placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

const NumberRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field">
    <label>{isZh ? field.labelZh : field.labelEn}{field.unit ? `（${field.unit}）` : ''}</label>
    <input
      type="number"
      value={value ?? field.defaultValue ?? 0}
      min={field.min}
      max={field.max}
      step={field.step ?? 1}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}
    />
  </div>
);

const ColorRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field">
    <label>{isZh ? field.labelZh : field.labelEn}</label>
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <input
        type="color"
        value={value ?? '#3b82f6'}
        style={{ width: 32, height: 26, border: 'none', background: 'none', cursor: 'pointer', padding: 0 }}
        onChange={(e) => onChange(e.target.value)}
      />
      <span style={{ fontSize: 11, opacity: 0.6 }}>{value ?? '#3b82f6'}</span>
    </div>
  </div>
);

const SelectRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field">
    <label>{isZh ? field.labelZh : field.labelEn}</label>
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {(field.options ?? []).map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {isZh ? o.labelZh : o.labelEn}
        </option>
      ))}
    </select>
  </div>
);

const ImageRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field">
    <label>{isZh ? field.labelZh : field.labelEn}</label>
    <input
      type="file"
      accept="image/*"
      onChange={(e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => onChange(reader.result as string);
        reader.readAsDataURL(f);
      }}
    />
    {value ? (
      <img src={value} alt="" style={{ width: '100%', borderRadius: 6, marginTop: 6, maxHeight: 80, objectFit: 'cover' }} />
    ) : null}
  </div>
);

const ToggleRenderer: FieldRendererComponent = ({ field, value, isZh, onChange }) => (
  <div className="field field-toggle">
    <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
    <label>{isZh ? field.labelZh : field.labelEn}</label>
  </div>
);

/** 注册字段渲染器（自定义字段类型扩展入口） */
export function registerFieldRenderer(type: FieldDefType | string, component: FieldRendererComponent): void {
  renderers.set(type as FieldDefType, component);
}

/* ---------- 统一分发组件 ---------- */
export interface FieldRendererPropsWithAll extends FieldRendererProps {
  /** 指定渲染器类型（默认取 field.type）；自定义扩展经 registerFieldRenderer 注册 */
  type?: string;
}

export const FieldRenderer: React.FC<FieldRendererPropsWithAll> = (props) => {
  const type = props.type ?? props.field.type;
  const renderer = renderers.get(type as FieldDefType) ?? TextRenderer;
  return createElement(renderer, props as FieldRendererProps);
};

/* 内置注册 */
renderers.set('text', TextRenderer);
renderers.set('number', NumberRenderer);
renderers.set('color', ColorRenderer);
renderers.set('select', SelectRenderer);
renderers.set('image', ImageRenderer);
renderers.set('toggle', ToggleRenderer);

/** 内置渲染器导出（供属性面板取类型 → 组件，避免重复 if/switch） */
export const builtinFieldRenderers = {
  text: TextRenderer,
  number: NumberRenderer,
  color: ColorRenderer,
  select: SelectRenderer,
  image: ImageRenderer,
  toggle: ToggleRenderer,
} as Record<string, FieldRendererComponent>;
