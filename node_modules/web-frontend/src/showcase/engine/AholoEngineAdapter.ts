// @ts-nocheck
/**
 * Aholo Viewer 引擎适配器
 * 
 * 基于群核科技 @manycore/aholo-viewer v1.5.1
 * 核心能力：10亿+ splats、chunk-LOD、渲染速度是 Spark 的 2-3 倍
 * 
 * 支持格式：.ply, .spz, .splat, .ksplat, .sog, .lcc (LoD JSON)
 * 
 * 完整实现 EngineAdapter 接口，支持 mount/unmount/loadModel/resize 等标准方法
 */
import type { EngineAdapter, EngineInitConfig, ModelSource, EngineStatus, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

// ─── 渲染质量常量 ───
const QUALITY_PRESETS: Record<DeviceTier, { maxShDegree: number; maxTextureSize: number }> = {
  high:   { maxShDegree: 3, maxTextureSize: 8192 },
  medium: { maxShDegree: 2, maxTextureSize: 4096 },
  low:    { maxShDegree: 1, maxTextureSize: 2048 },
};

// ─── Orbit Controls (built-in — CameraControl not exported from npm) ───
interface OrbitState {
  isDragging: boolean;
  isPanning: boolean;
  lastX: number;
  lastY: number;
  spherical: { theta: number; phi: number; radius: number };
  target: [number, number, number];
  minRadius: number;
  maxRadius: number;
  rotateSpeed: number;
  panSpeed: number;
  zoomSpeed: number;
  damping: number;
}

/** 夹值结构的快照 */
interface SphericalSnapshot {
  theta: number;
  phi: number;
  radius: number;
}

export class AholoEngineAdapter implements EngineAdapter {
  readonly id = 'aholo';
  readonly name = 'Aholo Viewer';
  readonly version = '1.5.1';
  readonly supportedFormats = ['.ply', '.spz', '.splat', '.ksplat', '.sog', '.lcc'];

  private viewer: any = null;
  private scene: any = null;
  private camera: any = null;
  private container: HTMLDivElement | null = null;
  private orbit: OrbitState | null = null;
  private animFrameId: number | null = null;
  private disposed = false;
  private statusCallback: ((status: EngineStatus) => void) | null = null;
  private progressCallback: ((pct: number) => void) | null = null;
  private _tier: DeviceTier = 'high';
  private _fps = 0;
  private _fpsFrameCount = 0;
  private _fpsLastTime = 0;
  private _loopRunning = false;
  private _orbitListeners: Record<string, EventListener> = {};

  // ─── EngineAdapter 接口实现 ───

  /** @inheritdoc — 挂载到 DOM 容器 */
  async mount(container: HTMLElement): Promise<void> {
    return this.initialize(container as HTMLDivElement);
  }

  /** @inheritdoc — 加载模型（匹配接口签名） */
  async loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    const signal = options?.signal;
    const name = url.split('/').pop() || url;
    return this._loadModelInternal({ url, name }, signal);
  }

  /** @inheritdoc — 设置性能等级 */
  setPerformanceTier(tier: DeviceTier): void {
    this._tier = tier;
    // 如果已渲染，可在下次加载模型时自动应用质量预设
  }

  /** @inheritdoc — 启动渲染循环 */
  startLoop(): void {
    if (this._loopRunning || this.disposed) return;
    this._loopRunning = true;
    const tick = () => {
      if (!this._loopRunning || this.disposed) return;
      this._fpsFrameCount++;
      const now = performance.now();
      if (now - this._fpsLastTime >= 1000) {
        this._fps = this._fpsFrameCount;
        this._fpsFrameCount = 0;
        this._fpsLastTime = now;
      }
      this.viewer?.requestRender();
      this.animFrameId = requestAnimationFrame(tick);
    };
    tick();
  }

  /** @inheritdoc — 停止渲染循环（不销毁资源） */
  stopLoop(): void {
    this._loopRunning = false;
    if (this.animFrameId !== null) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }
  }

  /** @inheritdoc — 调整视口 */
  resize(w: number, h: number): void {
    if (this.camera && h > 0) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix?.();
    }
    this.requestRender();
  }

  /** @inheritdoc — 卸载引擎 */
  unmount(): void {
    this.dispose();
  }

  /** @inheritdoc — 就绪状态 */
  get isReady(): boolean {
    return !this.disposed && this.viewer !== null;
  }

  /** @inheritdoc — 实时帧率 */
  get fps(): number {
    return this._fps;
  }

  /** @inheritdoc — 获取相机状态 */
  getCameraState(): { position: [number, number, number]; target: [number, number, number] } | null {
    if (!this.camera) return null;
    const pos: [number, number, number] = [
      this.camera.position?.x ?? 0,
      this.camera.position?.y ?? 0,
      this.camera.position?.z ?? 0,
    ];
    const target = this.orbit?.target ?? [0, 0, 0];
    return { position: pos, target: target as [number, number, number] };
  }

  // ─── 扩展方法（非接口，但被其他模块使用） ───

  async initialize(container: HTMLDivElement, config?: EngineInitConfig): Promise<void> {
    this.container = container;
    this._emitStatus('loading', '初始化 Aholo Viewer...');

    try {
      const { createViewer, Scene3D, PerspectiveCamera } = await import('@manycore/aholo-viewer');

      this.viewer = createViewer(
        `web3d-aholo-${Date.now()}`,
        container,
        { antialiasing: config?.antialias ?? true, alpha: true },
      );

      this.scene = new Scene3D();
      this.camera = new PerspectiveCamera(
        config?.camera?.fov ?? 55,
        container.clientWidth / (container.clientHeight || 1),
        config?.camera?.near ?? 0.01,
        config?.camera?.far ?? 2000,
      );

      if (config?.camera?.position) {
        this.camera.position.set(
          config.camera.position[0],
          config.camera.position[1],
          config.camera.position[2],
        );
      }

      this.viewer.setScene(this.scene);
      this.viewer.setCamera(this.camera);
      this.setupOrbitControls(container);
      this.startLoop();

      this._emitStatus('ready', 'Aholo Viewer 就绪');
    } catch (error: any) {
      this._emitStatus('error', `初始化失败: ${error.message}`);
      throw error;
    }
  }

  /** 加载模型文件（File 对象） */
  async loadModelFromFile(file: File): Promise<void> {
    if (!this.viewer || !this.scene || this.disposed) {
      throw new Error('Aholo 引擎未初始化');
    }

    this._emitStatus('loading', `正在加载文件: ${file.name}`);

    try {
      const { SplatLoader, SplatUtils } = await import('@manycore/aholo-viewer');

      const probeBytes = await file.slice(0, 16).arrayBuffer();
      const probe = new Uint8Array(probeBytes);
      const fileType = SplatLoader.detectSplatFileType(file.name, probe);

      if (!fileType) {
        throw new Error(`无法识别的文件格式: ${file.name}`);
      }

      const quality = QUALITY_PRESETS[this._tier];
      const splatData = await SplatLoader.parseSplatData(fileType, file, undefined, {
        maxShDegree: quality.maxShDegree,
        maxTextureSize: quality.maxTextureSize,
      });

      this.progressCallback?.(60);

      const splat = await SplatUtils.createSplat(splatData);
      splat.autoFreeResourceOnGpuPacked = true;
      this.scene.add(splat);

      this.fitCameraToSplat(splatData);
      this.progressCallback?.(100);

      this._emitStatus('ready', `文件加载完成: ${file.name}`);
    } catch (error: any) {
      this._emitStatus('error', `文件加载失败: ${error.message}`);
      throw error;
    }
  }

  unloadModel(): void {
    if (!this.scene) return;
    while (this.scene.children?.length > 0) {
      this.scene.remove(this.scene.children[0]);
    }
    this._emitStatus('ready', '模型已卸载');
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.removeOrbitListeners();
    this.viewer?.dispose?.();
    this.viewer = null;
    this.scene = null;
    this.camera = null;
    this.container = null;
    this.orbit = null;
  }

  onStatus(callback: (status: EngineStatus) => void): void {
    this.statusCallback = callback;
  }

  onProgress(callback: (pct: number) => void): void {
    this.progressCallback = callback;
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.container?.querySelector('canvas') || null;
  }

  takeSnapshot(): string | null {
    const canvas = this.getCanvas();
    return canvas?.toDataURL('image/png') || null;
  }

  // ─── Camera Controls ───

  resetCamera(): void {
    if (!this.camera || !this.container) return;
    this.camera.position.set(0, 1.5, 5);
    if (this.orbit) {
      this.orbit.spherical = { theta: 0, phi: Math.PI / 4, radius: 5 };
      this.orbit.target = [0, 0, 0];
    }
    this.requestRender();
  }

  // ─── Private Methods ───

  /** 内部统一加载方法 — 支持 URL / File / AbortSignal / 动态质量预设 */
  private async _loadModelInternal(source: ModelSource, signal?: AbortSignal): Promise<void> {
    if (!this.viewer || !this.scene || this.disposed) {
      throw new Error('Aholo 引擎未初始化');
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    this._emitStatus('loading', `正在加载模型: ${source.name || source.url}`);
    this.progressCallback?.(0);

    const quality = QUALITY_PRESETS[this._tier];
    const onAbort = () => { this.progressCallback?.(0); };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const { SplatLoader, SplatUtils } = await import('@manycore/aholo-viewer');

      const probe = await this.fetchProbe(source.url, signal);
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const fileType = SplatLoader.detectSplatFileType(source.name || source.url, probe);

      if (!fileType) {
        throw new Error(
          `无法识别的文件格式: ${source.name || source.url}。支持的格式: ${this.supportedFormats.join(', ')}`,
        );
      }
      console.log(`[Aholo] 检测到文件类型: ${fileType.label || fileType.id}`, fileType);

      this.progressCallback?.(10);
      const splatData = await SplatLoader.parseSplatData(fileType, source.url, signal, {
        maxShDegree: quality.maxShDegree,
        maxTextureSize: quality.maxTextureSize,
      });

      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      this.progressCallback?.(60);

      const splat = await SplatUtils.createSplat(splatData);
      this.progressCallback?.(85);

      splat.autoFreeResourceOnGpuPacked = true;
      this.scene.add(splat);
      this.fitCameraToSplat(splatData);
      this.progressCallback?.(100);

      this._emitStatus('ready', `模型加载完成: ${source.name || source.url}`, {
        splatCount: splatData?.splatCount ?? splatData?.pointCount ?? 0,
      });
    } catch (error: any) {
      if (signal?.aborted || error.name === 'AbortError') {
        this._emitStatus('idle' as any, '加载已取消');
        throw error;
      }
      this._emitStatus('error', `加载失败: ${error.message}`);
      throw error;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private _emitStatus(state: string, message: string, stats?: Record<string, any>): void {
    this.statusCallback?.({ engine: this.id, state, message, ...(stats ? { stats } : {}) } as EngineStatus);
  }

  private async fetchProbe(url: string, signal?: AbortSignal): Promise<Uint8Array> {
    try {
      const res = await fetch(url, { headers: { Range: 'bytes=0-15' }, signal });
      if (res.ok) {
        const buffer = await res.arrayBuffer();
        return new Uint8Array(buffer);
      }
    } catch {
      // Range 请求失败或已取消，取完整响应前 16 字节回退
    }
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const res = await fetch(url, { signal });
    const buffer = await res.arrayBuffer();
    return new Uint8Array(buffer.slice(0, 16));
  }

  private setupOrbitControls(container: HTMLElement): void {
    this.orbit = {
      isDragging: false,
      isPanning: false,
      lastX: 0,
      lastY: 0,
      spherical: { theta: 0, phi: Math.PI / 4, radius: 5 },
      target: [0, 0, 0],
      minRadius: 0.1,
      maxRadius: 100,
      rotateSpeed: 0.005,
      panSpeed: 0.01,
      zoomSpeed: 0.1,
      damping: 0.1,
    };

    const onMouseDown = (e: MouseEvent) => {
      this.orbit!.isDragging = e.button === 0 && !e.ctrlKey && !e.metaKey;
      this.orbit!.isPanning = e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey));
      this.orbit!.lastX = e.clientX;
      this.orbit!.lastY = e.clientY;
      container.style.cursor = this.orbit!.isPanning ? 'move' : 'grab';
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!this.orbit || (!this.orbit.isDragging && !this.orbit.isPanning)) return;

      const dx = e.clientX - this.orbit.lastX;
      const dy = e.clientY - this.orbit.lastY;
      this.orbit.lastX = e.clientX;
      this.orbit.lastY = e.clientY;

      if (this.orbit.isDragging) {
        this.orbit.spherical.theta -= dx * this.orbit.rotateSpeed;
        this.orbit.spherical.phi -= dy * this.orbit.rotateSpeed;
        this.orbit.spherical.phi = Math.max(0.01, Math.min(Math.PI - 0.01, this.orbit.spherical.phi));
      }

      if (this.orbit.isPanning) {
        this.orbit.target[0] -= dx * this.orbit.panSpeed;
        this.orbit.target[1] += dy * this.orbit.panSpeed;
      }

      this.updateCameraFromOrbit();
      this.requestRender();
    };

    const onMouseUp = () => {
      if (this.orbit) {
        this.orbit.isDragging = false;
        this.orbit.isPanning = false;
      }
      container.style.cursor = 'grab';
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!this.orbit) return;
      const delta = e.deltaY > 0 ? 1.1 : 0.9;
      this.orbit.spherical.radius *= delta;
      this.orbit.spherical.radius = Math.max(
        this.orbit.minRadius,
        Math.min(this.orbit.maxRadius, this.orbit.spherical.radius),
      );
      this.updateCameraFromOrbit();
      this.requestRender();
    };

    // Touch support — 明确标注 SphericalSnapshot 类型避免 radius 属性缺失
    let touchStartDistance = 0;
    let touchStartSpherical: SphericalSnapshot = { theta: 0, phi: 0, radius: 5 };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        this.orbit!.isDragging = true;
        this.orbit!.lastX = e.touches[0].clientX;
        this.orbit!.lastY = e.touches[0].clientY;
      } else if (e.touches.length === 2) {
        this.orbit!.isDragging = false;
        touchStartDistance = this.getPinchDistance(e);
        touchStartSpherical = { ...this.orbit!.spherical };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!this.orbit) return;
      if (e.touches.length === 1 && this.orbit.isDragging) {
        const dx = e.touches[0].clientX - this.orbit.lastX;
        const dy = e.touches[0].clientY - this.orbit.lastY;
        this.orbit.lastX = e.touches[0].clientX;
        this.orbit.lastY = e.touches[0].clientY;
        this.orbit.spherical.theta -= dx * this.orbit.rotateSpeed;
        this.orbit.spherical.phi -= dy * this.orbit.rotateSpeed;
        this.orbit.spherical.phi = Math.max(0.01, Math.min(Math.PI - 0.01, this.orbit.spherical.phi));
        this.updateCameraFromOrbit();
        this.requestRender();
      } else if (e.touches.length === 2) {
        const dist = this.getPinchDistance(e);
        if (touchStartDistance > 0) {
          this.orbit.spherical.radius = touchStartSpherical.radius * (touchStartDistance / dist);
          this.orbit.spherical.radius = Math.max(
            this.orbit.minRadius,
            Math.min(this.orbit.maxRadius, this.orbit.spherical.radius),
          );
          this.updateCameraFromOrbit();
          this.requestRender();
        }
      }
    };

    const onTouchEnd = () => {
      if (this.orbit) this.orbit.isDragging = false;
    };

    container.addEventListener('mousedown', onMouseDown);
    container.addEventListener('mousemove', onMouseMove);
    container.addEventListener('mouseup', onMouseUp);
    container.addEventListener('mouseleave', onMouseUp);
    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: true });
    container.addEventListener('touchend', onTouchEnd);
    container.style.cursor = 'grab';

    this._orbitListeners = { onMouseDown, onMouseMove, onMouseUp, onWheel,
      onTouchStart, onTouchMove, onTouchEnd };
  }

  private removeOrbitListeners(): void {
    if (!this.container) return;
    const c = this.container;
    const l = this._orbitListeners;
    if (!l.onMouseDown) return;
    c.removeEventListener('mousedown', l.onMouseDown);
    c.removeEventListener('mousemove', l.onMouseMove);
    c.removeEventListener('mouseup', l.onMouseUp);
    c.removeEventListener('mouseleave', l.onMouseUp);
    c.removeEventListener('wheel', l.onWheel);
    c.removeEventListener('touchstart', l.onTouchStart);
    c.removeEventListener('touchmove', l.onTouchMove);
    c.removeEventListener('touchend', l.onTouchEnd);
  }

  private updateCameraFromOrbit(): void {
    if (!this.orbit || !this.camera) return;
    const { spherical, target } = this.orbit;
    const sinPhi = Math.sin(spherical.phi);
    const x = spherical.radius * sinPhi * Math.sin(spherical.theta);
    const y = spherical.radius * Math.cos(spherical.phi);
    const z = spherical.radius * sinPhi * Math.cos(spherical.theta);
    this.camera.position.set(target[0] + x, target[1] + y, target[2] + z);
    this.camera.lookAt(target[0], target[1], target[2]);
  }

  private fitCameraToSplat(splatData: any): void {
    if (!this.camera || !this.orbit) return;

    let cx = 0, cy = 0, cz = 0;
    let maxExtent = 5;

    if (splatData?.boundingBox) {
      const bb = splatData.boundingBox;
      cx = (bb.min[0] + bb.max[0]) / 2;
      cy = (bb.min[1] + bb.max[1]) / 2;
      cz = (bb.min[2] + bb.max[2]) / 2;
      maxExtent = Math.max(
        bb.max[0] - bb.min[0],
        bb.max[1] - bb.min[1],
        bb.max[2] - bb.min[2],
      ) * 1.5;
    }

    this.orbit.target = [cx, cy, cz];
    this.orbit.spherical.radius = Math.max(0.5, maxExtent);
    this.orbit.spherical.phi = Math.PI / 4;
    this.orbit.spherical.theta = 0;
    this.updateCameraFromOrbit();
  }

  private getPinchDistance(e: TouchEvent): number {
    const dx = e.touches[0].clientX - e.touches[1].clientX;
    const dy = e.touches[0].clientY - e.touches[1].clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }

  private requestRender(): void {
    this.viewer?.requestRender();
  }
}
