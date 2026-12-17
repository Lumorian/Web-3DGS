// 统一 viewer 引擎参数（清晰度/性能）管控
// 负责：全局默认值（仅拉一次）+ 菜单级 + 单模型覆盖 的合并，并映射成 viewer26 的 URL 参数。
// 优先级：全局默认 < 后端全局默认 < 菜单级 render_config.viewerParams < 单模型 metadata_json.renderConfig.viewerParams < URL 显式覆盖

import { useEffect, useState } from 'react';
import { DEFAULT_RENDER_CONFIG, type ViewerParams } from '@/types/render-config';
import { settingsApi } from '@/admin/modules/settings/api';

// 便于各渲染组件直接从此模块取 ViewerParams 类型
export type { ViewerParams } from '@/types/render-config';

// 全局 viewerParams 模块级缓存：全站只拉一次后端渲染默认值
let cachedGlobal: ViewerParams | null = null;
let inflight: Promise<ViewerParams> | null = null;

export function getCachedGlobalViewerParams(): ViewerParams | undefined {
  return cachedGlobal ?? undefined;
}

export async function fetchGlobalViewerParams(): Promise<ViewerParams> {
  if (cachedGlobal) return cachedGlobal;
  if (!inflight) {
    inflight = settingsApi
      .getRenderDefaults()
      .then((res: any) => {
        const value = res?.data?.value || {};
        const backend = value.viewerParams && typeof value.viewerParams === 'object' ? value.viewerParams : {};
        cachedGlobal = { ...DEFAULT_RENDER_CONFIG.viewerParams, ...backend };
        return cachedGlobal as ViewerParams;
      })
      .catch(() => {
        cachedGlobal = { ...DEFAULT_RENDER_CONFIG.viewerParams };
        return cachedGlobal as ViewerParams;
      });
  }
  return inflight;
}

// 合并四层：全局默认（DEFAULT）+ 后端全局 + 菜单级 + 单模型 + URL 覆盖
export function mergeViewerParams(
  global?: ViewerParams,
  model?: ViewerParams,
  urlOverrides?: ViewerParams,
  menu?: ViewerParams,
): ViewerParams {
  return {
    ...DEFAULT_RENDER_CONFIG.viewerParams,
    ...(global || {}),
    ...(menu || {}),
    ...(model || {}),
    ...(urlOverrides || {}),
  };
}

// 把 viewerParams 映射成 viewer26 的 URL 参数
export function viewerParamsToSearchParams(vp: ViewerParams, base?: URLSearchParams): URLSearchParams {
  const p = base ? new URLSearchParams(base) : new URLSearchParams();
  if (vp.budget != null && vp.budget > 0) p.set('budget', String(vp.budget));
  if (vp.performanceMode) p.set('low', '1'); // 降分辨率/降预算（模糊）
  if (vp.forceWebgl) p.set('webgl', '1'); // 强制 WebGL（避免 WebGPU 倒立）
  if (vp.antialias) p.set('aa', '1'); // 抗锯齿
  if (vp.locklod) p.set('locklod', '1'); // 锁定最高 LOD
  if (vp.hideUi) p.set('noui', 'true'); // 隐藏 UI
  if (vp.disableAnimation) p.set('noanim', 'true'); // 关闭相机自动动画
  if (vp.fullLoad) p.set('fullload', '1'); // 首帧全加载
  return p;
}

// 在任意渲染组件内调用：返回全局默认 viewerParams（已缓存，仅首次发请求）
export function useGlobalViewerParams(): { viewerParams: ViewerParams; loading: boolean } {
  const [viewerParams, setViewerParams] = useState<ViewerParams>(
    () => getCachedGlobalViewerParams() ?? { ...DEFAULT_RENDER_CONFIG.viewerParams },
  );
  const [loading, /* setLoading */] = useState<boolean>(!cachedGlobal);
  useEffect(() => {
    let cancelled = false;
    fetchGlobalViewerParams().then((vp) => {
      if (!cancelled) setViewerParams(vp);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return { viewerParams, loading };
}

// 从模型 metadata_json 提取 renderConfig.viewerParams
export function extractViewerParams(metadataJson: any): ViewerParams | undefined {
  if (!metadataJson) return undefined;
  let m = metadataJson;
  if (typeof m === 'string') {
    try {
      m = JSON.parse(m);
    } catch {
      return undefined;
    }
  }
  return m?.renderConfig?.viewerParams;
}
