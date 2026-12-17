/**
 * 标注编辑器组件库 - 统一导出
 *
 * 可复用的标注编辑组件，借鉴 Figma/Notion/Miro 的协作模型：
 * - AnnotationLayer:   viewer26 iframe 渲染层（叠加任意父页面）
 * - AnnotationPanel:   右侧标注编辑面板（自包含 fixed 定位）
 * - AnnotationToolbar: 顶部工具条（"进入编辑/保存"）
 *
 * @version 1.0.0
 */
export { AnnotationLayer } from './AnnotationLayer';
export { AnnotationPanel } from './AnnotationPanel';
export { AnnotationToolbar } from './AnnotationToolbar';

export type {
  AnnotationLayerProps,
} from './AnnotationLayer';
export type {
  AnnotationPanelProps,
} from './AnnotationPanel';
export type {
  AnnotationToolbarProps,
} from './AnnotationToolbar';