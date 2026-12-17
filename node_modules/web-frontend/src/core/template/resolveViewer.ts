/**
 * resolveViewer — 统一版本解析层（OK 渲染引擎插件化方案 §3.9.4 / §3.12.1）
 *
 * 职责：所有官网页面（Gallery / Showcase / StreamModelCard / LegacyPage 桥接）统一从
 * 本方法取 viewer 路径，杜绝各页面各自硬编码 viewer 路径导致的"官网渲染不一致"。
 *
 * 优先级链（严格一致）：
 *   ?engine= URL 强制  >  菜单 config.render_engine  >  模板 config.render_engine（阶段 6）  >  后台全局 stable 策略  >  内置兜底
 *
 * 稳定性原则：只暴露 status='stable' 版本的 viewer_path（§3.9.5）。
 * 兼容性：旧菜单无 config.render_engine → 走全局 stable；指定 engine_key 非法 → 忽略菜单层回退全局。
 *
 * 路径规范：一律返回相对路径（/app/...），由 Vite proxy / Nginx 反代，禁止拼绝对路径
 * （Docker/WSL2 下 localhost 可能解析到虚拟网卡 IP 超时，今日 Showcase 已踩坑）。
 */

import { getEngineBase, buildApiUrl } from '../../utils/apiConfig';
import type { NavEngineConfig } from '../../types/template';

/** 后端 render_engines 表记录的精简视图（对齐 RenderEngineSchema） */
export interface RenderEngineRecord {
  engine_key: string;
  version: string;
  status: 'stable' | 'beta' | 'disabled' | string;
  priority: number;
  viewer_path: string;
  engine_kind: 'iframe' | 'spark' | 'threepipe' | string;
  entry_params?: Record<string, unknown> | null;
  /** ★ 2026-08-11：可读名称（来自 display_name 字段），用于 Tag 显示 */
  display_name?: string;
  /** 是否可被菜单/模板绑定为「渲染引擎」（false 的编辑器/工具类引擎不下拉） */
  is_bindable?: boolean;
}

/**
 * 构造引擎选择串 `<engine_key>@<version>`（无 version 时仅 key）。
 * 集中实现，禁止在业务代码散落 `lastIndexOf('@')`。
 */
export function engineIdentity(engineKey: string, version?: string | null): string {
  return version ? `${engineKey}@${version}` : engineKey;
}

/**
 * 解析引擎选择串，返回 { engine_key, version? }。
 */
export function parseEngineIdentity(identity: string): { engine_key: string; version?: string } {
  const idx = identity.lastIndexOf('@');
  if (idx <= 0) return { engine_key: identity };
  return { engine_key: identity.slice(0, idx), version: identity.slice(idx + 1) };
}

export interface ViewerResolution {
  /** 引擎类型（iframe/spark/threepipe...） */
  engineType: string;
  /** 最终使用的 viewer 相对路径 */
  viewerPath: string;
  /** 解析出的版本号（可能来自菜单/全局 stable） */
  version: string;
  /** 是否来自后台配置（false = 内置兜底） */
  fromBackend: boolean;
  /**
   * ★ 2026-08-11：引擎可读名称（来自 render_engines.display_name）。
   *   用于 Tag 显示，如 "Viewer26"、"SOG 实验引擎" 等，比 engine_key@version 更有辨识度。
   *   缺省 = undefined → 前端 fallback 到 engineKey@version。
   */
  displayName?: string;
}

