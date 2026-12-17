/**
 * PlaycanvasViewer - PlayCanvas 官方 3DGS 查看器组件
 *
 * 基于 supersplat-viewer v1.26.0 的 iframe 嵌入
 * 支持 WebGPU/WebGL2 双渲染、后处理、碰撞检测、XR
 *
 * @version 2.0.0
 */
import { useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import { getEngineBase } from '../../utils/apiConfig';

// ★ 直连后端(:8000 / 或后台配置的 api_base_url)，绕过 Vite 代理（大模型文件走代理慢 ~11 倍）
//   运行时解析，避免顶层求值早于 bootstrap 异步写入 localStorage。
function getViewerBase(customBase?: string): string {
  // ★ 2026-08-11：若传入后台绑定引擎解析出的真实 viewer 路径（/app/...），优先使用；否则默认 viewer26
  if (customBase && customBase.startsWith('/app/')) {
    return `${getEngineBase()}${customBase}`;
  }
  return `${getEngineBase()}/app/supersplat-viewer26/index.html`;
}
function getDefaultSettings(customBase?: string): string {
  if (customBase && customBase.startsWith('/app/')) {
    const dir = customBase.slice(0, customBase.lastIndexOf('/'));
    return `${getEngineBase()}${dir}/settings.json`;
  }
  return `${getEngineBase()}/app/supersplat-viewer26/settings.json`;
}

export interface PlaycanvasViewerProps {
  /** 模型文件 URL (.ply, .splat, .spz, meta.json) */
  modelUrl: string;
  /** 自定义 settings.json URL */
  settingsUrl?: string;
  /** 加载海报 URL（显示在模型加载前，提升用户体验） */
  posterUrl?: string;
  /** 是否隐藏 UI（默认 false） */
  hideUI?: boolean;
  /** 是否暂停动画（默认 false） */
  pauseAnim?: boolean;
  /** 是否显示性能统计（默认 false） */
  showStats?: boolean;
  /** 强制 WebGL（默认 false，使用 WebGPU 获得与官方一致的颜色输出） */
  forceWebGL?: boolean;
  /** 初始相机模式 */
  cameraMode?: 'orbit' | 'fly' | 'walk';
  /** 天空盒 URL（可选） */
  skyboxUrl?: string;
  /** 碰撞数据 URL（可选，用于行走模式） */
  collisionUrl?: string;
  /** 初始相机参数 JSON 字符串（viewer 格式：{"p":[x,y,z],"a":[pitch,yaw,roll],"d":dist,"f":fov}） */
  initialCamera?: string;
  /** 额外样式 */
  className?: string;
  /** viewer 就绪回调 */
  onReady?: () => void;
  /** 相机保存回调（用户点击“保存镜头”后触发） */
  onCameraSaved?: (data: CameraSavedData) => void;
  /** 缩略图截取回调（viewer 返回 base64 data URL） */
  onThumbnailCaptured?: (dataUrl: string) => void;
  /**
   * ★ 2026-08-11 打通：后台菜单绑定引擎解析出的真实 viewer 路径（相对路径 /app/...）。
   *   传入后浏览器实际加载该引擎（而非硬编码 viewer26），彻底打通"绑定即生效"。
   *   缺省 = 默认 viewer26（行为与改动前一致）。
   */
  viewerBase?: string;
  /**
   * ★ 2026-08-11：覆盖 viewer26 左上角 "SuperSplat" 品牌文字为引擎可读名称（如 Viewer26、SOG 实验引擎）。
   *   通过 ?brand= URL 参数传给 viewer26，viewer26 初始化完成后替换 #viewerBranding span 文字。
   */
  brand?: string;
}

export interface PlaycanvasViewerRef {
  /** 发送 postMessage 到 viewer */
  postMsg: (cmd: string) => void;
  /** 重新加载 */
  reload: () => void;
}

/**
 * camera-saved 消息解析后的数据结构
 */
export interface CameraSavedData {
  p: [number, number, number]; // position
  a: [number, number, number]; // angles (pitch, yaw, roll)
  d: number;                    // distance
  f: number;                    // fov
  ap?: boolean;                 // animation paused
  at?: number;                  // animation time
  cm?: string;                  // camera mode
}

export const PlaycanvasViewer = forwardRef<PlaycanvasViewerRef, PlaycanvasViewerProps>(({
  modelUrl,
  settingsUrl,
  posterUrl,
  hideUI = false,
  pauseAnim = false,
  showStats = false,
  forceWebGL = false,
  cameraMode,
  skyboxUrl,
  collisionUrl,
  initialCamera,
  className = '',
  onReady,
  onCameraSaved,
  onThumbnailCaptured,
  viewerBase,
  brand,
}, ref) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const srcRef = useRef('');

  // ★ 用 ref 保存回调，避免 useEffect 因回调变化而反复重建
  const onReadyRef = useRef(onReady);
  const onCameraSavedRef = useRef(onCameraSaved);
  const onThumbnailCapturedRef = useRef(onThumbnailCaptured);
  useEffect(() => { onReadyRef.current = onReady; }, [onReady]);
  useEffect(() => { onCameraSavedRef.current = onCameraSaved; }, [onCameraSaved]);
  useEffect(() => { onThumbnailCapturedRef.current = onThumbnailCaptured; }, [onThumbnailCaptured]);

  // ★ 强制居中：发送 frame 命令
  const frame = useCallback(() => {
    try { iframeRef.current?.contentWindow?.postMessage('frame', '*'); } catch {}
  }, []);

  // postMessage 控制
  const postMsg = useCallback((cmd: string) => {
    try { iframeRef.current?.contentWindow?.postMessage(cmd, '*'); } catch {}
  }, []);

  useImperativeHandle(ref, () => ({
    postMsg,
    reload: () => {
      if (iframeRef.current && srcRef.current) {
        iframeRef.current.src = srcRef.current;
      }
    },
  }), [postMsg]);

  // 构建 viewer URL
  const viewerSrc = (() => {
    const p = new URLSearchParams();
    p.set('content', modelUrl);
    p.set('settings', settingsUrl || getDefaultSettings(viewerBase));
    if (posterUrl) p.set('poster', posterUrl);
    if (hideUI) p.set('noui', '1');
    if (pauseAnim) p.set('noanim', '1');
    if (showStats) p.set('ministats', '1');
    if (forceWebGL) p.set('webgl', '1');
    // ★ 2026-08-11：传入 brand 参数覆盖 viewer26 左上角 SuperSplat 文字
    if (brand) p.set('brand', brand);
    if (initialCamera) {
      p.set('camera', initialCamera);
    } else if (cameraMode) {
      p.set('camera', cameraMode);
    }
    if (skyboxUrl) p.set('skybox', skyboxUrl);
    if (collisionUrl) p.set('collision', collisionUrl);
    const url = `${getViewerBase(viewerBase)}?${p.toString()}`;
    srcRef.current = url;
    return url;
  })();

  // ★ 自动居中：双重保证（viewer-loaded 响应式 + 强制轮询兜底）
  // ★ 重要：有 initialCamera 时跳过 auto-frame，避免覆盖已保存的相机位置
  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const t = timers;

    // 监听 viewer 消息
    const handler = (event: MessageEvent) => {
      if (cancelled) return;

      // 处理 camera-saved 消息（viewer 发送的相机保存数据）
      if (typeof event.data === 'string' && event.data.startsWith('camera-saved:')) {
        try {
          const jsonStr = event.data.slice('camera-saved:'.length);
          const data = JSON.parse(jsonStr) as CameraSavedData;
          onCameraSavedRef.current?.(data);
        } catch { /* 解析失败忽略 */ }
        return;
      }

      // 处理 thumbnail-data 消息（viewer 截取的缩略图 base64）
      if (typeof event.data === 'string' && event.data.startsWith('thumbnail-data:')) {
        const dataUrl = event.data.slice('thumbnail-data:'.length);
        onThumbnailCapturedRef.current?.(dataUrl);
        return;
      }

      // 有保存的相机时，不做自动居中
      if (initialCamera) return;

      if (event.data === 'viewer-loaded') {
        // viewer-loaded 在 GSplat 加载完成前发出，延迟多次重试确保生效
        [0, 500, 1500, 4000].forEach(d => {
          t.push(setTimeout(() => {
            if (!cancelled) frame();
          }, d));
        });
        onReadyRef.current?.();
      }
    };
    window.addEventListener('message', handler);

    // ★ 强制轮询 frame（即使 viewer-loaded 被跳过，也能确保镜头居中）
    //    GSplat 流式加载可能需 2-10s，0.5-5s 区间密集轮询确保 model 一加载完就居中
    if (!initialCamera) {
      // ★ 更密集的 frame 间隔：0.3s-8s 区间每 500-800ms 一次，确保 model 加载完后立即居中
      const FORCE_FRAMES = [300, 600, 1000, 1500, 2000, 2500, 3000, 3800, 4500, 5500, 7000, 8500, 10000, 13000, 16000];
      FORCE_FRAMES.forEach(delay => {
        t.push(setTimeout(() => {
          if (!cancelled) frame();
        }, delay));
      });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('message', handler);
      t.forEach(tid => clearTimeout(tid));
    };
  }, [modelUrl, frame, initialCamera]);

  // ★ iframe 自动聚焦：确保 viewer 内的键盘/鼠标事件正常工作
  // 避免父页面截取 WASD/滚轮事件导致“拖拽/缩放失灵”
  const focusIframe = useCallback(() => {
    try { iframeRef.current?.contentWindow?.focus(); } catch { /* 跨域忽略 */ }
  }, []);

  // ★ wheel 事件转发：当用户在容器上滚轮时，聚焦 iframe 使事件传递到 viewer
  // 解决“滚轮缩放经常失灵”的问题
  const handleWheel = useCallback(() => {
    focusIframe();
  }, [focusIframe]);

  return (
    <div
      className={`playcanvas-viewer ${className}`}
      style={{ width: '100%', height: '100%', position: 'relative', background: '#000', touchAction: 'none', userSelect: 'none' }}
      onMouseDown={focusIframe}
      onWheel={handleWheel}
      onContextMenu={e => e.preventDefault()}
    >
      <iframe
        ref={iframeRef}
        src={viewerSrc}
        style={{ width: '100%', height: '100%', border: 'none', display: 'block', pointerEvents: 'auto' }}
        allow="xr-spatial-tracking; fullscreen"
        onLoad={focusIframe}
      />
    </div>
  );
});

PlaycanvasViewer.displayName = 'PlaycanvasViewer';
export default PlaycanvasViewer;
