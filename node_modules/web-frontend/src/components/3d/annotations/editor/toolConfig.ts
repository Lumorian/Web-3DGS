/**
 * toolConfig - 标注编辑器工具配置（从旧 AnnotationEditorPage 原样提取）
 *
 * ★ 数据驱动：工具栏渲染 / 工具设置面板 / 默认值 全部由本文件配置驱动，
 *   新增工具 = 加一条配置（id/icon/fields/defaultType），UI 零改动。
 *
 * @date 2026-08-24（S1 · 方案 A 重写：配置层）
 */
import type { ToolSettings, ToolType } from './editorTypes';

/** 工具定义（顶栏/左侧工具栏数据源） */
export const TOOLS: { id: ToolType; icon: string; label: string; labelZh: string; shortcut: string }[] = [
  { id: 'select', icon: '↖', label: 'Select', labelZh: '选择', shortcut: 'V' },
  { id: 'pin', icon: '📍', label: 'Pin', labelZh: '标注', shortcut: 'P' },
  { id: 'rect', icon: '▭', label: 'Rect', labelZh: '楼栋框', shortcut: 'R' },
  { id: 'text', icon: 'T', label: 'Text', labelZh: '文字', shortcut: 'T' },
  { id: 'measure', icon: '📏', label: 'Measure', labelZh: '测量', shortcut: 'M' },
  { id: 'shape', icon: '◇', label: 'Shape', labelZh: '形状', shortcut: 'G' },
  { id: 'layer', icon: '☰', label: 'Layers', labelZh: '图层', shortcut: 'L' },
  { id: 'screen', icon: '🖥️', label: 'Screen', labelZh: '数据屏', shortcut: 'X' },
];

/** 预设颜色板（PS 风格） */
export const COLOR_PRESETS = [
  '#ff4757', '#ff6b81', '#ffa502', '#ffdd59',
  '#7bed9f', '#1e90ff', '#5352ed', '#a55eea',
  '#ffffff', '#dfe4ea', '#747d8c', '#2f3542',
];

