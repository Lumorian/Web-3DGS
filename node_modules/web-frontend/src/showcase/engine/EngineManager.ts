/**
 * EngineManager — 统一引擎管理器 v2.0
 *
 * 核心职责：
 *   - 管理多个引擎的生命周期
 *   - 状态机: idle → mounting → ready → switching → error
 *   - 智能引擎选择（根据设备能力 + 模型格式/大小）
 *   - 引擎无缝切换（带降级回退链）
 *   - 性能分级适配
 *
 * 支持的引擎：
 *   - spark: 3DGS + 传统3D格式（PLY/SPZ/GLB/OBJ/STL）
 *   - mkkellogg: KSPLAT 压缩格式专用
 *   - threepipe: 多格式通用引擎
 *   - aholo: 国产引擎（实验性）
 *   - iframe: 独立 viewer 页面（兼容性最好）
 *   - playcanvas: 高画质 PLY/SPZ（备用）
 */

import type { EngineAdapter, EngineType, EngineStatus, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';
import { SparkEngineAdapter } from './SparkEngineAdapter';
import { MKelloGGEngineAdapter } from './MKelloGGEngineAdapter';
import { ThreepipeEngineAdapter } from './ThreepipeEngineAdapter';
import { IframeEngineAdapter } from './IframeEngineAdapter';
import { useShowcaseStore } from '../store/useShowcaseStore';
import { selectBestEngine, detectModelFormat } from '../utils/formatDetector';
import { WebGPUDetector, GPUTier, type GPUInfo } from './WebGPUDetector';
import { getEngineBase } from '../../utils/apiConfig';
import { resolveViewer, type ViewerResolution } from '../../core/template/resolveViewer';
import type { NavEngineConfig } from '../../types/template';

// viewer26 路径（iframe 模式兜底，离线时使用）
// ★ 函数式求值：getEngineBase() 依赖 localStorage/window，模块顶层常量会早于 bootstrap 固化成旧地址
function fallbackViewerHtml(): string {
  return `${getEngineBase()}/app/supersplat-viewer26/index.html`;
}

/** 本地可用的引擎类型白名单，用于校验后端下发的 engine_kind */
const KNOWN_ENGINES: readonly EngineType[] = ['spark', 'aholo', 'playcanvas', 'mkkellogg', 'threepipe', 'iframe'];

type StateListener = (status: EngineStatus, fps: number) => void;

export class EngineManager {
  private currentType: EngineType = 'spark';
  private currentAdapter: EngineAdapter | null = null;
  private container: HTMLElement | null = null;
  private status: EngineStatus = 'idle';
  private deviceTier: DeviceTier = 'medium';
  private gpuInfo: GPUInfo | null = null;
  private listeners: Set<StateListener> = new Set();
  private disposed: boolean = false;
  /** 由 resolveViewer 解析出的 viewer 路径（iframe/playcanvas 使用），mount 时填充 */
  private resolvedViewerPath: string = '';
  /** 菜单级引擎选配（来自 LegacyPage.menuEngine），使后台菜单版本生效 */
  public menuEngine: NavEngineConfig | null = null;

  /** 当前生效的 viewer 路径（未解析时用内置兜底） */
  private get viewerPath(): string {
    return this.resolvedViewerPath || fallbackViewerHtml();
  }

  // 引擎回退链：当某引擎失败时自动尝试下一个
  private static readonly FALLBACK_CHAIN: Record<EngineType, EngineType[]> = {
    spark: ['aholo', 'threepipe', 'iframe'],
    mkkellogg: ['spark', 'threepipe', 'iframe'],
    threepipe: ['spark', 'iframe'],
    aholo: ['spark', 'threepipe', 'iframe'],
    iframe: ['spark', 'threepipe'],
    playcanvas: ['spark', 'threepipe', 'iframe'],
  };

  get adapter(): EngineAdapter | null { return this.currentAdapter; }
  get type(): EngineType { return this.currentType; }
  get state(): EngineStatus { return this.status; }

  // ─── 监听 ───
  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    const fps = this.currentAdapter?.fps ?? 0;
    this.listeners.forEach((fn) => fn(this.status, fps));
    const store = useShowcaseStore.getState();
    store.setEngineStatus(this.status);
    store.setFps(fps);
  }

  // ─── 自动选择引擎（智能策略：WebGPU 优先） ───
  static autoSelect(tier: DeviceTier, gpuTier?: GPUTier, url?: string, fileSize?: number): EngineType {
    if (url) {
      const fmt = detectModelFormat(url);
      return selectBestEngine(fmt, fileSize);
    }

    // WebGPU 设备优先使用高性能引擎
    if (gpuTier) {
      switch (gpuTier) {
        case GPUTier.ULTRA: return 'aholo';      // 旗舰设备：Aholo（10亿点云）
        case GPUTier.HIGH: return 'spark';        // WebGPU 高端：Spark LoD
        case GPUTier.MEDIUM: return 'spark';      // WebGL2 标准：Spark
        case GPUTier.LOW: return 'iframe';        // 低端设备：iframe 最佳兼容
      }
    }

    // 基于 deviceTier 回退
    switch (tier) {
      case 'high': return 'spark';      // 高端设备用 Spark（3DGS LoD）
      case 'medium': return 'spark';    // 中端设备用 Spark（平衡性能）
      case 'low': return 'iframe';      // 低端设备用 iframe（兼容性最好）
    }
  }

  // ─── 获取引擎回退链 ───
  private getFallbackChain(type: EngineType): EngineType[] {
    return EngineManager.FALLBACK_CHAIN[type] || ['spark', 'iframe'];
  }

  // ─── 挂载引擎 ───
  /**
   * @param preferred 调用方偏好引擎。
   * @param preferredIsExplicit 该偏好是否为「用户/业务显式指定」（如 URL ?engine=、流式必须 iframe）。
   *   ★ 关键：ShowcasePage 等调用方总会传一个 selectBestEngine() 的自动推断结果，
   *     若不区分「显式指定」与「自动推断」，`preferred || backendEngine` 中 backendEngine 永远是死代码，
   *     后台菜单绑定的引擎类型将永不生效（阶段 3 目标落空）。
   *   缺省 false = 自动推断，此时后台配置优先级高于它。
   */
  async mount(
    container: HTMLElement,
    deviceTier: DeviceTier,
    preferred?: EngineType,
    preferredIsExplicit = false,
  ): Promise<void> {
    if (this.currentAdapter) throw new Error('EngineManager 已 mount');
    this.container = container;
    this.deviceTier = deviceTier;

    // 检测 WebGPU 能力
    try {
      this.gpuInfo = await WebGPUDetector.detect();
      console.log(`[EngineManager] 🎮 GPU检测: ${this.gpuInfo.details}`);
      console.log(`[EngineManager] 🚀 推荐引擎: ${this.gpuInfo.recommendedEngine}`);
    } catch {
      this.gpuInfo = null;
    }

    const gpuTier = this.gpuInfo?.tier;

    // 解析 viewer 路径 + 引擎类型（统一版本解析层，后台版本优先）
    // ★ 零侵入：autoSelect 签名与 FALLBACK_CHAIN 均未改动，仅在其之前插入一层后台覆盖
    let backendEngine: EngineType | null = null;
    try {
      // ★ format 不传给 resolveViewer：iframe 场景下 resolveViewer 按 engineType 解析，
      //   StaticViewer 内部已能正确识别 iframe/pc/sketchfab，传 format 是死参数（易误导）。
      const resolution: ViewerResolution = await resolveViewer({
        deviceTier,
        menuEngine: this.menuEngine,
      });
      this.resolvedViewerPath = resolution.viewerPath || '';
      // 仅当来自后台配置（菜单/全局 stable）且是本地已实现的引擎时才覆盖自动选择；
      // fromBackend=false 表示内置兜底，此时保持原有 autoSelect 行为不变
      if (resolution.fromBackend && KNOWN_ENGINES.includes(resolution.engineType as EngineType)) {
        backendEngine = resolution.engineType as EngineType;
      }
    } catch {
      this.resolvedViewerPath = '';
    }

    // ★ 主线闭环（v3.1 → v3.2）：后台优先层叠加「设备可行性校验」
    //   后台选的引擎若超出本机 GPU 能力（如后台选 aholo 但设备是 LOW 集显），
    //   用 GPU 推荐在「后台引擎 + 其回退链」中挑设备可行的最佳——后台优先、设备兜底。
    //   零侵入：不改动 autoSelect / FALLBACK_CHAIN 签名，仅在其外叠加设备适配层。
    let effectiveEngine: EngineType | null = backendEngine;
    if (backendEngine && this.gpuInfo) {
      const candidates = [backendEngine, ...(EngineManager.FALLBACK_CHAIN[backendEngine] || [])];
      const gpuPicked = WebGPUDetector.recommendEngine(this.gpuInfo, candidates);
      if (gpuPicked !== backendEngine) {
        console.log(`[EngineManager] 后台引擎 ${backendEngine} 超本机 GPU 能力，按设备可行性回退: ${gpuPicked}`);
      }
      effectiveEngine = gpuPicked as EngineType | null;
    }

    // 优先级（§3.9.4 优先级链）：
    //   显式 preferred（URL ?engine= / 流式强制 iframe） > 后台配置(设备可行) > 自动推断 preferred > autoSelect
    const target = (preferredIsExplicit && preferred)
      || effectiveEngine
      || preferred
      || EngineManager.autoSelect(deviceTier, gpuTier);

    if (backendEngine && target === effectiveEngine && preferred && preferred !== effectiveEngine) {
      console.log(`[EngineManager] 后台配置引擎生效: ${preferred} → ${effectiveEngine}`);
    }

    await this.switchTo(target, 0);
  }

  /** 获取 GPU 检测信息（用于 UI 展示） */
  getGpuInfo(): GPUInfo | null {
    return this.gpuInfo;
  }

  // ─── 切换引擎（公开方法） ───
  async switch(type: EngineType): Promise<boolean> {
    if (type === this.currentType && this.currentAdapter) {
      return true;
    }
    return this.switchTo(type, 0);
  }

  // ─── 内部切换（带回退链索引） ───
  private async switchTo(type: EngineType, fallbackIndex: number): Promise<boolean> {
    this.status = 'switching';
    this.notify();

    // 旧引擎卸载
    await this.unmountCurrentAdapter();

    if (!this.container || this.disposed) return false;

    try {
      const adapter = await this.mountEngine(type);
      this.setCurrentAdapter(adapter, type);
      return true;
    } catch (e) {
      console.warn(`[EngineManager] ${type} 引擎失败 (fallbackIndex=${fallbackIndex}):`, e);

      // 尝试回退链中的下一个引擎
      const chain = this.getFallbackChain(type);
      if (fallbackIndex < chain.length) {
        const nextType = chain[fallbackIndex];
        console.log(`[EngineManager] 尝试回退到 ${nextType}...`);
        return this.switchTo(nextType, fallbackIndex + 1);
      }

      // 所有引擎都失败
      console.error('[EngineManager] 所有引擎都失败');
      this.status = 'error';
      this.notify();
      return false;
    }
  }

  // ─── 核心：挂载单个引擎（无回退链） ───
  private async mountEngine(type: EngineType): Promise<EngineAdapter> {
    const container = this.container!;
    const adapter = await this.createEngine(type, container);
    await adapter.mount(container);
    adapter.setPerformanceTier(this.deviceTier);
    return adapter;
  }

  // ─── 卸载当前适配器 ───
  private async unmountCurrentAdapter(): Promise<void> {
    if (this.currentAdapter) {
      this.currentAdapter.stopLoop();
      this.currentAdapter.unmount();
      this.currentAdapter = null;
    }
  }

  // ─── 设置当前适配器 ───
  private setCurrentAdapter(adapter: EngineAdapter, type: EngineType): void {
    this.currentAdapter = adapter;
    this.currentType = type;
    this.status = 'ready';
    this.notify();
  }

  // ─── 引擎工厂 ───
  private async createEngine(type: EngineType, _container: HTMLElement): Promise<EngineAdapter> {
    switch (type) {
      case 'spark':
        return new SparkEngineAdapter();

      case 'mkkellogg':
        return new MKelloGGEngineAdapter();

      case 'threepipe':
        return new ThreepipeEngineAdapter();

      case 'aholo':
        // 动态导入 Aholo（按需加载）
        const { AholoEngineAdapter } = await import('./AholoEngineAdapter');
        return new AholoEngineAdapter();

      case 'iframe':
        // Iframe 需要传入 viewer 路径（来自 resolveViewer 解析，后台版本优先）
        return new IframeEngineAdapter(this.viewerPath);

      case 'playcanvas':
        // PlayCanvas 也走 iframe 路径（使用 resolveViewer 解析的版本）
        return new IframeEngineAdapter(this.viewerPath);

      default:
        console.warn(`[EngineManager] 未知引擎类型 ${type}，使用 Spark`);
        return new SparkEngineAdapter();
    }
  }

  // ─── 加载模型（回退链不递归到 switchTo） ───
  async loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    if (!this.currentAdapter) return;
    try {
      await this.currentAdapter.loadModel(url, options);
    } catch (e) {
      console.error('[EngineManager] loadModel 失败:', e);

      // 遍历回退链，逐个尝试挂载并加载（使用 mountEngine 无内部回退）
      const chain = this.getFallbackChain(this.currentType);
      for (const nextType of chain) {
        if (nextType === this.currentType) continue; // 跳过当前已失败的引擎
        console.log(`[EngineManager] loadModel 失败，尝试 ${nextType}...`);
        try {
          await this.unmountCurrentAdapter();
          const adapter = await this.mountEngine(nextType);
          this.setCurrentAdapter(adapter, nextType);
          await adapter.loadModel(url, options);
          return; // 成功
        } catch (e2) {
          console.warn(`[EngineManager] ${nextType} 加载也失败:`, e2);
        }
      }

      // 所有回退都失败
      console.error('[EngineManager] 所有引擎加载模型都失败');
      throw e;
    }
  }

  // ─── 性能调整 ───
  setPerformanceTier(tier: DeviceTier): void {
    this.deviceTier = tier;
    this.currentAdapter?.setPerformanceTier(tier);
  }

  // ─── Resize ───
  resize(w: number, h: number): void {
    this.currentAdapter?.resize(w, h);
  }

  // ─── 截图 ───
  async captureScreenshot(): Promise<string | null> {
    const adapter = this.currentAdapter;

    // iframe 引擎有截图方法
    if (adapter instanceof IframeEngineAdapter) {
      return adapter.captureFrame();
    }

    // Three.js 引擎从 canvas 截图
    const canvas = this.container?.querySelector('canvas');
    if (canvas) {
      return canvas.toDataURL('image/png');
    }

    return null;
  }

  // ─── 获取相机状态 ───
  getCameraState(): { position: [number, number, number]; target: [number, number, number] } | null {
    const adapter = this.currentAdapter;
    if (!adapter) return null;

    // 优先使用适配器自身实现
    if (adapter.getCameraState) {
      const state = adapter.getCameraState();
      if (state) return state;
    }

    // iframe 引擎通过消息获取
    if (adapter instanceof IframeEngineAdapter) {
      adapter.saveCamera();
    }

    return null;
  }

  // ─── 卸载 ───
  unmount(): void {
    this.disposed = true;
    this.listeners.clear();
    this.currentAdapter?.stopLoop();
    this.currentAdapter?.unmount();
    this.currentAdapter = null;
    this.container = null;
    this.status = 'idle';
  }
}
