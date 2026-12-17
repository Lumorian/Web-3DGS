/**
 * useResolvedViewerBase — 统一解析「iframe 渲染引擎入口」的 React Hook
 *
 * 背景：后台「模型预览 Modal / 高斯泼溅预览 / 模型转换预览」三处都各自写了一遍
 *   `useEffect + useState + cancelled 守卫 + resolveViewer(...)` 的样板（~12 行），
 *   且 ModelConvertPage 还存在脆弱写法：`viewerPath.replace(/\/index\.html$/, '')`
 *   把后台完整入口砍掉再手动拼回，一旦后台 stable 引擎入口非 index.html 就 404。
 *
 * 本 Hook 作为唯一收敛点：
 *   1. 消除三处重复样板，行为统一（失败回退 / cancelled 守卫只维护一份）；
 *   2. **直接返回含入口的完整相对路径**（如 /app/<engine_key>/index.html），
 *      调用方不再做「剥离重拼」，对任意引擎入口（index.html / viewer.html / 无尾页）都健壮；
 *   3. 暴露 loading，组件可在「解析完成前」渲染骨架，避免「先回退 URL 再换源」导致的
 *      iframe 闪一下重加载（同源时不闪；换引擎时从 loading 直接出，更稳）。
 *
 * 注意：resolveViewer 内部已走「URL > 菜单 > 模板 > 全局 stable > 内置兜底」优先级链，
 * 且内置兜底引擎为 supersplat-viewer26，因此 base 永远非空、可直接用于构造 iframe src。
 */

import { useEffect, useState } from 'react';
import { resolveViewer } from './resolveViewer';

export interface UseResolvedViewerBaseResult {
  /** 含入口的完整相对路径（如 /app/supersplat-viewer26/index.html） */
  base: string;
  /** 是否仍在异步解析（解析完成前建议渲染骨架而非 iframe） */
  loading: boolean;
}

/**
 * @param engineType 期望的引擎类型，默认 'iframe'（后台全局 stable 的 iframe 引擎）。
 * @returns { base, loading }
 */
export function useResolvedViewerBase(engineType = 'iframe'): UseResolvedViewerBaseResult {
  const [base, setBase] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    resolveViewer({ engineType })
      .then((res) => {
        if (cancelled) return;
        // ★ 关键：不再剥离入口，直接用完整路径。resolveViewer 失败会自动回退内置 viewer26。
        setBase(res.viewerPath || '');
      })
      .catch((e) => {
        // resolveViewer 内部已兜底，理论上不会走到这里；保险起见保留 loading=false
        if (!cancelled) {
          console.warn('[useResolvedViewerBase] 解析失败，使用内置兜底:', e);
          setBase('');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [engineType]);

  return { base, loading };
}
