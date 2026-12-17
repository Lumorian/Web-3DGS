// @ts-nocheck
/**
 * sparkLoader v2.0 — 纯函数，非 Hook
 *
 * 封装 Spark 2.0 (@sparkjsdev/spark) 三种加载方式：
 *   loadSmallSplat  → SplatMesh 直接加载
 *   loadWithLod     → SplatLoader.loadAsync(url) + parse → SplatMesh
 *   loadPagedSplat  → PagedSplats 流式加载
 *
 * ★ 基于 Spark 0.x 实际 API：
 *   - SplatLoader.loadAsync(url, onProgress) 返回 PackedSplats
 *   - SplatMesh 构造时接收 { url, onProgress, fileType, fileName }
 *   - PagedSplats 构造时接收 { rootUrl, onProgress }
 *   - PackedSplats/SplatMesh 都是 THREE.Object3D 子类
 */

import { SplatMesh, SplatLoader, PagedSplats } from '@sparkjsdev/spark';

// ─── 类型 ───

export interface PagedSplatHandle {
  paged: PagedSplats;
  loadChunk: (priority?: string[]) => Promise<void>;
  getProgress: () => number;
  dispose: () => void;
}

// ─── 默认空回调（Spark 要求 onProgress 是 function） ───

const noopProgress = () => {};

// ─── 加载函数 ───

/** 小模型直接加载（< 50MB）：SplatMesh 内部使用 SplatLoader 加载并包装 */
export async function loadSmallSplat(url: string, signal?: AbortSignal): Promise<SplatMesh> {
  const mesh = new SplatMesh({
    url,
    onProgress: noopProgress,
  });
  await mesh.initialized;
  if (signal?.aborted) {
    mesh.dispose();
    throw new DOMException('Aborted', 'AbortError');
  }
  return mesh;
}

/** 带 LoD 的智能加载（50MB ~ 500MB）：使用 SplatLoader.loadAsync 然后 parse 成 SplatMesh */
export async function loadWithLod(url: string, options?: { lod?: boolean; signal?: AbortSignal }): Promise<SplatMesh> {
  const loader = new SplatLoader();
  // ★ 关键修正：loadAsync(url, onProgress) 是位置参数，onProgress 必须是 function
  const packedSplats = await loader.loadAsync(url, noopProgress);
  if (options?.signal?.aborted) {
    loader.dispose?.();
    throw new DOMException('Aborted', 'AbortError');
  }
  // ★ loadAsync 返回 PackedSplats，必须用 loader.parse() 转换为 SplatMesh
  return loader.parse(packedSplats);
}

/** 流式渐进加载（> 500MB，需要 .RAD / meta.json 格式） */
export async function loadPagedSplat(rootUrl: string, signal?: AbortSignal): Promise<PagedSplatHandle> {
  // ★ PagedSplats 自身不是 Object3D，必须用 SplatMesh 包装才能添加到场景
  // 详见 spark.module.js: new SplatMesh({ paged: new PagedSplats({ rootUrl }) })
  const paged = new PagedSplats({
    rootUrl,
    onProgress: noopProgress,
  });

  // 获取 meta 信息（触发流式加载初始化）
  try {
    await paged.getRadMeta();
  } catch (e) {
    // 某些 .splat 文件没有 RAD meta，忽略错误继续
    console.warn('[sparkLoader] getRadMeta 失败（可能不是 RAD 格式）:', e);
  }

  if (signal?.aborted) {
    paged.dispose?.();
    throw new DOMException('Aborted', 'AbortError');
  }

  // 包装为 SplatMesh（这是 Object3D，可添加到场景）
  const mesh = new SplatMesh({ paged });

  const loadChunk = async (_priority?: string[]) => {
    // TODO: PagedSplats 内部自动按优先级加载，这是手动触发接口（待实现）
    // 当前依赖 PagedSplats 内部流式加载逻辑
  };

  const getProgress = (): number => {
    return (paged as any).loadProgress ?? 0;
  };

  const dispose = () => {
    paged.dispose?.();
    mesh.dispose?.();
  };

  // 返回的 paged 字段实际是包装后的 SplatMesh（可添加到场景）
  return { paged: mesh as unknown as PagedSplats, loadChunk, getProgress, dispose };
}

// ─── 加载策略选择 ───

export type LoadStrategy = 'small' | 'lod' | 'paged';

export function getLoaderType(url: string, fileSize?: number): LoadStrategy {
  const lower = url.toLowerCase();
  // .sog/.spz/.splat 等压缩格式 → 小文件直接加载
  if (lower.endsWith('.sog') || lower.endsWith('.spz') || lower.endsWith('.splat')) {
    return 'small';
  }
  // .RAD/meta.json 格式 → 强制流式
  if (lower.endsWith('.rad') || lower.endsWith('.json') || url.includes('meta.json')) {
    return 'paged';
  }
  // 按文件大小判断
  if (fileSize !== undefined) {
    if (fileSize > 500 * 1024 * 1024) return 'paged';
    if (fileSize > 50 * 1024 * 1024) return 'lod';
    return 'small';
  }
  // 无大小信息，默认为 lod（Spark 自动优化）
  return 'lod';
}

// ─── 统一加载入口 ───

export interface LoadResult {
  type: 'mesh' | 'paged';
  mesh?: SplatMesh;
  pagedHandle?: PagedSplatHandle;
}

export async function loadSplatModel(
  url: string,
  options?: { fileSize?: number; signal?: AbortSignal }
): Promise<LoadResult> {
  const strategy = getLoaderType(url, options?.fileSize);
  const signal = options?.signal;

  try {
    switch (strategy) {
      case 'small': {
        const mesh = await loadSmallSplat(url, signal);
        return { type: 'mesh', mesh };
      }
      case 'lod': {
        const mesh = await loadWithLod(url, { lod: true, signal });
        return { type: 'mesh', mesh };
      }
      case 'paged': {
        const pagedHandle = await loadPagedSplat(url, signal);
        return { type: 'paged', pagedHandle };
      }
    }
  } catch (e) {
    // ★ 降级重试：流式失败 → lod 重试 → small 重试
    if (strategy === 'paged') {
      console.warn('[sparkLoader] PagedSplats 失败，降级到 loadWithLod:', url);
      const mesh = await loadWithLod(url, { lod: true, signal });
      return { type: 'mesh', mesh };
    }
    if (strategy === 'lod') {
      console.warn('[sparkLoader] loadWithLod 失败，降级到 loadSmallSplat:', url);
      const mesh = await loadSmallSplat(url, signal);
      return { type: 'mesh', mesh };
    }
    throw e;
  }
}
