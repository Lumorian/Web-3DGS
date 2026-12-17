/**
 * 3D模型热点标注系统 - 统一导出
 *
 * @version 1.0.0
 */
export { ModelAnnotationEditor } from './ModelAnnotationEditor';
export { AnnotationLayer } from './AnnotationLayer';
export { AnnotationPin } from './AnnotationPin';
export { AnnotationPopup } from './AnnotationPopup';
export { AnnotationPanel } from './AnnotationPanel';
export { useModelAnnotations } from './useModelAnnotations';

export type {
  ModelAnnotation,
  ModelAnnotationEditorProps,
  ModelAnnotationEditorRef,
  AnnotationSaveMode,
  AnnotationViewerHandle,
  AnnotationScreenPos,
} from './types/ModelAnnotationTypes';
