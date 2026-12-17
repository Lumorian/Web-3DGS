/**
 * ThreepipeEngineAdapter v3.0 — 多格式通用引擎适配器
 *
 * 特性：
 * - 使用 threepipe 的 ThreeViewer 统一加载多格式
 * - threepipe 原生内置加载器：GLB/GLTF/OBJ/FBX/DRACO/ZIP/JSON/MTL 等（见 threepipe/dist/assetmanager/import/index.d.ts）
 * - ⚠️ 注意：threepipe 没有内置 PLYLoader / SplatLoader / STLLoader，因此 PLY/SPLAT/KSPLAT/STL 写进 UI 标签会误导客户。
 *    Showcase 页已将 Threepipe 的“支持格式”标签修正为 GLB/GLTF/OBJ/FBX/DRACO/ZIP。
 * - threepipe 内建后处理（tonemap、SSAO、Bloom 等通过插件）
 * - 格式自动检测
 * - 性能分级支持
 */

import * as THREE from 'three';
import { ThreeViewer } from 'threepipe';
import type { EngineAdapter, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

export class ThreepipeEngineAdapter implements EngineAdapter {
  private viewer: ThreeViewer | null = null;
  private disposed: boolean = false;
  private _fps: number = 0;
  private _isReady: boolean = false;
  private deviceTier: DeviceTier = 'medium';
  private loadedObjects: Set<string> = new Set();
  // FPS 追踪（ThreeViewer 内部管理渲染循环，需独立统计）
  private fpsAnimFrameId: number = 0;
  private frameCount: number = 0;
  private lastFpsTime: number = 0;

  get fps(): number { return this._fps; }
  get isReady(): boolean { return this._isReady; }

  async mount(container: HTMLElement): Promise<void> {
    if (this.viewer) throw new Error('ThreepipeEngineAdapter 已 mount');

    this.disposed = false;

    // 创建 canvas
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.appendChild(canvas);

    // 创建 ThreeViewer - 在构造函数中自动初始化和启动渲染循环
    this.viewer = new ThreeViewer({
      canvas,
      msaa: this.deviceTier === 'high',
      rgbm: true,
      tonemap: true,
      // 根据设备等级设置像素比
      renderScale: this.deviceTier === 'high' ? 2 : this.deviceTier === 'medium' ? 1.5 : 1,
    });

    // 等待一帧确保 ThreeViewer 场景初始化完成
    await new Promise<void>((resolve) => {
      const check = () => {
        if (this.viewer?.scene) {
          resolve();
        } else {
          requestAnimationFrame(check);
        }
      };
      check();
    });

    // ✅ 添加基础灯光系统，避免 GLB/PBR 模型呈现全黑
    const scene = this.viewer.scene;
    const ambient = new THREE.AmbientLight(0xffffff, 0.7);
    ambient.name = 'threepipe_ambient';
    scene.add(ambient);

    const main = new THREE.DirectionalLight(0xffffff, 1.2);
    main.position.set(5, 10, 7);
    main.name = 'threepipe_main';
    scene.add(main);

    const fill = new THREE.DirectionalLight(0xaaccff, 0.45);
    fill.position.set(-5, 2, -5);
    fill.name = 'threepipe_fill';
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffffff, 0.35);
    rim.position.set(0, 5, -8);
    rim.name = 'threepipe_rim';
    scene.add(rim);

    this._isReady = true;
  }

  async loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    const signal = options?.signal;
    if (!this.viewer) throw new Error('Threepipe 未 mount');
    await this.clearModels();

    if (signal?.aborted) throw new DOMException('已取消', 'AbortError');

    try {
      // ThreeViewer.load() 会根据文件扩展名自动选择加载器
      await this.viewer.load(url);
      this.loadedObjects.add(url);
    } catch (e) {
      if (signal?.aborted) {
        throw new DOMException('已取消', 'AbortError');
      }
      console.error('[ThreepipeEngineAdapter] loadModel 失败:', e);
      throw e;
    }
  }

  private async clearModels(): Promise<void> {
    if (!this.viewer) return;
    // threepipe 场景清理
    try {
      await this.viewer.scene.disposeSceneModels?.();
    } catch (e) {
      // 兜底：清除所有动态对象
      const toRemove: any[] = [];
      this.viewer.scene.traverse((child: any) => {
        if (child !== this.viewer!.scene && !(child as any).isCamera && !(child as any).isLight) {
          toRemove.push(child);
        }
      });
      for (const obj of toRemove) {
        this.viewer.scene.remove(obj);
        if (typeof obj.dispose === 'function') obj.dispose();
      }
    }
    this.loadedObjects.clear();
  }

  setPerformanceTier(tier: DeviceTier): void {
    this.deviceTier = tier;
    if (!this.viewer) return;

    // 低端设备：降低分辨率而非完全关闭渲染
    this.viewer.renderEnabled = true;
    const scaleMap: Record<DeviceTier, number> = { high: 2, medium: 1.5, low: 0.75 };
    this.viewer.setRenderSize(
      { width: this.viewer.canvas.width, height: this.viewer.canvas.height },
      'contain',
      Math.min(window.devicePixelRatio, scaleMap[tier])
    );
  }

  startLoop(): void {
    // ThreeViewer 自动管理渲染循环，只需确保 enabled
    if (this.viewer) {
      this.viewer.enabled = true;
      this.viewer.renderEnabled = true;
    }
    // 独立 FPS 统计循环（不干扰 ThreeViewer 内部渲染）
    this.startFpsTracker();
  }

  stopLoop(): void {
    if (this.viewer) {
      this.viewer.enabled = false;
    }
    this.stopFpsTracker();
  }

  private startFpsTracker(): void {
    if (this.fpsAnimFrameId) return;
    this.frameCount = 0;
    this.lastFpsTime = performance.now();
    const track = () => {
      if (this.disposed) return;
      this.fpsAnimFrameId = requestAnimationFrame(track);
      this.frameCount++;
      const now = performance.now();
      if (now - this.lastFpsTime >= 1000) {
        this._fps = Math.round((this.frameCount * 1000) / (now - this.lastFpsTime));
        this.frameCount = 0;
        this.lastFpsTime = now;
      }
    };
    track();
  }

  private stopFpsTracker(): void {
    if (this.fpsAnimFrameId) {
      cancelAnimationFrame(this.fpsAnimFrameId);
      this.fpsAnimFrameId = 0;
    }
    this._fps = 0;
  }

  resize(_w: number, _h: number): void {
    if (this.viewer) {
      this.viewer.resize();
    }
  }

  unmount(): void {
    this.disposed = true;
    this.stopLoop();
    this.stopFpsTracker();
    this.loadedObjects.clear();
    if (this.viewer) {
      this.viewer.canvas.remove();
      this.viewer.dispose();
      this.viewer = null;
    }
    this._isReady = false;
  }
}
