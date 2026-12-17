/**
 * SparkEngineAdapter — Spark 2.0 引擎适配器
 *
 * 纯类，非 Hook
 * 实现 EngineAdapter 接口，供 React 组件通过 useEngine Hook 调用
 *
 * 内部调用：
 *   - sparkLoader 纯函数（加载模型）
 *   - postProcessing.ts（后处理）
 *   - Three.js 场景 + OrbitControls
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SparkRenderer } from '@sparkjsdev/spark';
import { loadSplatModel } from './sparkLoader';
import { loadTraditionalModel, detectTraditionalFormat } from '../loaders/traditionalLoader';
import { createPostPipeline, shouldEnablePostProcessing } from './postProcessing';
import type { EngineAdapter, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

const LOD_BUDGETS: Record<DeviceTier, number> = {
  high: 6_000_000,
  medium: 3_000_000,
  low: 1_000_000,
};

export class SparkEngineAdapter implements EngineAdapter {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private spark: SparkRenderer | null = null;
  private pipeline: ReturnType<typeof createPostPipeline> | null = null;
  private container: HTMLElement | null = null;
  private animFrameId: number = 0;
  private disposed: boolean = false;
  private _fps: number = 0;
  private _isReady: boolean = false;
  private frameCount: number = 0;
  private lastFpsTime: number = 0;

  get fps(): number { return this._fps; }
  get isReady(): boolean { return this._isReady; }

  async mount(container: HTMLElement): Promise<void> {
    if (this.renderer) throw new Error('SparkEngineAdapter 已 mount');

    this.container = container;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    // 渲染器
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      // ✅ 允许截图捕获真实帧：WebGL 默认每帧合成后清空绘制缓冲，
      //    异步 toDataURL 会截到空白；开启 preserveDrawingBuffer 修复 Showcase 拍照保存空白问题
      preserveDrawingBuffer: true,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

    // ★ 修复 Spark 渲染「过曝/泛白/抛光感」三重根因：
    //   1) outputColorSpace 显式声明 SRGB（避免被其它初始化路径覆盖）
    //   2) 关闭 toneMapping：splat 数据自带显示色，ACESFilmic 会二次提亮造成死白
    //   3) 降低曝光度至 0.7（默认 1.0 对 splat 来说太亮）
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 0.7;

    container.appendChild(this.renderer.domElement);

    // 场景
    this.scene = new THREE.Scene();

    // 相机
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.01, 1000);
    this.camera.position.set(0, 0, 5);

    // 控制器
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 50;

    // ★ Spark 渲染器（收紧高斯核 + 提高透明度阈值，修复边缘光晕和远处杂点泛白）
    //   maxStdDev: √8≈2.83(默认) → √3≈1.73，减少过度扩散与模糊光晕
    //   minAlpha: ~0.002(默认) → 0.02，过滤极低 alpha 远处噪点堆积
    this.spark = new SparkRenderer({
      renderer: this.renderer!,
      maxStdDev: Math.sqrt(3),
      minAlpha: 0.02,
      premultipliedAlpha: true,
      depthWrite: false,
      depthTest: true,
    });
    this.scene.add(this.spark);

    // 灯光系统
    const ambient = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambient);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
    dirLight.position.set(5, 10, 7);
    this.scene.add(dirLight);

    const hemiLight = new THREE.HemisphereLight(0x87ceeb, 0x444444, 0.3);
    this.scene.add(hemiLight);

    // 后处理
    const usePP = shouldEnablePostProcessing('medium');
    this.pipeline = createPostPipeline(this.renderer, this.scene, this.camera, usePP);

    this._isReady = true;

    // 启动渲染循环
    this.startLoop();
  }

  async loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    if (!this.scene) throw new Error('SparkEngineAdapter 未 mount（scene=null）');

    // 清除旧模型
    this.clearScene();

    const signal = options?.signal;
    const modelTransform = options?.modelTransform;

    // 检测格式：传统格式走 Three.js 加载器，3DGS 走 Spark
    const traditional = detectTraditionalFormat(url);

    try {
      if (traditional) {
        const gltfGroup = await loadTraditionalModel(url, signal);
        if (signal?.aborted || !this.scene) return;
        this.scene.add(gltfGroup);
        this.applyModelTransform(gltfGroup, modelTransform);
        if (this.camera) this.camera.position.set(2, 1.5, 3);
        if (this.controls) this.controls.target.set(0, 0, 0);
      } else {
        // 3DGS 格式走 Spark（捕捉 onProgress 错误）
        const result = await loadSplatModel(url, { signal });

        if (signal?.aborted || !this.scene) return;

        if (result.type === 'mesh' && result.mesh) {
          this.scene.add(result.mesh);
          // ★ 先自适应相机，再应用用户微调：避免旧数据里 rotation=[π,0,0] 这类
          //   硬编码修正与默认相机叠加导致倒立
          this.fitCameraToObject(result.mesh);
          this.applyModelTransform(result.mesh, modelTransform);
        } else if (result.type === 'paged' && result.pagedHandle) {
          // PagedSplats 运行时是 Object3D 子类，但 spark 类型未声明继承关系，需断言
          const paged = result.pagedHandle.paged as unknown as THREE.Object3D;
          this.scene.add(paged);
          this.fitCameraToObject(paged);
          this.applyModelTransform(paged, modelTransform);
        }
      }
    } catch (e) {
      console.warn(`[SparkEngineAdapter] loadModel 失败 (${url}):`, e);
      throw e;
    }
  }

  /**
   * 根据模型包围盒自适应调整相机视角
   * - 扁平/盘状模型从最小维度方向观察，避免侧躺
   * - 默认从 +Z 方向观察，保持人眼习惯的 up=(0,1,0)
   */
  private fitCameraToObject(object: THREE.Object3D): void {
    if (!this.camera || !this.controls) return;

    const box = new THREE.Box3().setFromObject(object);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const minDim = Math.min(size.x, size.y, size.z);
    const maxDim = Math.max(size.x, size.y, size.z);
    const isFlat = maxDim > 4 * minDim && minDim > 0.001;

    const fov = this.camera.fov * (Math.PI / 180);
    const distance = Math.max(maxDim / (2 * Math.tan(fov / 2)), 0.01) * 1.6;

    let cameraOffset = new THREE.Vector3(0, 0, distance);
    let upVector = new THREE.Vector3(0, 1, 0);

    if (isFlat) {
      if (size.y <= size.x && size.y <= size.z) {
        // 盘状物体平躺在 XZ 平面：从 +Y 俯视
        cameraOffset.set(0, distance, distance * 0.05);
        upVector.set(0, 0, -1);
      } else if (size.z <= size.x && size.z <= size.y) {
        // 竖直薄片：仍从 +Z 看，但相机稍微抬高
        cameraOffset.set(0, distance * 0.3, distance);
      }
    }

    this.camera.position.copy(center).add(cameraOffset);
    this.camera.up.copy(upVector);
    this.controls.target.copy(center);
    this.controls.update();

    console.log('[SparkEngineAdapter] 自适应相机:', { center: center.toArray(), size: size.toArray(), isFlat, position: this.camera.position.toArray() });
  }

  /** 应用模型级方向/坐标系校正 */
  private applyModelTransform(object: THREE.Object3D, transform?: ModelTransformParams): void {
    if (!transform) return;
    if (transform.rotation) {
      object.rotation.set(transform.rotation[0], transform.rotation[1], transform.rotation[2]);
    }
    if (transform.position) {
      object.position.set(transform.position[0], transform.position[1], transform.position[2]);
    }
    if (transform.scale !== undefined) {
      const s = Array.isArray(transform.scale)
        ? new THREE.Vector3(transform.scale[0], transform.scale[1], transform.scale[2])
        : new THREE.Vector3(transform.scale, transform.scale, transform.scale);
      object.scale.copy(s);
    }
    object.updateMatrixWorld(true);
    console.log('[SparkEngineAdapter] 应用模型变换:', transform);
  }

  setPerformanceTier(tier: DeviceTier): void {
    const budget = LOD_BUDGETS[tier];
    if (this.pipeline) {
      const enabled = tier !== 'low';
      this.pipeline.enabled = enabled;
      if (enabled) {
        const strength = tier === 'high' ? 0.3 : 0.15;
        this.pipeline.setStrength(strength);
      }
    }
    // LoD 预算通过 SparkRenderer 设置
    if (this.spark && typeof (this.spark as SparkRenderer & { setLoDBudget?: (n: number) => void }).setLoDBudget === 'function') {
      (this.spark as unknown as { setLoDBudget: (n: number) => void }).setLoDBudget(budget);
    }
  }

  startLoop(): void {
    const loop = () => {
      if (this.disposed) return;
      this.animFrameId = requestAnimationFrame(loop);

      this.controls?.update();

      if (this.pipeline?.enabled) {
        this.pipeline.composer.render();
      } else if (this.renderer && this.scene && this.camera) {
        this.renderer.render(this.scene, this.camera);
      }

      // FPS 统计
      this.frameCount++;
      const now = performance.now();
      if (now - this.lastFpsTime > 1000) {
        this._fps = Math.round((this.frameCount * 1000) / (now - this.lastFpsTime));
        this.frameCount = 0;
        this.lastFpsTime = now;
      }
    };
    this.lastFpsTime = performance.now();
    loop();
  }

  stopLoop(): void {
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = 0;
    }
  }

  getCameraState(): { position: [number, number, number]; target: [number, number, number] } | null {
    if (!this.camera || !this.controls) return null;
    return {
      position: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      target: [this.controls.target.x, this.controls.target.y, this.controls.target.z],
    };
  }

  resize(w: number, h: number): void {
    if (!this.renderer || !this.camera) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pipeline?.resize(w, h);
  }

  private clearScene(): void {
    if (!this.scene) return;
    // 保留灯光、相机、SparkRenderer 等基础设施，仅移除动态加载的模型
    const keep = ['AmbientLight', 'DirectionalLight', 'HemisphereLight', 'SparkRenderer', 'Scene', 'PerspectiveCamera'];
    const toRemove: THREE.Object3D[] = [];
    this.scene.traverse((child) => {
      if (!keep.includes(child.type) && child !== this.scene && child !== this.camera && child !== this.spark) {
        toRemove.push(child);
      }
    });
    toRemove.forEach((child) => {
      this.scene!.remove(child);
      // 释放 GPU 资源
      if ((child as any).dispose) (child as any).dispose();
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }
    });
  }

  unmount(): void {
    this.disposed = true;
    this.stopLoop();

    this.clearScene();

    this.controls?.dispose();
    this.controls = null;

    this.pipeline?.dispose();
    this.pipeline = null;

    // ★ Spark 渲染器 dispose 内部会终止 worker，可能异步 reject（Worker terminate），
    //   必须吞掉，否则抛未捕获 Promise 错误（Uncaught (in promise) Error: Worker terminate）
    if (this.spark) {
      const spark = this.spark;
      this.spark = null;
      Promise.resolve(spark.dispose()).catch((e: unknown) => {
        console.warn('[SparkEngineAdapter] spark.dispose 警告（已吞掉）:', e);
      });
    }

    if (this.renderer) {
      if (this.renderer.domElement.parentElement === this.container) {
        this.container?.removeChild(this.renderer.domElement);
      }
      this.renderer.dispose();
      this.renderer = null;
    }

    this.scene = null;
    this.camera = null;
    this.container = null;
    this._isReady = false;
  }
}