/** 每个工具的面板配置（select 无字段；layer 联动图层 tab） */
export const TOOL_SETTINGS: Record<ToolType, ToolSettings | null> = {
  select: {
    titleZh: '选择', titleEn: 'Select', icon: '↖', defaultType: 'pin',
    descZh: '点击画布上的标注可选中它。选中后按 Delete 删除，Ctrl+Z 撤销。拖拽空白处旋转视角。',
    descEn: 'Click an annotation to select. Delete removes, Ctrl+Z undo. Drag empty space to orbit.',
    fields: [],
  },
  pin: {
    titleZh: '标注', titleEn: 'Pin', icon: '📍', defaultType: 'pin',
    descZh: '在模型表面点击放置一个 Pin 标注点。每个 Pin 可附带标题、描述、编号和装饰。',
    descEn: 'Click on the model surface to place a pin annotation with title, number and decoration.',
    fields: [
      { key: 'size', labelZh: '大小', labelEn: 'Size', type: 'slider', min: 16, max: 48, step: 1, unit: 'px', defaultValue: 24, apply: (v) => ({ size: v }) },
      { key: 'color', labelZh: '默认颜色', labelEn: 'Color', type: 'color', defaultValue: '', apply: (v) => ({ color: v || undefined }) },
      { key: 'animation', labelZh: '动画', labelEn: 'Anim', type: 'chips', options: ['none', 'pulse', 'bounce', 'rotate'], defaultValue: 'pulse', apply: (v) => ({ animation: v }) },
      { key: 'showNumber', labelZh: '显示序号', labelEn: 'Show #', type: 'toggle', defaultValue: true, apply: (v) => ({ number: v ? 1 : undefined }) },
    ],
  },
  text: {
    titleZh: '文字标牌', titleEn: 'Text', icon: 'T', defaultType: 'text',
    descZh: '在模型表面放置一个文字标牌，显示富文本内容。可设置字号、背景和装饰。',
    descEn: 'Place a text placard on the model with rich content. Configure font, background and decoration.',
    fields: [
      { key: 'fontSize', labelZh: '字号', labelEn: 'Font', type: 'slider', min: 10, max: 24, step: 1, unit: 'px', defaultValue: 13, apply: (v) => ({ decorFontSize: v }) },
      { key: 'bg', labelZh: '背景', labelEn: 'BG', type: 'color', defaultValue: 'rgba(15,17,23,0.92)', apply: (v) => ({ decorBg: v || 'rgba(15,17,23,0.92)' }) },
      { key: 'align', labelZh: '对齐', labelEn: 'Align', type: 'chips', options: ['left', 'center', 'right'], defaultValue: 'left', apply: (v) => ({ align: v }) },
      { key: 'bold', labelZh: '粗体', labelEn: 'Bold', type: 'toggle', defaultValue: false, apply: (v) => ({ bold: v }) },
    ],
  },
  measure: {
    titleZh: '测距', titleEn: 'Measure', icon: '📏', defaultType: 'measure',
    descZh: '在模型上点击两点自动计算直线距离（单位随场景坐标，默认米）。',
    descEn: 'Click two points on the model to auto-compute straight-line distance (unit follows scene coords, default m).',
    fields: [
      { key: 'unit', labelZh: '单位', labelEn: 'Unit', type: 'select', options: ['mm', 'cm', 'm', 'km', 'in', 'ft', 'px', 'deg'], defaultValue: 'cm', apply: (v) => ({ measureUnit: v }) },
      { key: 'decimals', labelZh: '小数位', labelEn: 'Decimals', type: 'select', options: ['0', '1', '2', '3'], defaultValue: '2', apply: (v) => ({ decimals: Number(v) }) },
      { key: 'showValue', labelZh: '显示数值', labelEn: 'Show value', type: 'toggle', defaultValue: true, apply: (v) => ({ showValue: v }) },
    ],
  },
  shape: {
    titleZh: '区域', titleEn: 'Shape', icon: '◇', defaultType: 'shape',
    descZh: '在模型上创建区域标注（多边形/矩形）。可设置填充色、边框和透明度。',
    descEn: 'Create a region annotation (polygon/rectangle). Configure fill, border and opacity.',
    fields: [
      { key: 'fill', labelZh: '填充色', labelEn: 'Fill', type: 'color', defaultValue: '', apply: (v) => ({ fill: v || undefined }) },
      { key: 'stroke', labelZh: '边框色', labelEn: 'Stroke', type: 'color', defaultValue: '', apply: (v) => ({ decorLeader: v || undefined }) },
      { key: 'borderStyle', labelZh: '边框', labelEn: 'Border', type: 'chips', options: ['solid', 'dashed', 'dotted', 'none'], defaultValue: 'solid', apply: (v) => ({ decorBorder: v }) },
      { key: 'fillOpacity', labelZh: '填充透明度', labelEn: 'Fill Op.', type: 'slider', min: 0, max: 100, step: 5, unit: '%', defaultValue: 15, apply: (v) => ({ fillOpacity: v / 100 }) },
    ],
  },
  rect: {
    titleZh: '楼栋框', titleEn: 'Rect', icon: '▭', defaultType: 'shape',
    descZh: '在模型上点击两个角点，绘制矩形楼栋/区域框（配合 corners 渲染）。',
    descEn: 'Click two corners to draw a rectangle region (rendered via corners).',
    fields: [],
  },
  hazard: {
    titleZh: '危险', titleEn: 'Hazard', icon: '⚠️', defaultType: 'hazard',
    descZh: '在模型表面放置危险/告警标识。红色脉冲徽章，适合隐患点标记。',
    descEn: 'Place a hazard warning badge (red pulsing) for danger spots.',
    fields: [
      { key: 'color', labelZh: '默认颜色', labelEn: 'Color', type: 'color', defaultValue: '#ff4757', apply: (v) => ({ color: v || '#ff4757' }) },
    ],
  },
  screen: {
    titleZh: '数据屏', titleEn: 'Screen', icon: '🖥️', defaultType: 'screen',
    descZh: '在模型表面放一块实时数据屏（KPI+趋势，数据驱动），看板长在模型上。',
    descEn: 'Place a live data screen (KPI + trend) anchored to the model, data-driven.',
    fields: [
      { key: 'size', labelZh: '大小', labelEn: 'Size', type: 'slider', min: 12, max: 48, step: 1, unit: 'px', defaultValue: 24, apply: (v) => ({ size: v }) },
    ],
  },
  layer: {
    titleZh: '图层', titleEn: 'Layers', icon: '☰', defaultType: 'pin',
    descZh: '图层管理在右侧「标注列表」中完成：可按类型/状态筛选、批量显隐、排序与删除。点击列表项即可在画布中定位并选中。',
    descEn: 'Layer management lives in the right-side "标注列表" tab: filter by type/status, toggle visibility, reorder and delete. Click a list item to focus it on the canvas.',
    fields: [],
  },
};

/** 根据 activeTool 生成默认标注 title */
export function defaultAnnotationTitle(tool: ToolType, seq: number, isZh: boolean): string {
  switch (tool) {
    case 'text': return isZh ? `文字标牌 ${seq}` : `Text ${seq}`;
    case 'measure': return isZh ? `测距 ${seq}` : `Measure ${seq}`;
    case 'shape': return isZh ? `区域 ${seq}` : `Shape ${seq}`;
    default: return `${isZh ? '标注' : 'Pin'} ${seq}`;
  }
}
