/**
 * useSplatCamera — 相机状态管理 Hook
 *
 * 自动保存/恢复相机视角，支持 history.replaceState 持久化
 * 保存时机：停止交互 3s / 关闭详情页 / 切换引擎
 */

import { useCallback, useRef } from 'react';
import type { CameraState } from '../types/showcase';
import { useShowcaseStore } from '../store/useShowcaseStore';

const STORAGE_KEY = 'showcase_camera';

function saveToStorage(state: CameraState) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* Storage 不可用时静默忽略 */ }
}

function loadFromStorage(): CameraState | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed.position) && parsed.position.length === 3 &&
      Array.isArray(parsed.target) && parsed.target.length === 3 &&
      typeof parsed.zoom === 'number'
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

const DEFAULT_CAMERA: CameraState = { position: [0, 0, 5], target: [0, 0, 0], zoom: 1 };

export function useSplatCamera() {
  const storeCam = useShowcaseStore((s) => s.camera);
  const setStoreCam = useShowcaseStore((s) => s.setCamera);
  const resetStoreCam = useShowcaseStore((s) => s.resetCamera);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 保存：立即 + 存储
  const save = useCallback((state: CameraState) => {
    setStoreCam(state);
    saveToStorage(state);
  }, [setStoreCam]);

  // 恢复：优先从 URL，其次 sessionStorage，最后默认
  const restore = useCallback((): CameraState => {
    // 尝试从 URL hash 恢复
    try {
      const hash = window.location.hash;
      if (hash.startsWith('#camera=')) {
        const parsed = JSON.parse(decodeURIComponent(hash.slice(8)));
        if (parsed.position && parsed.target && parsed.zoom !== undefined) {
          save(parsed);
          return parsed;
        }
      }
    } catch { /* ignore */ }

    // 尝试从 sessionStorage 恢复
    const stored = loadFromStorage();
    if (stored) {
      setStoreCam(stored);
      return stored;
    }

    return DEFAULT_CAMERA;
  }, [save, setStoreCam]);

  // 停止交互 3s 后自动保存
  const scheduleAutoSave = useCallback((state: CameraState) => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      save(state);
    }, 3000);
  }, [save]);

  // 关闭详情/切换引擎时立即保存
  const saveImmediately = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    save(storeCam);
  }, [save, storeCam]);

  // 重置到默认
  const reset = useCallback(() => {
    resetStoreCam();
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
  }, [resetStoreCam]);

  return { camera: storeCam, save, restore, reset, scheduleAutoSave, saveImmediately };
}
