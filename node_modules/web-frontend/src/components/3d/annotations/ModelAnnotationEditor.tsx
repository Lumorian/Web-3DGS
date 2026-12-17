/**
 * ModelAnnotationEditor - 3D模型热点标注编辑器（总组件）
 *
 * 功能：组合 AnnotationLayer + AnnotationPanel，包裹 viewer（children），
 * 提供完整的热点标注能力：
 * - 查看模式：显示Pin，点击弹信息卡片
 * - 编辑模式：点击模型添加标注，面板编辑/删除/导入导出
 * - 坐标跟随模型变换、遮挡检测、背面隐藏、距离淡出
 *
 * 用法：
 * ```tsx
 * <ModelAnnotationEditor
 *   ref={editorRef}
 *   modelUrl={model.url}
 *   initialAnnotations={model.annotations}
 *   editable={true}
 *   onSave={saveAnnotations}
 * >
 *   <Base3DViewer ref={viewerRef} modelUrl={model.url} />
 * </ModelAnnotationEditor>
 * ```
 *
 * @version 1.0.0
 */
import React, { useCallback, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { useModelAnnotations } from './useModelAnnotations';
import AnnotationLayer from './AnnotationLayer';
import AnnotationPanel from './AnnotationPanel';
import type {
  ModelAnnotation,
  ModelAnnotationEditorProps,
  ModelAnnotationEditorRef,
  AnnotationViewerHandle,
  PickResult,
} from './types/ModelAnnotationTypes';
import { useEditorStore } from './editor/editorStore';

export const ModelAnnotationEditor = React.forwardRef<
  ModelAnnotationEditorRef,
  ModelAnnotationEditorProps
>(({
  modelUrl,
  initialAnnotations = [],
  editable = false,
  addType = 'pin',
  defaultEditMode = false,
  enableOcclusion = true,
  enableBackfaceCull = true,
  maxDisplayDistance = 20,
  pinSize = 28,
  pinColor = '#ff4757',
  showNumbers = true,
  language = 'zh-CN',
  saveMode = 'both',
  onSave,
  onChange,
  onSelect,
  children,
  className = '',
}, ref) => {
  const ann = useModelAnnotations({
    initialAnnotations,
    saveMode,
    onSave,
    onChange,
    modelUrl,
  });

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 初始编辑模式（仅启动时应用）
  const [editMode, setEditMode] = useState(defaultEditMode);
  const editModeRef = useRef(defaultEditMode);
  const setEditInternal = useCallback((on: boolean) => {
    editModeRef.current = on;
    setEditMode(on);
  }, []);
  const toggleEditInternal = useCallback(() => {
    const next = !editModeRef.current;
    editModeRef.current = next;
    setEditMode(next);
    return next;
  }, []);

  // 是否展示编辑模式（editable && editMode）
  const isEditing = editable && editMode;
  const visibleRef = useRef(true);

  // viewer 句柄：从 children 注入的 ref 提取
  const viewerHandleRef = useRef<AnnotationViewerHandle | null>(null);
  const setViewerHandle = useCallback((h: AnnotationViewerHandle | null) => {
    viewerHandleRef.current = h;
    useEditorStore.getState().setViewer(h);
  }, []);

  const onGetViewer = useCallback(() => viewerHandleRef.current, []);

  // 当模型加载完成，将模型对象注入 hook（用于坐标转换）
  const handleViewerReady = useCallback((model: any, _camera: any) => {
    ann.setModelObject(model);
  }, [ann]);

  // ========== 命令式 ref ==========
  useImperativeHandle(ref, () => ({
    setEditMode: setEditInternal,
    toggleEditMode: toggleEditInternal,
    isEditMode: () => editModeRef.current,

    addAnnotation: (p) => ann.addAnnotation(p),
    updateAnnotation: (id, patch) => ann.updateAnnotation(id, patch),
    removeAnnotation: (id) => ann.removeAnnotation(id),
    clearAnnotations: () => ann.clearAnnotations(),

    getAnnotations: () => ann.annotations,
    setAnnotations: (list) => ann.setAnnotations(list),
    exportJSON: () => ann.exportJSON(),
    importJSON: (json) => ann.importJSON(json),

    focusAnnotation: (id) => {
      setSelectedId(id);
      // 若存在聚焦回调（viewer 提供相机飞行能力），调用之
      viewerHandleRef.current?.focus?.(id);
    },

    /** ★ 透传子 viewer 的相机引用（不触碰 Base3DViewer，仅复用既有 viewerHandleRef） */
    getCamera: () => viewerHandleRef.current?.getCamera?.() ?? null,

    setVisibility: (show) => { visibleRef.current = show; },
    refresh: () => { /* 由Layer的rAF自动处理 */ },
  }), [ann, setEditInternal, toggleEditInternal]);

  const handleSelect = useCallback((a: any) => {
    setSelectedId(a.id);
    onSelect?.(a as ModelAnnotation);
  }, [onSelect]);

  const handleDelete = useCallback((a: any) => {
    ann.removeAnnotation(a.id);
    setSelectedId(prev => prev === a.id ? null : prev);
  }, [ann]);

  const handleEdit = useCallback((a: any) => {
    setSelectedId(a.id);
  }, []);

  const handleFocus = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  // 编辑模式：点击模型表面添加标注（世界坐标 -> 局部坐标存储，跟随模型变换）
  const handleAddPoint = useCallback((pick: PickResult) => {
    const worldPos = pick.position;
    const local = ann.worldToLocal(worldPos);
    // 世界法线 → 模型局部法线（看板贴墙倾斜用，跟随模型旋转）
    let localNormal: [number, number, number] | undefined;
    if (pick.normal) {
      const m = ann.getModelObject();
      const n = pick.normal.clone();
      if (m) n.transformDirection(new THREE.Matrix4().copy(m.matrixWorld).invert());
      localNormal = [n.x, n.y, n.z];
    }
    // ★ 矩形热点：在点击局部坐标处生成 4 角地面框（大小固定，后续可在属性面板精修）
    if (addType === 'rect') {
      const h = 0.25;
      ann.addAnnotation({
        title: language === 'zh-CN' ? '新楼栋' : 'New Building',
        description: '',
        position: [local.x, local.y, local.z],
        normal: localNormal,
        type: 'rect',
        color: pinColor,
        corners: [
          [local.x - h, local.y, local.z - h],
          [local.x + h, local.y, local.z - h],
          [local.x + h, local.y, local.z + h],
          [local.x - h, local.y, local.z + h],
        ],
      });
      return;
    }
    ann.addAnnotation({
      title: language === 'zh-CN' ? '新标注' : 'New Annotation',
      description: '',
      position: [local.x, local.y, local.z],
      normal: localNormal,
      color: pinColor,
    });
  }, [ann, language, pinColor, addType]);

  // ★ 模型切换时重置标注：标注是「模型局部坐标」绑定的，换模型后旧标注无意义。
  //   重置为新模型的 initialAnnotations（不触发保存，避免污染）
  const prevModelUrlRef = useRef(modelUrl);
  React.useEffect(() => {
    if (prevModelUrlRef.current !== modelUrl) {
      prevModelUrlRef.current = modelUrl;
      ann.setAnnotations(initialAnnotations, false);
      setSelectedId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelUrl, initialAnnotations]);

  // 容器DOM ref（用于测量尺寸，供投影用）
  const containerRef = useRef<HTMLDivElement>(null);

  // 将 children 包装，并通过 ViewContext 提供句柄注入
  const wrappedChildren = (
    <AnnotationViewerProvider
      children={children}
      onViewerHandle={setViewerHandle}
      onViewerReady={handleViewerReady}
      getContainerSize={() => {
        const el = containerRef.current;
        return el ? { width: el.clientWidth, height: el.clientHeight } : { width: 0, height: 0 };
      }}
    />
  );

  return (
    <div ref={containerRef} className={`model-annotation-editor ${className}`}>
      {/* 渲染 viewer children */}
      {wrappedChildren}

      {/* 标注投影层（覆盖在viewer上） */}
      {visibleRef.current && (
        <AnnotationLayer
          annotations={ann.annotations}
          onGetViewer={onGetViewer}
          editable={isEditing}
          enableOcclusion={enableOcclusion}
          enableBackfaceCull={enableBackfaceCull}
          maxDisplayDistance={maxDisplayDistance}
          pinSize={pinSize}
          pinColor={pinColor}
          showNumbers={showNumbers}
          language={language}
          onSelect={handleSelect}
          onDelete={handleDelete}
          onEdit={handleEdit}
          onAddPoint={handleAddPoint}
        />
      )}

      {/* 编辑面板（编辑模式才显示） */}
      {isEditing && (
        <AnnotationPanel
          annotations={ann.annotations}
          selectedId={selectedId}
          language={language}
          onSelect={(id) => setSelectedId(id)}
          onUpdate={ann.updateAnnotation}
          onDelete={ann.removeAnnotation}
          onClear={ann.clearAnnotations}
          onExport={ann.exportJSON}
          onImport={ann.importJSON}
          onFocus={handleFocus}
        />
      )}

      {/* 编辑模式横幅 */}
      {isEditing && (
        <div className="ann-edit-banner">
          <span>{language === 'zh-CN' ? '✏️ 编辑模式：点击模型表面添加标注，点击Pin编辑' : '✏️ Edit Mode: click model to add, click pin to edit'}</span>
          <button onClick={() => setEditInternal(false)}>{language === 'zh-CN' ? '完成' : 'Done'}</button>
        </div>
      )}

      <style>{`
        .model-annotation-editor {
          position: relative;
          width: 100%;
          height: 100%;
        }
        .ann-edit-banner {
          position: absolute;
          top: 12px;
          left: 50%;
          transform: translateX(-50%);
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 8px 16px;
          background: rgba(102,126,234,0.92);
          color: #fff;
          border-radius: 20px;
          font-size: 12px;
          z-index: 45;
          box-shadow: 0 4px 16px rgba(0,0,0,0.3);
        }
        .ann-edit-banner button {
          padding: 3px 12px;
          border-radius: 12px;
          border: 1px solid rgba(255,255,255,0.5);
          background: rgba(255,255,255,0.15);
          color: #fff;
          font-size: 12px;
          cursor: pointer;
        }
        .ann-edit-banner button:hover { background: rgba(255,255,255,0.3); }
      `}</style>
    </div>
  );
});

export default ModelAnnotationEditor;

/* ==================== Viewer 句柄注入 Provider ==================== */

interface AnnotationViewerProviderProps {
  children: React.ReactNode;
  onViewerHandle: (h: AnnotationViewerHandle | null) => void;
  onViewerReady: (model: any, camera: any) => void;
  getContainerSize: () => { width: number; height: number };
}

/**
 * 包装 children，提取其 ref，构建 AnnotationViewerHandle。
 * 通过克隆 child 注入 ref（要求 child 接受 forwardRef 的 ref）。
 */
const AnnotationViewerProvider: React.FC<AnnotationViewerProviderProps> = ({
  children,
  onViewerHandle,
  onViewerReady,
  getContainerSize,
}) => {
  const innerRef = useRef<any>(null);

  // 构建句柄
  const buildHandle = useCallback((): AnnotationViewerHandle | null => {
    const v = innerRef.current;
    if (!v) return null;
    return {
      getModel: () => (v.getModel ? v.getModel() : null),
      getCamera: () => (v.getCamera ? v.getCamera() : null),
      getModelScale: () => (v.getModelScale ? v.getModelScale() : 1),
      getSize: getContainerSize,
      pickPoint: (x, y) => (v.pickPoint ? v.pickPoint(x, y) : null),
      onFrame: (cb) => {
        let id = 0;
        const f = () => { cb(); id = requestAnimationFrame(f); };
        id = requestAnimationFrame(f);
        return () => cancelAnimationFrame(id);
      },
      focus: (_id) => { /* 可扩展：调用 viewer 相机飞行 */ },
    };
  }, [getContainerSize]);

  // 监听 innerRef 变化，通知上层
  React.useEffect(() => {
    onViewerHandle(buildHandle());
    // 延迟再取一次（模型可能尚未就绪）
    const t = setTimeout(() => onViewerHandle(buildHandle()), 1000);
    return () => { clearTimeout(t); onViewerHandle(null); };
  }, [buildHandle, onViewerHandle]);

  // 克隆 children 注入 ref（若 child 是合法 element）
  const child = React.Children.only(children);
  const wrapped = React.isValidElement(child)
    ? React.cloneElement(child as React.ReactElement<any>, {
        ref: (r: any) => {
          // 合并 ref：内部用 + 外部可能也传了
          innerRef.current = r;
          onViewerReady?.(r?.getModel?.(), r?.getCamera?.());
        },
      })
    : child;

  return <>{wrapped}</>;
};
