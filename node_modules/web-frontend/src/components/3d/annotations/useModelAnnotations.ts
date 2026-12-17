/**
 * useModelAnnotations - 热点标注状态管理 Hook
 *
 * 功能：
 * - 标注的 CRUD 操作（生产级：函数式更新，避免闭包过期导致丢失更新）
 * - 模型局部坐标 <-> 世界坐标 转换工具
 * - JSON 导入/导出
 * - 编辑模式开关
 * - 变更回调 onSave / onChange
 *
 * 生产级设计：
 * - 单一数据源 annotations state，配合 annotationsRef 同步镜像
 * - 所有 CRUD 用函数式 setState，连续快速调用不会丢失更新
 * - onSave/onChange 仅在真实变化时触发；importJSON 导入时可选触发保存
 * - initialAnnotations 仅作初始值
 *
 * @version 1.1.0
 */
import { useState, useCallback, useRef, useMemo } from 'react';
import * as THREE from 'three';
import type { ModelAnnotation, AnnotationSaveMode } from './types/ModelAnnotationTypes';
import { getT } from '../../../i18n';

/** 生成唯一ID（前端通用，含进程随机段防碰撞） */
function genId(): string {
  return `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 当前时间字符串 */
function nowISO(): string {
  return new Date().toISOString();
}

export interface UseModelAnnotationsOptions {
  initialAnnotations?: ModelAnnotation[];
  saveMode?: AnnotationSaveMode;
  onSave?: (annotations: ModelAnnotation[], meta: { modelUrl: string }) => void;
  onChange?: (annotations: ModelAnnotation[]) => void;
  modelUrl: string;
}

export function useModelAnnotations({
  initialAnnotations = [],
  saveMode = 'both',
  onSave,
  onChange,
  modelUrl,
}: UseModelAnnotationsOptions) {
  const [annotations, setAnnotations] = useState<ModelAnnotation[]>(initialAnnotations);

  // ★ 同步镜像 ref：所有 CRUD 基于此做函数式更新，避免闭包过期
  const annotationsRef = useRef<ModelAnnotation[]>(initialAnnotations);
  const keepRefInSync = useCallback((next: ModelAnnotation[]) => {
    annotationsRef.current = next;
  }, []);

  const [editMode, setEditMode] = useState(false);

  // 模型对象引用（由外部注入，用于局部<->世界坐标转换）
  const modelRef = useRef<THREE.Object3D | null>(null);
  const setModelObject = useCallback((m: THREE.Object3D | null) => {
    modelRef.current = m;
  }, []);

  const meta = useMemo(() => ({ modelUrl }), [modelUrl]);

  // 保存/变更回调的 ref 镜像（避免 useEffect 闭包过期 + 循环触发）
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const saveModeRef = useRef(saveMode);
  saveModeRef.current = saveMode;

  // ★ 内部唯一更新入口：函数式更新 + 同步 ref + 通知回调
  const commit = useCallback((updater: (prev: ModelAnnotation[]) => ModelAnnotation[]) => {
    setAnnotations(prev => {
      const next = updater(prev);
      // 数据未变化时跳过通知（防御重复触发）
      if (next === prev) return prev;
      keepRefInSync(next);
      onChangeRef.current?.(next);
      if (saveModeRef.current === 'callback' || saveModeRef.current === 'both') {
        onSaveRef.current?.(next, metaRef.current);
      }
      return next;
    });
  }, [keepRefInSync]);

  // ========== CRUD（全部函数式，安全） ==========
  const addAnnotation = useCallback((partial: Partial<ModelAnnotation>): ModelAnnotation => {
    const now = nowISO();
    const ann: ModelAnnotation = {
      id: partial.id || genId(),
      title: partial.title || getT().annotationEditor.newAnnotation,
      description: partial.description || '',
      position: partial.position || [0, 0, 0],
      color: partial.color,
      icon: partial.icon,
      links: partial.links,
      image: partial.image,
      createdAt: now,
      updatedAt: now,
      // ★ 透传扩展字段（矩形热点 + 数据绑定），保持历史 pin 行为不变（type 缺省 'pin'）
      type: partial.type ?? 'pin',
      corners: partial.corners,
      binding: partial.binding,
    };
    commit(prev => [...prev, ann]);
    return ann;
  }, [commit]);

  const updateAnnotation = useCallback((id: string, patch: Partial<ModelAnnotation>) => {
    commit(prev => prev.map(a => a.id === id ? { ...a, ...patch, updatedAt: nowISO() } : a));
  }, [commit]);

  const removeAnnotation = useCallback((id: string) => {
    commit(prev => prev.filter(a => a.id !== id));
  }, [commit]);

  const clearAnnotations = useCallback(() => {
    commit(() => []);
  }, [commit]);

  /**
   * 外部设置完整列表（用于 ref.setAnnotations / importJSON）。
   * 可选参数 notify=false 时不触发 onChange/onSave（避免导入即自动保存的循环）。
   */
  const setAll = useCallback((list: ModelAnnotation[], notify = true) => {
    const normalized = Array.isArray(list) ? list : [];
    setAnnotations(prev => {
      // 浅比较防重复通知
      if (notify && prev.length === normalized.length &&
          prev.every((a, i) => a === normalized[i])) {
        return prev;
      }
      keepRefInSync(normalized);
      if (notify) {
        onChangeRef.current?.(normalized);
        if (saveModeRef.current === 'callback' || saveModeRef.current === 'both') {
          onSaveRef.current?.(normalized, metaRef.current);
        }
      }
      return normalized;
    });
  }, [keepRefInSync]);

  // ========== 数据导入导出 ==========
  const exportJSON = useCallback((): string => {
    return JSON.stringify({ version: 1, modelUrl, annotations: annotationsRef.current }, null, 2);
  }, [modelUrl]);

  const importJSON = useCallback((json: string): boolean => {
    try {
      const parsed = JSON.parse(json);
      const list = Array.isArray(parsed) ? parsed : parsed.annotations;
      if (!Array.isArray(list)) return false;
      const normalized: ModelAnnotation[] = list.map(a => ({
        id: a.id || genId(),
        title: a.title || getT().annotationEditor.unnamed,
        description: a.description || '',
        position: a.position && Array.isArray(a.position) && a.position.length === 3
          ? [a.position[0], a.position[1], a.position[2]]
          : [0, 0, 0],
        color: a.color,
        icon: a.icon,
        links: a.links,
        image: a.image,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        // ★ 透传扩展字段（矩形热点 + 数据绑定）
        type: a.type ?? 'pin',
        corners: a.corners,
        binding: a.binding,
      }));
      // 导入默认不触发保存（避免与既有数据冲突，由上层决定是否落库）
      setAll(normalized, false);
      return true;
    } catch (e) {
      console.error('[Annotations] JSON导入失败:', e);
      return false;
    }
  }, [setAll]);

  // ========== 坐标系转换（核心） ==========
  /**
   * 世界坐标 → 模型局部坐标
   * pickPoint 返回世界坐标，需逆变换为局部坐标存储，确保标注跟随模型变换
   */
  const worldToLocal = useCallback((worldPos: THREE.Vector3): THREE.Vector3 => {
    const m = modelRef.current;
    if (!m) return worldPos.clone();
    return m.worldToLocal(worldPos.clone());
  }, []);

  /** 模型局部坐标 → 世界坐标 */
  const localToWorld = useCallback((localPos: THREE.Vector3): THREE.Vector3 => {
    const m = modelRef.current;
    if (!m) return localPos.clone();
    return m.localToWorld(localPos.clone());
  }, []);

  // ========== 编辑模式 ==========
  const setEdit = useCallback((on: boolean) => setEditMode(on), []);
  const toggleEdit = useCallback(() => {
    setEditMode(prev => !prev);
    return !editMode;
  }, [editMode]);

  return {
    // 数据
    annotations,
    editMode,
    // CRUD
    addAnnotation,
    updateAnnotation,
    removeAnnotation,
    clearAnnotations,
    setAnnotations: setAll,
    // 数据导入导出
    exportJSON,
    importJSON,
    // 坐标系
    worldToLocal,
    localToWorld,
    setModelObject,
    getModelObject: () => modelRef.current,
    // 模式
    setEditMode: setEdit,
    toggleEditMode: toggleEdit,
    isEditMode: () => editMode,
  };
}

export type UseModelAnnotationsReturn = ReturnType<typeof useModelAnnotations>;
