// 流式 3D 模型展示卡片（通用版）
// 画廊/首页/弹框通用：poster → iframe 渐进加载 → 镜头恢复 → 揭海报
import { useState, useEffect, useMemo, useRef, useCallback, createContext, useContext } from 'react';
import './StreamModelCard.css';
import type { RenderConfig } from '../../types/render-config';
import { getEngineBase } from '../../utils/apiConfig';
import type { NavEngineConfig } from '../../types/template';
// ★ 统一版本解析层（OK 渲染引擎插件化方案 §3.9.4）：首页/画廊的流式卡片必须从此取路径，
//   否则会绕过后台菜单引擎版本绑定（HomePage 此前就因未透传 menuEngine 而永远用 viewer26）。
import { resolveViewer } from '../../core/template/resolveViewer';
import { usePageContext } from '../../core/template/PageContext';
import { getT } from '../../i18n';

export type StreamPhase = 'idle' | 'connecting' | 'rendering' | 'settling' | 'ready' | 'error';

export interface StreamCacheEntry {
  phase: StreamPhase;
  readyAt?: number;
}

export interface StreamCacheValue {
  get: (key: string) => StreamCacheEntry | undefined;
  set: (key: string, entry: StreamCacheEntry) => void;
  hasReady: (key: string) => boolean;
}

const StreamCacheContext = createContext<StreamCacheValue | null>(null);

export { StreamCacheContext };

export function useStreamCache(): StreamCacheValue {
  const ctx = useContext(StreamCacheContext);
  // 无 provider 时返回 noop，保证 StreamModelCard 单独使用也能正常工作
  if (!ctx) {
    const noopCache = new Map<string, StreamCacheEntry>();
    return {
      get: (key: string) => noopCache.get(key),
      set: (key: string, entry: StreamCacheEntry) => { noopCache.set(key, entry); },
      hasReady: (key: string) => {
        const e = noopCache.get(key);
        return e?.phase === 'ready' || e?.phase === 'settling';
      },
    };
  }
  return ctx;
}

export function StreamCacheProvider({ children }: { children: React.ReactNode }) {
  const cacheRef = useRef(new Map<string, StreamCacheEntry>());

  const value = useMemo<StreamCacheValue>(() => ({
    get: (key: string) => cacheRef.current.get(key),
    set: (key: string, entry: StreamCacheEntry) => { cacheRef.current.set(key, entry); },
    hasReady: (key: string) => {
      const e = cacheRef.current.get(key);
      return e?.phase === 'ready' || e?.phase === 'settling';
    },
  }), []);

  return (
    <StreamCacheContext.Provider value={value}>
      {children}
    </StreamCacheContext.Provider>
  );
}

const FRAME_DELAYS = [300, 800, 2000, 4000];

// 流式查看器入口： supersplat-viewer 流式分支
// ★ 直连后端(:8000 / 或后台配置的 api_base_url)，绕过 Vite 代理（大 .webp 走代理慢 ~11 倍）
//   注意：不能在模块顶层求值（bootstrap 的 applyServerEndpoint 是异步的，
//   顶层求值会早于 localStorage 写入），改为运行时函数，每次取最新被地址。
export function getViewerBase(): string {
  return `${getEngineBase()}/app/supersplat-viewer26/index.html`;
}

export interface StreamModelSource {
  id: string;
  name: string;
  streamUrl?: string;       // 流式入口地址（meta.json 或 manifest）
  modelUrl?: string;        // 静态回退地址
  thumbnailUrl?: string;
  category?: string;
  categoryIcon?: string;
  categoryLabel?: string;
  cameraParams?: string;
  hasStreaming?: boolean;   // 是否已生成流式资源
}