export interface ResolveViewerOptions {
  /** 期望的引擎类型（iframe / playcanvas / sketchfab 等），用于按 kind 选 stable 分支 */
  engineType?: string;
  fileSize?: number;
  deviceTier?: 'high' | 'medium' | 'low';
  /** 来自 nav_menus.config.render_engine 的菜单级选配 */
  menuEngine?: NavEngineConfig | null;
  /** 阶段 6：来自 website_templates.render_engine 的模板级选配（优先级低于菜单、高于全局 stable） */
  templateEngine?: NavEngineConfig | null;
  /** URL ?engine= 强制覆盖（最高优先级）；缺省时自动从 window.location 读取 */
  urlEngineKey?: string | null;
  /**
   * ★ iframe 场景专用（2026-08-05）：
   * 返回「相对路径」（/app/...），不拼 getEngineBase() 前缀。
   * 解决 Docker/WSL2 下 getEngineBase() 返回内网虚拟网卡 IP 导致 iframe 超时的问题。
   * 仍完整走版本控制优先级链（URL > 菜单 > 模板 > 全局 stable > 兜底），只改变返回路径形式。
   * 关闭时行为不变（绝对路径，供非 iframe 场景如 <script src> 使用）。
   */
  relativePath?: boolean;
}

/**
 * 内置兜底相对路径（与后端初始 seed 的 iframe@supersplat-viewer26 一致）。
 * ★ 必须函数式求值：getEngineBase() 依赖 localStorage / window.location，
 *   模块顶层常量会在 bootstrap 写入 api_base 之前固化，导致路径永远是旧值。
 */
const FALLBACK_VIEWER_RELATIVE = '/app/supersplat-viewer26/index.html';

function builtinFallbackPath(): string {
  return `${getEngineBase()}${FALLBACK_VIEWER_RELATIVE}`;
}

/**
 * 后端 viewer_path 存的是相对路径（/app/...），需拼接引擎资源基址后才能被 iframe 加载。
 * 已是绝对地址（http/https）则原样返回，兼容后台配置 CDN 全路径的场景。
 */
