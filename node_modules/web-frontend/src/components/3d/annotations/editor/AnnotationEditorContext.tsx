/**
 * AnnotationEditorContext - 兼容层（D3 重构）
 *
 * ★ 状态层已迁移到 editorStore.tsx（Zustand 切片）。本文件仅为兼容层，
 *   转发 useAnnotationEditor / AnnotationEditorProvider / useEditorStore 及类型，
 *   使所有既有消费点 import 路径零改动。
 *
 * @date 2026-08-24（D3 · 状态层切片）
 */
export { AnnotationEditorProvider, useAnnotationEditor, useEditorStore } from './editorStore';
export type { AnnotationEditorContextValue, EditorStore, CreateEditorStoreInit } from './editorStore';
