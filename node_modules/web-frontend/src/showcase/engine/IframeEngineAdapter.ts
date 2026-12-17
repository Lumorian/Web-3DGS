/**
 * IframeEngineAdapter — 封装 iframe viewer 的引擎适配器
 *
 * 特点：
 * - 接收 viewerHtml 路径（如 '/app/supersplat-viewer26/index.html'）
 * - 在 mount() 时创建 iframe 并添加到 container
 * - 通过 postMessage 与 iframe 通信（mode:orbit, frame, save-camera 等）
 * - 在 loadModel() 时通过 postMessage 发送新模型 URL
 * - 支持 iframe 内 viewer 的加载状态监听
 */

import type { EngineAdapter, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

// postMessage 消息类型
interface ViewerMessage {
  type: string;
  content?: string | object;
  value?: unknown;
  /** 额外负载（如 modelTransform） */
  payload?: Record<string, any>;
}

// iframe 加载状态回调
type LoadCallback = (loaded: boolean) => void;

export class IframeEngineAdapter implements EngineAdapter {
  private viewerHtml: string;
  private iframe: HTMLIFrameElement | null = null;
  private container: HTMLElement | null = null;
  private _fps: number = 0;
  private _isReady: boolean = false;
  private loadCallbacks: Set<LoadCallback> = new Set();
  private iframeLoadTimeout: ReturnType<typeof setTimeout> | null = null;

  // iframe Ready 状态
  private iframeReady: boolean = false;
  // 消息处理函数
  private messageHandler: ((event: MessageEvent) => void) | null = null;
  // captureFrame 相关（防止内存泄漏）
  private activeCaptureTimeout: ReturnType<typeof setTimeout> | null = null;
  private activeCaptureHandler: ((event: MessageEvent) => void) | null = null;

  get fps(): number { return this._fps; }
  get isReady(): boolean { return this._isReady; }

  constructor(viewerHtml: string) {
    this.viewerHtml = viewerHtml;
  }

  async mount(container: HTMLElement): Promise<void> {
    if (this.iframe) throw new Error('IframeEngineAdapter 已 mount');

    this.container = container;
    this.iframeReady = false;
    this._isReady = false;

    // 创建 iframe
    this.iframe = document.createElement('iframe');
    this.iframe.style.width = '100%';
    this.iframe.style.height = '100%';
    this.iframe.style.border = 'none';
    this.iframe.style.display = 'block';
    this.iframe.setAttribute('allow', 'fullscreen; xr-spatial-tracking');
    this.iframe.setAttribute('allowfullscreen', '');

    // 设置 sandbox（允许脚本和表单，但限制其他权限）
    this.iframe.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-popups allow-modals'
    );

    // 设置 referrer 策略
    this.iframe.setAttribute('referrerpolicy', 'no-referrer');

    // 监听加载状态
    this.iframe.onload = () => {
      this.iframeReady = true;
      this._isReady = true;
      this.loadCallbacks.forEach((cb) => cb(true));

      // 清除超时
      if (this.iframeLoadTimeout) {
        clearTimeout(this.iframeLoadTimeout);
        this.iframeLoadTimeout = null;
      }
    };

    this.iframe.onerror = () => {
      console.error('[IframeEngineAdapter] iframe 加载失败');
      this.loadCallbacks.forEach((cb) => cb(false));
    };

    // 添加到容器
    container.appendChild(this.iframe);

    // 设置超时
    this.iframeLoadTimeout = setTimeout(() => {
      if (!this.iframeReady) {
        console.warn('[IframeEngineAdapter] iframe 加载超时');
        this._isReady = true; // 仍标记为就绪，允许后续操作
      }
    }, 30000); // 30秒超时

    // 监听 iframe 消息
    this.setupMessageHandler();

    // 加载 viewer HTML
    this.iframe.src = this.viewerHtml;
  }

  private setupMessageHandler(): void {
    this.messageHandler = (event: MessageEvent) => {
      // 验证来源
      if (this.iframe && event.source !== this.iframe.contentWindow) {
        return;
      }

      const msg = event.data as ViewerMessage;
      if (!msg || typeof msg !== 'object') return;

      switch (msg.type) {
        case 'viewer:ready':
          this.iframeReady = true;
          this._isReady = true;
          break;

        case 'viewer:loading':
          // 加载中
          break;

        case 'viewer:loaded':
          this._isReady = true;
          this.loadCallbacks.forEach((cb) => cb(true));
          break;

        case 'viewer:error':
          console.error('[IframeEngineAdapter] Viewer 错误:', msg.content);
          break;

        case 'viewer:fps':
          this._fps = Number(msg.value) || 0;
          break;

        case 'viewer:camera':
          // 相机状态更新
          break;

        default:
          break;
      }
    };

    window.addEventListener('message', this.messageHandler);
  }

  async loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    const signal = options?.signal;
    const modelTransform = options?.modelTransform;
    if (!this.iframe) {
      throw new Error('IframeEngineAdapter 未 mount');
    }

    // 监听 abort：发送取消消息到 iframe
    if (signal) {
      const sendAbort = () => {
        this.postMessage({ type: 'viewer:abort' });
        console.log('[IframeEngineAdapter] 模型加载被取消');
      };
      if (signal.aborted) {
        sendAbort();
        return;
      }
      signal.addEventListener('abort', sendAbort, { once: true });
    }

    // 通过设置 iframe src 的 content 参数加载模型（viewer26 从 URL 读取模型路径）
    // 同时保留 postMessage 作为扩展接口（如 future 的 modelTransform、取消加载等）
    const separator = this.viewerHtml.includes('?') ? '&' : '?';
    this.iframe.src = `${this.viewerHtml}${separator}content=${encodeURIComponent(url)}`;

    // 通过 postMessage 发送模型 URL 及可选变换（iframe 内部可解析）
    this.postMessage({
      type: 'viewer:load',
      content: url,
      payload: modelTransform ? { modelTransform } : undefined,
    });
  }

  /**
   * 发送消息到 iframe（使用同源 origin，非通配符）
   */
  private postMessage(msg: ViewerMessage): void {
    if (!this.iframe?.contentWindow) {
      console.warn('[IframeEngineAdapter] iframe 未就绪，无法发送消息');
      return;
    }

    try {
      // 使用同源 origin，避免 '*' 通配符安全风险
      this.iframe.contentWindow.postMessage(msg, window.location.origin);
    } catch (e) {
      console.error('[IframeEngineAdapter] postMessage 失败:', e);
    }
  }

  /**
   * 设置相机模式
   */
  setCameraMode(mode: 'orbit' | 'fly' | 'panoramic' | 'closeup'): void {
    this.postMessage({
      type: 'viewer:mode',
      content: mode,
    });
  }

  /**
   * 截取当前帧（带清理防护）
   */
  captureFrame(): Promise<string | null> {
    // 清理上一次未完成的 capture（如果有）
    this.cleanupCapture();

    return new Promise((resolve) => {
      this.activeCaptureHandler = (event: MessageEvent) => {
        const msg = event.data as ViewerMessage;
        if (msg?.type === 'viewer:frame') {
          this.cleanupCapture();
          resolve(msg.content as string || null);
        }
      };

      window.addEventListener('message', this.activeCaptureHandler);
      this.postMessage({ type: 'viewer:frame' });

      // 超时保护
      this.activeCaptureTimeout = setTimeout(() => {
        this.cleanupCapture();
        resolve(null);
      }, 5000);
    });
  }

  private cleanupCapture(): void {
    if (this.activeCaptureHandler) {
      window.removeEventListener('message', this.activeCaptureHandler);
      this.activeCaptureHandler = null;
    }
    if (this.activeCaptureTimeout) {
      clearTimeout(this.activeCaptureTimeout);
      this.activeCaptureTimeout = null;
    }
  }

  /**
   * 保存相机状态
   */
  saveCamera(): void {
    this.postMessage({ type: 'viewer:save-camera' });
  }

  /**
   * 加载相机状态
   */
  loadCamera(state: object): void {
    this.postMessage({
      type: 'viewer:load-camera',
      content: state,
    });
  }

  /**
   * 注册加载状态回调
   */
  onLoad(callback: LoadCallback): () => void {
    this.loadCallbacks.add(callback);
    return () => this.loadCallbacks.delete(callback);
  }

  setPerformanceTier(tier: DeviceTier): void {
    // 通知 iframe 调整性能
    this.postMessage({
      type: 'viewer:performance',
      content: tier,
    });
  }

  startLoop(): void {
    // iframe 内部自己管理渲染循环
    // 只需要定期获取 FPS
    this.startFpsPolling();
  }

  private fpsIntervalId: ReturnType<typeof setInterval> | null = null;

  private startFpsPolling(): void {
    if (this.fpsIntervalId) return;

    this.fpsIntervalId = setInterval(() => {
      if (!this.iframe || !this.iframeReady) return;

      this.postMessage({ type: 'viewer:fps' });
    }, 1000);
  }

  stopLoop(): void {
    if (this.fpsIntervalId) {
      clearInterval(this.fpsIntervalId);
      this.fpsIntervalId = null;
    }
  }

  resize(w: number, h: number): void {
    // iframe 会自动适应容器大小
    // 如果需要通知 iframe 调整，可以发送消息
    if (this.iframeReady) {
      this.postMessage({
        type: 'viewer:resize',
        content: { width: w, height: h },
      });
    }
  }

  unmount(): void {
    this.stopLoop();
    this.cleanupCapture();

    // 移除消息监听
    if (this.messageHandler) {
      window.removeEventListener('message', this.messageHandler);
      this.messageHandler = null;
    }

    // 清除超时
    if (this.iframeLoadTimeout) {
      clearTimeout(this.iframeLoadTimeout);
      this.iframeLoadTimeout = null;
    }

    // 移除 iframe
    if (this.iframe && this.iframe.parentElement === this.container) {
      this.container?.removeChild(this.iframe);
    }
    this.iframe = null;
    this.container = null;
    this.loadCallbacks.clear();
    this._isReady = false;
    this.iframeReady = false;
  }
}
