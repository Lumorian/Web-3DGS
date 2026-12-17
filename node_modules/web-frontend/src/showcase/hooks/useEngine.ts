/**
 * useEngine — React 引擎 Hook
 *
 * 封装 SparkEngineAdapter 生命周期：
 *   挂载 → 加载模型 → 渲染循环 → 组件卸载清理
 *
 * 提供 adapter / isReady / fps 供 React 组件直接使用
 */

import { useEffect, useRef, useState, useCallback } from 'react';
import { SparkEngineAdapter } from '../engine/SparkEngineAdapter';
import type { DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

interface UseEngineOptions {
  containerRef: React.RefObject<HTMLElement | null>;
  modelUrl?: string;
  modelTransform?: ModelTransformParams;
  deviceTier: DeviceTier;
  autoStart?: boolean;
}

interface UseEngineResult {
  isReady: boolean;
  fps: number;
  loadModel: (url: string, options?: { modelTransform?: ModelTransformParams }) => Promise<void>;
  setPerformanceTier: (tier: DeviceTier) => void;
}

export function useEngine(options: UseEngineOptions): UseEngineResult {
  const { containerRef, modelUrl, modelTransform, deviceTier, autoStart = true } = options;
  const adapterRef = useRef<SparkEngineAdapter | null>(null);
  const unmountedRef = useRef(false);
  const [isReady, setIsReady] = useState(false);
  const [fps, setFps] = useState(0);

  // mount / unmount（containerRef.current 作为实际依赖，而非容器引用对象）
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    unmountedRef.current = false;
    const adapter = new SparkEngineAdapter();
    adapterRef.current = adapter;

    (async () => {
      try {
        await adapter.mount(container);
        adapter.setPerformanceTier(deviceTier);
        if (!unmountedRef.current) {
          setIsReady(true);
        }
      } catch (e) {
        console.error('[useEngine] mount 失败:', e);
      }
    })();

    // FPS 轮询
    const fpsInterval = setInterval(() => {
      if (!unmountedRef.current && adapterRef.current) {
        setFps(adapterRef.current.fps);
      }
    }, 1000);

    return () => {
      unmountedRef.current = true;
      clearInterval(fpsInterval);
      adapter.unmount();
      adapterRef.current = null;
      setIsReady(false);
    };
  }, [containerRef.current, deviceTier]);

  // modelUrl 变化时加载模型
  useEffect(() => {
    if (!modelUrl || !autoStart || !adapterRef.current) return;
    (async () => {
      try {
        await adapterRef.current!.loadModel(modelUrl, { modelTransform });
      } catch (e) {
        console.error('[useEngine] loadModel 失败:', e);
      }
    })();
  }, [modelUrl, autoStart, modelTransform]);

  const loadModel = useCallback(async (url: string, opts?: { modelTransform?: ModelTransformParams }) => {
    if (!adapterRef.current) return;
    await adapterRef.current.loadModel(url, opts);
  }, []);

  const setPerformanceTier = useCallback((tier: DeviceTier) => {
    adapterRef.current?.setPerformanceTier(tier);
  }, []);

  return { isReady, fps, loadModel, setPerformanceTier };
}
