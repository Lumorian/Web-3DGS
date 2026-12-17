import type { EngineType } from '../types/showcase';
import type { ModelFormat } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

export type EngineSelectorInput = {
  format?: ModelFormat | string;
  modelUrl?: string;
  streamUrl?: string;
  modelTransform?: ModelTransformParams;
  engineHint?: EngineType | string;
  /** 是否允许使用流式渲染 */
  allowStreaming?: boolean;
  /** 用户指定的默认引擎 */
  defaultEngine?: EngineType;
  /** 是否强制忽略 modelTransform 对引擎的影响（仅用于测试） */
  ignoreTransform?: boolean;
};

const VALID_ENGINES: EngineType[] = ['spark', 'aholo', 'threepipe', 'iframe'];

/**
 * 从 URL 查询参数读取用户指定的引擎
 * 例如：?engine=spark、?engine=threepipe
 *
 * 兼容旧链接：playcanvas 与 iframe 同底，mkkellogg 已下架且 Spark 可覆盖其场景，
 * 因此映射到当前有效引擎，避免旧链接失效。
 */
export function getEngineFromUrl(): EngineType | null {
  try {
    const url = new URL(window.location.href);
    const engine = url.searchParams.get('engine');
    if (!engine) return null;
    const raw = engine.trim().toLowerCase();
    if (raw === 'playcanvas') return 'iframe';
    if (raw === 'mkkellogg') return 'spark';
    const normalized = raw as EngineType;
    if (VALID_ENGINES.includes(normalized)) return normalized;
    console.warn(`[engineSelector] 未知引擎参数: ${engine}，忽略`);
    return null;
  } catch {
    return null;
  }
}

/**
 * 从 URL 查询参数读取是否强制使用流式（用于测试）
 */
export function getForceStreamFromUrl(): boolean {
  try {
    const url = new URL(window.location.href);
    return url.searchParams.get('stream') === '1' || url.searchParams.get('forceStream') === '1';
  } catch {
    return false;
  }
}

function normalizeFormat(fmt: string | undefined): string {
  if (!fmt) return 'unknown';
  return fmt.toLowerCase().trim();
}

function getUrlExtension(url: string | undefined): string {
  if (!url) return '';
  try {
    const u = new URL(url, window.location.href);
    const pathname = u.pathname;
    const dot = pathname.lastIndexOf('.');
    return dot > 0 ? pathname.slice(dot + 1).toLowerCase().split('?')[0] : '';
  } catch {
    const dot = url.lastIndexOf('.');
    return dot > 0 ? url.slice(dot + 1).toLowerCase().split('?')[0] : '';
  }
}

function hasStreamUrl(input: EngineSelectorInput): boolean {
  return Boolean(input.streamUrl && input.streamUrl.trim().length > 0);
}

function isStreamingByUrl(input: EngineSelectorInput): boolean {
  const ext = getUrlExtension(input.modelUrl || input.streamUrl);
  return ext === 'json' || input.format === 'streaming' || Boolean(input.allowStreaming && hasStreamUrl(input));
}

/**
 * 根据模型特征选择最佳渲染引擎
 *
 * 优先级：
 * 1. URL 参数 engine=xxx（最高优先级，便于测试和链接分享）
 * 2. 模型明确指定的 engineHint
 * 3. 格式自动检测
 * 4. 方向校正需要强制使用可变换的本地引擎（Spark/Threepipe）
 */
export function selectEngineForModel(input: EngineSelectorInput): EngineType {
  // 1. URL 参数优先
  const urlEngine = getEngineFromUrl();
  if (urlEngine) return urlEngine;

  // 2. 模型指定引擎
  if (input.engineHint && VALID_ENGINES.includes(input.engineHint as EngineType)) {
    return input.engineHint as EngineType;
  }

  const fmt = normalizeFormat(input.format);

  // 3. 流式模型优先使用 iframe（iframe 无法做方向校正，所以除非 URL 强制，否则 streaming 走 iframe）
  if (isStreamingByUrl(input)) {
    return 'iframe';
  }

  // 4. 需要方向校正且非流式：强制使用 Spark（支持 modelTransform）
  if (!input.ignoreTransform && input.modelTransform && (input.modelTransform.rotation || input.modelTransform.position || input.modelTransform.scale)) {
    return input.defaultEngine || 'spark';
  }

  // 5. 格式映射
  switch (fmt) {
    case 'glb':
    case 'gltf':
      // GLB 使用 Threepipe（已修复灯光），无 Spark 时回退 threepipe
      return 'threepipe';
    case 'obj':
      return 'threepipe';
    case 'stl':
      // threepipe 没有内置 STLLoader，Spark  traditionalLoader 支持 STL
      return 'spark';
    case 'spz':
    case 'splat':
    case 'ksplat':
    case 'rad':
    case 'ply':
      // 3DGS 族 + PLY 优先 iframe/SuperSplat（原生支持、坐标系正确、规避 Spark 硬编码旋转倒立）
      return 'iframe';
    case 'fbx':
      return 'threepipe';
    default:
      break;
  }

  // 6. 根据 URL 扩展名兜底
  const ext = getUrlExtension(input.modelUrl);
  if (ext === 'glb' || ext === 'gltf') return 'threepipe';
  if (ext === 'obj') return 'threepipe';
  if (ext === 'stl') return 'spark';
  if (ext === 'spz' || ext === 'ply' || ext === 'splat' || ext === 'ksplat' || ext === 'rad') return 'iframe';
  if (ext === 'json') return 'iframe';

  // 7. 默认使用 Spark 兜底（对 3DGS 场景最友好）
  return input.defaultEngine || 'spark';
}

/**
 * 获取当前引擎在 URL 中的显示形式，便于分享链接
 */
export function buildUrlWithEngine(engine: EngineType): string {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('engine', engine);
    return url.toString();
  } catch {
    return window.location.href;
  }
}

/**
 * 清除 URL 中的引擎参数
 */
export function clearUrlEngine(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('engine');
    window.history.replaceState({}, '', url.toString());
  } catch {
    // ignore
  }
}

/**
 * 判断两个引擎选择输入是否应选择相同引擎（用于缓存/复用）
 */
export function sameEngine(a: EngineSelectorInput, b: EngineSelectorInput): boolean {
  return selectEngineForModel(a) === selectEngineForModel(b);
}

export type { EngineType };