export function toAbsoluteViewerPath(viewerPath: string): string {
  if (!viewerPath) return builtinFallbackPath();
  if (/^https?:\/\//i.test(viewerPath)) return viewerPath;
  const normalized = viewerPath.startsWith('/') ? viewerPath : `/${viewerPath}`;
  return `${getEngineBase()}${normalized}`;
}

/** 从 URL 读取 ?engine= 强制覆盖（SSR/无 window 时返回 null） */
function readUrlEngineKey(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const v = new URL(window.location.href).searchParams.get('engine');
    return v ? v.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/** 全局缓存后端引擎列表，避免每次渲染都请求 */
let cachedEngines: RenderEngineRecord[] | null = null;
let cacheTime = 0;
/** 同一时刻的并发请求共享同一个 Promise，避免首屏 N 张卡片打出 N 个请求 */
let inflight: Promise<RenderEngineRecord[]> | null = null;
const CACHE_TTL = 30_000; // 30s
/** 失败后的静默期，避免后端离线时每次渲染都重试造成请求风暴 */
const FAILURE_TTL = 10_000; // 10s

async function loadEngines(force = false): Promise<RenderEngineRecord[]> {
  const now = Date.now();
  if (!force && cachedEngines && now - cacheTime < (cachedEngines.length ? CACHE_TTL : FAILURE_TTL)) {
    return cachedEngines;
  }
  if (!force && inflight) return inflight;

  inflight = (async () => {
    try {
      // ★ 修复：buildApiUrl 优先读 localStorage.admin_api_base_url，
      //   当用户在内网配置过 admin_api_base_url 但当前在 localhost 访问时，会跨网络失败。
      //   改为：优先走同源相对路径（Vite proxy 转发到本地后端），失败再 fallback 到 buildApiUrl。
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
      let resp: Response;
      try {
        resp = await fetch('/api/v1/render-engines', { signal: ctrl?.signal });
      } catch (e) {
        // 同源失败（CORS/网络）时 fallback 到 buildApiUrl
        resp = await fetch(buildApiUrl('/api/v1/render-engines'), { signal: ctrl?.signal });
      }
      if (timer) clearTimeout(timer);
      if (!resp.ok) throw new Error(`render-engines ${resp.status}`);
      const json = await resp.json();
      const raw = Array.isArray(json) ? json : json?.data;
      const list: RenderEngineRecord[] = Array.isArray(raw) ? (raw as RenderEngineRecord[]) : [];
      cachedEngines = list;
      cacheTime = Date.now();
      return list;
    } catch (e) {
      console.warn('[resolveViewer] 拉取后端引擎列表失败，使用内置兜底:', e);
      // 负缓存：记录空列表 + 时间戳，FAILURE_TTL 内不再重试
      cachedEngines = [];
      cacheTime = Date.now();
      return [];
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

/**
 * 取某 engine_key 的 stable 且 priority 最高版本。
 * ★ 2026-08-16 修复：spark/threepipe 等 canvas 类引擎的 viewer_path 为 null（它们不需要 iframe viewer），
 *   原逻辑 `&& e.viewer_path` 会把它们过滤掉 → 菜单绑定 spark 解析失败 → 回退全局 stable 误用 iframe 引擎，
 *   绑定形同虚设。现在放行「无 viewer_path 但非 iframe 类」的引擎（engine_kind 非 iframe 即 canvas/脚本类）。
 */
function pickStable(engines: RenderEngineRecord[], engineKey: string): RenderEngineRecord | null {
  const candidates = engines
    .filter((e) => e.engine_key === engineKey && e.status === 'stable' && (e.viewer_path || e.engine_kind !== 'iframe'))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return candidates[0] ?? null;
}

/** 取全局 stable 且 priority 最高的引擎（策略表空时的兜底来源） */
function pickGlobalStable(engines: RenderEngineRecord[], preferredKind?: string): RenderEngineRecord | null {
  const stable = engines.filter((e) => e.status === 'stable' && e.viewer_path);
  // ★ preferredKind 优先：调用方已知确定要 iframe/playcanvas 时，优先取该 kind 的 stable，
  //   避免多稳定引擎并存时选错类型（如 StreamModelCard 传 engineType='iframe'）。
  if (preferredKind) {
    const byKind = stable
      .filter((e) => e.engine_kind === preferredKind)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    if (byKind[0]) return byKind[0];
  }
  const candidates = stable.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return candidates[0] ?? null;
}

/**
 * 统一解析 viewer 路径（唯一取路径入口）
 */
export async function resolveViewer(opts: ResolveViewerOptions = {}): Promise<ViewerResolution> {
  const { menuEngine, templateEngine } = opts;
  // ★ relativePath=true：返回相对路径（/app/...），不拼 getEngineBase() 前缀（Docker iframe 友好）
  const useRel = !!opts.relativePath;
  // urlEngineKey 未显式传入时自动从 URL 读取，保证 ?engine= 在所有调用点都是最高优先级
  const urlEngineKey = opts.urlEngineKey !== undefined ? opts.urlEngineKey : readUrlEngineKey();

  const hit = (rec: RenderEngineRecord, fallbackKey?: string): ViewerResolution => ({
    engineType: rec.engine_kind || fallbackKey || rec.engine_key,
    // ★ 2026-08-16 修复：非 iframe 引擎（spark/threepipe）无 viewer 路径，由前端 canvas 渲染，
    //   不得 fallback 到内置 iframe viewer（否则绑定 spark 却加载 viewer26，方向/能力都错位）。
    viewerPath: rec.viewer_path
      ? (useRel ? rec.viewer_path : toAbsoluteViewerPath(rec.viewer_path))
      : '',
    version: rec.version,
    fromBackend: true,
    displayName: rec.display_name,
  });

  const builtin = (engineType: string): ViewerResolution => ({
    engineType,
    viewerPath: useRel ? FALLBACK_VIEWER_RELATIVE : builtinFallbackPath(),
    version: 'builtin',
    fromBackend: false,
  });

  // 按一条引擎提示（菜单 / 模板）解析，命中返回 ViewerResolution，否则返回 null（交下级）
  const resolveByHint = async (hint: NavEngineConfig | null): Promise<ViewerResolution | null> => {
    if (!hint?.engine_key) return null;
    const engines = await loadEngines();
    // ★ 修复（2026-08-06）：版本表解析优先，hint.viewer_path 仅作最后兜底
    //   此前 viewer_path 优先导致「后台选了 engine_key + version，误填了 viewer_path」时实际加载 viewer_path
    //   指向的路径而非选中的版本，违背「按版本绑定」语义。现在：
    //   1) 先按 version + engine_key 查版本表（指定版本优先）
    //   2) 回退到 engine_key 的 stable 最高 priority
    //   3) 仅当版本表里完全没有这个 engine_key 时，才采用 hint.viewer_path（兜底）

    // 指定具体 version：精确命中即用（stable/beta 均可，仅 disabled/archived 拒绝）
    // ★ 2026-08-25 修复：原逻辑仅接受 stable 导致 beta 引擎绑定后静默回退到全局 stable，
    //   用户绑了 viewer26-beta@beta 却加载了 iframe-stable（完全不同的 viewer）。
    if (hint.version) {
      const exact = engines.find(
        (e) => e.engine_key === hint.engine_key && e.version === hint.version
      );
      if (exact && exact.status !== 'disabled' && exact.status !== 'archived'
        && (exact.viewer_path || exact.engine_kind !== 'iframe')) {
        return hit(exact, hint.engine_key);
      }
      console.warn(
        `[resolveViewer] 绑定版本不可用: ${hint.engine_key}@${hint.version}，回退该引擎 stable/beta`
      );
    }
    // 仅指定 engine_key（或上一步回退）→ 优先 stable，其次 beta（取 priority 最高）
    const stable = pickStable(engines, hint.engine_key);
    if (stable) return hit(stable, hint.engine_key);
    // ★ 2026-08-25：无 stable 时尝试 beta（纯 beta 引擎如 viewer26-beta 只有 beta 版本）
    const betaCandidate = engines
      .filter((e) => e.engine_key === hint.engine_key && e.status === 'beta' && e.viewer_path)
      .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    if (betaCandidate[0]) return hit(betaCandidate[0], hint.engine_key);
    // ★ 兜底：版本表里完全没有这个 engine_key → 才采用 hint.viewer_path（兼容自定义引擎场景）
    if (hint.viewer_path) {
      console.warn(
        `[resolveViewer] 绑定引擎未在版本表中: ${hint.engine_key}，采用 hint.viewer_path`
      );
      return {
        engineType: hint.engine_key,
        viewerPath: useRel ? hint.viewer_path : toAbsoluteViewerPath(hint.viewer_path),
        version: hint.version || 'explicit',
        fromBackend: true,
      };
    }
    console.warn(`[resolveViewer] 绑定引擎无可用 stable: ${hint.engine_key}，回退更低优先级`);
    return null;
  };

  // 1. URL ?engine= 强制（最高优先级）
  if (urlEngineKey) {
    const engines = await loadEngines();
    const forced = pickStable(engines, urlEngineKey);
    if (forced) return hit(forced, urlEngineKey);
    // 强制但后端无 stable → 退回内置兜底路径，但保留强制的 engineType
    return builtin(urlEngineKey);
  }

  // 2. 菜单 config.render_engine 指定（优先级高于模板）
  const menuRes = await resolveByHint(menuEngine || null);
  if (menuRes) return menuRes;

  // 2.5 阶段 6：模板 config.render_engine 指定（优先级高于全局 stable）
  const templateRes = await resolveByHint(templateEngine || null);
  if (templateRes) return templateRes;

  // 3. 后台全局 stable 策略（render_strategy 空时也走这里）
  const engines = await loadEngines();
  const global = pickGlobalStable(engines, opts.engineType);
  if (global) return hit(global);

  // 4. 内置兜底（离线 / 后端无数据）
  return builtin('iframe');
}

/**
 * 同步读取菜单引擎配置（无网络请求，供组件快速初始化）。
 *
 * ★ 返回值需保持引用稳定：作为 React useEffect 依赖时，每次渲染产生新对象会导致无限重解析。
 *   故对同一份 config 做 WeakMap 缓存。
 */
const menuEngineCache = new WeakMap<object, NavEngineConfig | null>();

export function readMenuEngine(
  config: Record<string, unknown> | null | undefined
): NavEngineConfig | null {
  if (!config || typeof config !== 'object') return null;
  if (menuEngineCache.has(config)) return menuEngineCache.get(config) ?? null;

  // ★ 2026-08-06 兼容：调用方来源不同，config key 风格不同：
  //   - App.tsx 的 currentNavMenuItem.config 来自 templateService.fetchNavMenus (用 fetch，不走 axios)，保持 snake_case
  //   - admin 走 axiosInstance (admin 自己的 axios)，会被 transformKeys 递归转 camelCase
  //   为兼容两种来源，优先读 snake_case，fallback 到 camelCase
  const re = (config as Record<string, any>).render_engine ?? (config as Record<string, any>).renderEngine;
  let result: NavEngineConfig | null = null;
  if (re && typeof re === 'object') {
    const engineKey = re.engine_key ?? re.engineKey;
    if (typeof engineKey === 'string' && engineKey.trim()) {
      const version = re.version;
      const viewerPath = re.viewer_path ?? re.viewerPath;
      result = {
        engine_key: engineKey.trim(),
        version: typeof version === 'string' && version ? version : undefined,
        viewer_path: typeof viewerPath === 'string' && viewerPath ? viewerPath : undefined,
      };
    }
  }
  menuEngineCache.set(config, result);
  return result;
}

/** 主动失效缓存（后台版本切换后调用，使下次 resolveViewer 立即拉新） */
export function invalidateEngineCache(): void {
  cachedEngines = null;
  cacheTime = 0;
}

/** ★ 调试钩子：暴露缓存内容到 window，便于从 console 诊断"绑定版本不可用"等问题 */
if (typeof window !== 'undefined') {
  // 暴露 invalidateEngineCache 方便在 console 手动清缓存
  (window as unknown as { __engineCacheDebug?: unknown }).__engineCacheDebug = {
    get: () => cachedEngines,
    clear: () => { cachedEngines = null; cacheTime = 0; },
    refresh: () => loadEngines(true),
    /** ★ 新增：直接 fetch 后端，不走缓存，返回原始响应（用于诊断 Vite 代理是否返回了旧数据） */
    rawFetch: async () => {
      // 优先同源（避免 buildApiUrl 在跨网/跨域时失败）
      let r: Response;
      try {
        r = await fetch('/api/v1/render-engines');
      } catch (e) {
        r = await fetch(buildApiUrl('/api/v1/render-engines'));
      }
      const j = await r.json();
      return {
        status: r.status,
        count: j?.data?.length,
        hasSupersplat: j?.data?.some((e: any) => e.engine_key === 'supersplat'),
        engines: j?.data?.map((e: any) => `${e.engine_key}@${e.version}`),
      };
    },
  };
}

/**
 * ★ 阶段 8（AI 引擎推荐）：返回当前后台真实注册的、可用（status=stable 且含 viewer_path）的引擎 key 列表。
 * 供 WebGPUDetector.recommendEngine 做「可用感知」的引擎择优，避免推荐已下线的引擎。
 * 同步读缓存（不发起网络请求）；缓存为空时回退空数组，调用方会回退到静态映射。
 */
export function getAvailableEngineKeys(): string[] {
  if (!cachedEngines || cachedEngines.length === 0) return [];
  const keys = new Set<string>();
  for (const e of cachedEngines) {
    if (e.status === 'stable' && e.viewer_path) keys.add(e.engine_key);
  }
  return Array.from(keys);
}