export interface StreamModelCardProps {
  model: StreamModelSource;
  autoPlay?: boolean;
  autoRotate?: boolean;     // 是否自动旋转（传递给 viewer）
  autoRotateSpeed?: number; // 自动旋转速度
  readOnly?: boolean;
  onReady?: () => void;
  onError?: (error?: string) => void;
  className?: string;
  /** 单模型渲染覆盖配置（来自 metadata_json.renderConfig）；仅显式设置的字段会生效 */
  renderConfig?: RenderConfig;
  /**
   * ★ 菜单级引擎版本选配（OK 渲染引擎插件化方案 §3.9.6）：来自 nav_menus.config.render_engine。
   *   传入后本卡片的 iframe 路径由 resolveViewer 解析（受 URL ?engine= > 菜单 > 全局 stable > 兜底 控制），
   *   使后台菜单绑定的引擎版本对首页流式卡片生效。不传则跟随全局 stable（默认 viewer26）。
   */
  menuEngine?: NavEngineConfig | null;
}

// 计算"完整 bbox 帧相机"：与官方 viewer26 的 createFrameCamera 同款公式，
// 用于在缺少用户已保存镜头时，给流式模型固化一个稳定相机，避免加载期
// bbox 增量触发 figure-8 飘移动画 -> 末帧跳变到"萎缩一团"。
// 取 bbox：SOG(meta.json) -> means.mins/maxs；Streamed SOG(lod-meta.json) -> tree.bound.min/max
export interface FrameCamera { position: number[]; target: number[]; fov: number; }
const DEFAULT_FOV = 55;
export async function computeFrameCamera(metaUrl: string): Promise<FrameCamera | null> {
  try {
    const abs = metaUrl.startsWith('http') ? metaUrl : `${window.location.origin}${metaUrl.startsWith('/') ? '' : '/'}${metaUrl}`;
    const res = await fetch(abs);
    if (!res.ok) return null;
    const json = await res.json();
    let min: number[] | undefined, max: number[] | undefined;
    if (json?.means?.mins && json?.means?.maxs) {
      min = json.means.mins; max = json.means.maxs;
    } else if (json?.tree?.bound?.min && json?.tree?.bound?.max) {
      min = json.tree.bound.min; max = json.tree.bound.max;
    }
    if (!min || !max) return null;
    const center = [ (min[0]+max[0])/2, (min[1]+max[1])/2, (min[2]+max[2])/2 ];
    const he = [ (max[0]-min[0])/2, (max[1]-min[1])/2, (max[2]-min[2])/2 ];
    const halfLen = Math.hypot(he[0], he[1], he[2]);
    const fov = DEFAULT_FOV * Math.PI / 180;
    const distance = halfLen / Math.sin(fov / 2);
    const dir = [2, 1, 2]; const dlen = Math.hypot(dir[0], dir[1], dir[2]);
    const pos = [
      center[0] + dir[0]/dlen * distance,
      center[1] + dir[1]/dlen * distance,
      center[2] + dir[2]/dlen * distance,
    ];
    return { position: pos, target: center, fov: DEFAULT_FOV };
  } catch { return null; }
}

// 构造 iframe 加载地址：统一通过查询参数把流式 url / 缩略图 / 相机参数传给 viewer
export function buildViewerSrc(
  streamUrl: string,
  thumbnailUrl?: string,
  cameraParams?: string,
  isModal?: boolean,
  autoRotate?: boolean,
  autoRotateSpeed?: number,
  renderConfig?: RenderConfig,
  fallbackCamera?: FrameCamera | null,
  viewerBase: string = getViewerBase()
): string {
  const url = new URL(viewerBase, window.location.origin);
  // ★ 引擎(supersplat-viewer26/index.html)只读 ?content= 参数，之前用 url= 引擎不识别，
  //   会回退到默认 ./scene.compressed.ply 场景。修正为 content=。
  url.searchParams.set('content', streamUrl);
  if (thumbnailUrl) {
    url.searchParams.set('poster', thumbnailUrl);
  }
  // 优先用用户已保存镜头(cameraParams)，否则用 bbox 固化兜底相机(fallbackCamera)
  const cam = cameraParams || (fallbackCamera ? JSON.stringify(fallbackCamera) : undefined);
  if (cam) {
    url.searchParams.set('camera', cam);
  }
  // ★ 叠加"编辑渲染"配置（单模型覆盖）：仅当管理员显式设置时才覆盖，避免影响 Showcase 已保存镜头
  if (renderConfig?.camera?.fov != null) {
    let camObj: Record<string, any> = {};
    if (cameraParams) {
      try { camObj = JSON.parse(cameraParams); } catch { camObj = {}; }
    }
    camObj = { ...camObj, f: renderConfig.camera.fov };
    url.searchParams.set('camera', JSON.stringify(camObj));
  }
  // ★ 模型变换（旋转/位置/缩放）：修正数据源坐标系导致的倒立/侧躺/偏移
  if (renderConfig?.modelTransform) {
    url.searchParams.set('modelTransform', JSON.stringify(renderConfig.modelTransform));
  }
  if (isModal) {
    url.searchParams.set('modal', '1');
  }
  if (autoRotate) {
    url.searchParams.set('autorotate', '1');
    if (autoRotateSpeed && autoRotateSpeed > 0) {
      url.searchParams.set('autorotateSpeed', String(autoRotateSpeed));
    }
  }
  return url.toString();
}

