/**
 * BackgroundSettingsPanel - 背景 / 装饰设置面板（FieldRenderer 字段注册表驱动）
 *
 * ★ 背景：模式(color/gradient/skybox/image) + 颜色/渐变/图片 + 应用到引擎
 *   装饰：雾效(开关/颜色/起止) + 补光强度 + 粒子开关
 *   修改实时同步 viewer26 引擎（context useEffect 下发）
 *
 * @date 2026-08-24（S1 · 第四轮）
 */
import React from 'react';
import { FieldRenderer, type FieldDef } from '../FieldRenderer';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_BACKGROUND, DEFAULT_DECORATION } from './editorTypes';

const BG_FIELDS: FieldDef[] = [
  {
    key: 'mode', type: 'select', labelZh: '背景模式', labelEn: 'Mode',
    options: [
      { value: 'color', labelZh: '纯色', labelEn: 'Color' },
      { value: 'gradient', labelZh: '渐变', labelEn: 'Gradient' },
      { value: 'skybox', labelZh: 'Skybox', labelEn: 'Skybox' },
      { value: 'image', labelZh: '图片', labelEn: 'Image' },
    ],
  },
  { key: 'color', type: 'color', labelZh: '背景颜色', labelEn: 'Color' },
  { key: 'gradientFrom', type: 'color', labelZh: '渐变起色', labelEn: 'Grad From' },
  { key: 'gradientTo', type: 'color', labelZh: '渐变止色', labelEn: 'Grad To' },
  { key: 'imageUrl', type: 'text', labelZh: '图片 / HDRI URL', labelEn: 'Image / HDRI URL' },
  { key: 'applyToEngine', type: 'toggle', labelZh: '应用到引擎', labelEn: 'Apply to engine' },
];

const DEC_FIELDS: FieldDef[] = [
  { key: 'fogEnabled', type: 'toggle', labelZh: '雾效', labelEn: 'Fog' },
  { key: 'fogColor', type: 'color', labelZh: '雾色', labelEn: 'Fog color' },
  { key: 'fogStart', type: 'number', labelZh: '雾起始距离', labelEn: 'Fog start' },
  { key: 'fogEnd', type: 'number', labelZh: '雾结束距离', labelEn: 'Fog end' },
  { key: 'lightIntensity', type: 'number', labelZh: '补光强度', labelEn: 'Light', min: 0.3, max: 2.5, step: 0.05 },
  { key: 'globalParticles', type: 'toggle', labelZh: '全局粒子', labelEn: 'Particles' },
];

export const BackgroundSettingsPanel: React.FC = () => {
  const { isZh, background, setBackground, decoration, setDecoration } = useEditorStore(useShallow((s) => ({
    isZh: s.isZh, background: s.background, setBackground: s.setBackground,
    decoration: s.decoration, setDecoration: s.setDecoration,
  })));

  const updateBg = (key: string, v: any) => {
    setBackground((prev) => {
      if (key === 'gradientFrom') return { ...prev, gradient: { ...prev.gradient, from: v } };
      if (key === 'gradientTo') return { ...prev, gradient: { ...prev.gradient, to: v } };
      return { ...prev, [key]: v };
    });
  };
  const bgValue = (key: string): any => {
    if (key === 'gradientFrom') return background.gradient.from;
    if (key === 'gradientTo') return background.gradient.to;
    return (background as any)[key];
  };

  const updateDec = (key: string, v: any) => {
    setDecoration((prev) => {
      if (key.startsWith('fog')) {
        const fogKey = key === 'fogEnabled' ? 'enabled' : key === 'fogColor' ? 'fogColor' : key === 'fogStart' ? 'fogStart' : 'fogEnd';
        return { ...prev, fog: { ...prev.fog, [fogKey]: v } };
      }
      return { ...prev, [key]: v };
    });
  };
  const decValue = (key: string): any => {
    if (key === 'fogEnabled') return decoration.fog.enabled;
    if (key === 'fogColor') return decoration.fog.fogColor;
    if (key === 'fogStart') return decoration.fog.fogStart;
    if (key === 'fogEnd') return decoration.fog.fogEnd;
    return (decoration as any)[key];
  };

  return (
    <div className="aeed-tool-settings">
      <div className="aeed-tool-settings-body">
        {BG_FIELDS.map((f) => (
          <FieldRenderer key={f.key} field={f} value={bgValue(f.key)} isZh={isZh}
            onChange={(v) => updateBg(f.key, v)} />
        ))}
        <div className="aeed-field-divider" />
        {DEC_FIELDS.map((f) => (
          <FieldRenderer key={f.key} field={f} value={decValue(f.key)} isZh={isZh}
            onChange={(v) => updateDec(f.key, v)} />
        ))}
        <button className="aeed-btn aeed-btn-reset"
          onClick={() => { setBackground(() => DEFAULT_BACKGROUND); setDecoration(() => DEFAULT_DECORATION); }}>
          ↺ {isZh ? '重置默认' : 'Reset'}
        </button>
      </div>
    </div>
  );
};