export function StreamModelCard({
  model,
  autoPlay = false,
  autoRotate = false,
  autoRotateSpeed = 1.0,
  readOnly = false,
  onReady,
  onError,
  className = '',
  menuEngine = null,
  renderConfig,
}: StreamModelCardProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const streamCache = useStreamCache();
  const t = getT();
  const modelId = model.id || model.modelUrl || '';

  const cachedEntry = streamCache.get(modelId);
  const initialPhase: StreamPhase = cachedEntry?.phase || 'idle';

  const [phase, setPhase] = useState<StreamPhase>(initialPhase);

  // ★ 阶段 7：消费模板级引擎（来自 context.templateEngine），优先级低于菜单级 menuEngine
  const templateEngine = usePageContext()?.templateEngine ?? null;

  // ★ 统一版本解析层（§3.9.4）：首屏用内置兜底路径（getViewerBase=viewer26），
  //   解析完成后升级到菜单/全局 stable 指定的版本。与 GalleryPage 模式一致。
  //   ★ 阶段 7：同时透传 templateEngine（模板级引擎），resolveViewer 优先级链处理 菜单 > 模板 > 全局。
  //   依赖用原始值（engine_key/version/viewer_path）入依赖，避免对象引用导致无限重解析。
  const [viewerBase, setViewerBase] = useState<string>(getViewerBase());
  const meKey = menuEngine?.engine_key ?? '';
  const meVer = menuEngine?.version ?? '';
  const mePath = menuEngine?.viewer_path ?? '';
  const tplKey = templateEngine?.engine_key ?? '';
  const tplVer = templateEngine?.version ?? '';
  useEffect(() => {
    let cancelled = false;
    resolveViewer({ engineType: 'iframe', menuEngine, templateEngine: tplKey ? { engine_key: tplKey, version: tplVer || undefined } : null })
      .then((res) => { if (!cancelled) setViewerBase(res.viewerPath || getViewerBase()); })
      .catch(() => { /* 解析失败保持兜底 */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meKey, meVer, mePath, tplKey, tplVer]);
  const phaseRef = useRef<StreamPhase>(phase);
  const hasFirstFrameRef = useRef(false);
  const mountTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frameTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => { phaseRef.current = phase; }, [phase]);

  const isReady = phase === 'ready';
  const isError = phase === 'error';
  const hasFirstFrame = hasFirstFrameRef.current || isReady;

  // 实际使用的流式 url：优先 streamUrl，回退 modelUrl（meta.json 后缀智能判断）
  const streamUrl = useMemo(() => {
    if (model.streamUrl) return model.streamUrl;
    if (model.modelUrl) {
      // 如果 modelUrl 本身是 meta.json / manifest.json 或 viewer 入口，可直接复用
      if (/\.(meta|manifest)\.json(\?.*)?$|supersplat-viewer/i.test(model.modelUrl)) {
        return model.modelUrl;
      }
    }
    return '';
  }, [model.streamUrl, model.modelUrl]);

  const shouldMount = autoPlay && !!streamUrl;

  // ★ 方案 A：流式模型无用户保存镜头时，预取 meta.json 算 bbox 固化相机兜底，
  //   避免引擎按增量 bbox 自动 fit 触发 figure-8 飘移 -> 末帧跳到萎缩一团。
  const [fallbackCamera, setFallbackCamera] = useState<FrameCamera | null>(null);
  useEffect(() => {
    if (!streamUrl || model.cameraParams) { setFallbackCamera(null); return; }
    let alive = true;
    computeFrameCamera(streamUrl).then(c => { if (alive) setFallbackCamera(c); }).catch(() => {});
    return () => { alive = false; };
  }, [streamUrl, model.cameraParams]);

  const posterUrl = model.thumbnailUrl || '/images/placeholder-3d.png';
  const categoryIcon = model.categoryIcon || '📦';
  const categoryLabel = model.categoryLabel || model.category || '3D';

  // 挂载 iframe 后进入 connecting
  useEffect(() => {
    if (!shouldMount) {
      if (phaseRef.current !== 'idle' && phaseRef.current !== 'error') {
        setPhase('idle');
      }
      return;
    }
    if (phaseRef.current === 'ready' || phaseRef.current === 'connecting' || phaseRef.current === 'rendering' || phaseRef.current === 'settling') {
      return;
    }
    setPhase('connecting');
  }, [shouldMount]);

  // 监听 viewer 的 postMessage
  useEffect(() => {
    if (!shouldMount) return;

    const handler = (event: MessageEvent) => {
      const { data } = event;
      if (!data || typeof data !== 'object') return;
      const { type, errMsg } = data;

      if (type === 'viewer:ready') {
        // 告诉 viewer 恢复镜头（如果有 cameraParams）
        if (iframeRef.current?.contentWindow) {
          try {
            iframeRef.current.contentWindow.postMessage({ type: 'restore-camera' }, '*');
          } catch {}
        }
        return;
      }

      if (type === 'viewer:first-frame') {
        hasFirstFrameRef.current = true;
        if (phaseRef.current === 'connecting' || phaseRef.current === 'rendering') {
          finalize();
        }
        return;
      }

      if (type === 'camera-restored') {
        if (phaseRef.current === 'settling') {
          finalize();
        }
        return;
      }

      // 只有显式的 viewer:error 才视为致命错误，避免 errMsg 空字符串/日志误杀
      if (type === 'viewer:error') {
        const message = typeof errMsg === 'string' && errMsg ? errMsg : 'viewer error';
        console.warn('[StreamModelCard] viewer error', message);
        setPhase('error');
        onError?.(message);
        return;
      }

    };

    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [shouldMount]);

  // 兜底 timer：连接 3s 未收到 first-frame 视为进入 rendering
  useEffect(() => {
    if (phase === 'connecting') {
      mountTimerRef.current = setTimeout(() => {
        setPhase(prev => prev === 'connecting' ? 'rendering' : prev);
      }, 3000);
      return () => {
        if (mountTimerRef.current) clearTimeout(mountTimerRef.current);
      };
    }
  }, [phase]);

  // 多帧兜底：rendering 后按梯度时间尝试 finalize
  useEffect(() => {
    if (phase === 'rendering') {
      frameTimersRef.current.forEach(t => clearTimeout(t));
      frameTimersRef.current = FRAME_DELAYS.map(delay =>
        setTimeout(() => {
          if (phaseRef.current === 'rendering') {
            finalize();
          }
        }, delay)
      );
      return () => frameTimersRef.current.forEach(t => clearTimeout(t));
    }
  }, [phase]);

  const finalize = useCallback(() => {
    if (phaseRef.current === 'ready') return;
    setPhase('settling');

    // settling 最多 3s，超时强制 ready
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    settleTimerRef.current = setTimeout(() => {
      setPhase(prev => (prev === 'settling' ? 'ready' : prev));
    }, 3000);

    // 同步更新缓存
    streamCache.set(modelId, { phase: 'settling', readyAt: Date.now() });
  }, [modelId, streamCache]);

  useEffect(() => {
    if (phase === 'ready') {
      streamCache.set(modelId, { phase: 'ready', readyAt: Date.now() });
      onReady?.();
    }
  }, [phase, modelId, onReady, streamCache]);

  // 清理所有 timer
  useEffect(() => {
    return () => {
      if (mountTimerRef.current) clearTimeout(mountTimerRef.current);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      frameTimersRef.current.forEach(t => clearTimeout(t));
    };
  }, []);

  if (!streamUrl) {
    return (
      <div className={`stream-model-card stream-model-card--error ${className}`}>
        <div className="stream-model-card__poster stream-model-card__poster--visible">
          <img src={posterUrl} alt={model.name} className="stream-model-card__thumb" />
          <div className="stream-model-card__meta">
            <span className="stream-model-card__icon">{categoryIcon}</span>
            <span className="stream-model-card__label">{categoryLabel}</span>
          </div>
          <div className="stream-model-card__error">{t.system.streamUrlMissing}</div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={[
        'stream-model-card',
        isReady ? 'loaded' : '',
        isError ? 'error' : '',
        hasFirstFrame ? 'has-first-frame' : '',
        phase === 'settling' ? 'settling' : '',
        readOnly ? 'stream-model-card--readonly' : '',
        className,
      ].filter(Boolean).join(' ')}
    >
      {!isReady && !isError && (
        <div className="stream-model-card__poster stream-model-card__poster--visible">
          <img src={posterUrl} alt={model.name} className="stream-model-card__thumb" />
          <div className="stream-model-card__meta">
            <span className="stream-model-card__icon">{categoryIcon}</span>
            <span className="stream-model-card__label">{categoryLabel}</span>
          </div>
          <div className="stream-model-card__spinner" />
          <div className="stream-model-card__status">
            {phase === 'idle' && t.system.waitingToPlay}
            {phase === 'connecting' && t.system.connectingStream}
            {phase === 'rendering' && t.system.renderingFirstFrame}
            {phase === 'settling' && t.system.restoringCamera}
          </div>
        </div>
      )}

      {isError && (
        <div className="stream-model-card__poster stream-model-card__poster--visible">
          <img src={posterUrl} alt={model.name} className="stream-model-card__thumb" />
          <div className="stream-model-card__meta">
            <span className="stream-model-card__icon">{categoryIcon}</span>
            <span className="stream-model-card__label">{categoryLabel}</span>
          </div>
          <div
            className="stream-model-card__error"
            title={hasFirstFrame ? getT().viewer.streamRenderedHint : getT().viewer.clickRetry}
            onClick={() => {
              if (hasFirstFrame) {
                // 已渲染：关闭错误提示，保留 iframe 交互
                setPhase(isReady ? 'ready' : 'rendering');
              } else {
                // 未渲染：重试
                setPhase('idle');
                requestAnimationFrame(() => setPhase('connecting'));
              }
            }}
          >
            {hasFirstFrame ? t.system.loadErrorContinue : t.system.loadFailedRetry}
          </div>
        </div>
      )}

      {shouldMount && (
        <iframe
          ref={iframeRef}
          className="stream-model-card__iframe"
          src={buildViewerSrc(streamUrl, model.thumbnailUrl, model.cameraParams, false, autoRotate, autoRotateSpeed, renderConfig, fallbackCamera, viewerBase)}
          title={model.name}
          allow="autoplay; fullscreen"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-popups"
          onError={() => {
            console.warn('[StreamModelCard] iframe onError');
            setPhase('error');
            onError?.('iframe load failed');
          }}
        />
      )}

      {/* ready 后的轻覆盖层，在 settling 期间保持海报可见 */}
      <div className={`stream-model-card__overlay ${isReady ? 'stream-model-card__overlay--hidden' : ''}`} />
    </div>
  );
}

export default StreamModelCard;
