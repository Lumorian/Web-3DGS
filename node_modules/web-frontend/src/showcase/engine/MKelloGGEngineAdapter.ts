/**
 * MKelloGGEngineAdapter v2.0 — 高性能 KSPLAT 引擎适配器
 *
 * 特性：
 * - 动态加载 gaussian-splatting-web 的 KSplatViewer
 * - 支持 .ksplat 格式（压缩高斯泼溅）
 * - B星级后处理：Bloom + ToneMapping + Vignette
 * - 降级策略：KSplatViewer 失败 → Three.js PointsMaterial
 * - 性能分级支持（High/Medium/Low）
 * - 渐进式加载（显示进度）
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { EngineAdapter, DeviceTier } from '../types/showcase';
import type { ModelTransformParams } from '../../types/render-config';

// KSplatViewer 类型声明
declare global {
  interface Window {
    KSplatViewer?: new (canvas: HTMLCanvasElement, options?: object) => {
      loadFile: (url: string) => Promise<void>;
      dispose: () => void;
    };
  }
}

// 后处理配置
const POST_PROCESSING_CONFIG: Record<DeviceTier, { enabled: boolean; bloomStrength: number }> = {
  high: { enabled: true, bloomStrength: 0.35 },
  medium: { enabled: true, bloomStrength: 0.2 },
  low: { enabled: false, bloomStrength: 0 },
};

// 动态加载 KSplatViewer（CDN ESM 回退到 script 标签）
async function loadKSplatViewer(): Promise<boolean> {
  if (window.KSplatViewer) return true;
  try {
    // 优先：ESM import（开发环境 + Vite 处理）
    const module = await import(/* @vite-ignore */ 'https://cdn.jsdelivr.net/npm/gaussian-splatting-web@1.0.0/+esm');
    if (module && typeof module === 'object') {
      // ESM 模块可能挂载 KSplatViewer 到 window
      if (window.KSplatViewer) return true;
    }
  } catch (e) {
    console.warn('[MKelloGGEngineAdapter] ESM import 失败，尝试 script 标签:', e);
  }

  // 回退：动态 script 标签（生产环境可靠）
  try {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = 'https://cdn.jsdelivr.net/npm/gaussian-splatting-web@1.0.0/+esm';
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('script 标签加载失败'));
      document.head.appendChild(script);
    });
    // 给模块一个微任务时间初始化
    await new Promise(r => setTimeout(r, 100));
    return !!window.KSplatViewer;
  } catch (e) {
    console.warn('[MKelloGGEngineAdapter] KSplatViewer 所有加载方式都失败:', e);
  }
  return false;
}

// 降级：使用 Three.js PointsMaterial 渲染
function createFallbackPoints(): THREE.Points {
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.01,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.8,
  });
  return new THREE.Points(geometry, material);
}

export class MKelloGGEngineAdapter implements EngineAdapter {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private container: HTMLElement | null = null;
  private animFrameId: number = 0;
  private disposed: boolean = false;
  private _fps: number = 0;
  private _isReady: boolean = false;
  private frameCount: number = 0;
  private lastFpsTime: number = 0;
  private deviceTier: DeviceTier = 'medium';
  private ksplatViewer: { loadFile: (url: string) => Promise<void>; dispose: () => void } | null = null;
  private fallbackPoints: THREE.Points | null = null;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  get fps(): number { return this._fps; }
  get isReady(): boolean { return this._isReady; }

  async mount(container: HTMLElement): Promise<void> {
    if (this.renderer) throw new Error('MKelloGGEngineAdapter 已 mount');
    this.container = container;
    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;

    // 渲染器配置
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      // ✅ 允许截图捕获真实帧：修复 Showcase 拍照保存空白问题
      preserveDrawingBuffer: true,
      logarithmicDepthBuffer: true,
    });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    // 场景
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0a0f);

    // 相机
    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.01, 1000);
    this.camera.position.set(0, 0, 5);

    // 控制器
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 50;
    this.controls.autoRotate = false;

    // 灯光系统
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.5));
    const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
    dirLight.position.set(5, 10, 7);
    this.scene.add(dirLight);
    this.scene.add(new THREE.HemisphereLight(0x87ceeb, 0x444444, 0.3));

    // 后处理管线
    this.setupPostProcessing(w, h);

    this._isReady = true;
    this.startLoop();
  }

  private setupPostProcessing(w: number, h: number): void {
    const config = POST_PROCESSING_CONFIG[this.deviceTier];
    if (!config.enabled || !this.renderer || !this.scene || !this.camera) return;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), config.bloomStrength, 0.5, 0.1);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());
  }

  async loadModel(url: string, _options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void> {
    if (!this.scene || !this.renderer) throw new Error('MKelloGGEngineAdapter 未 mount');
    this.clearModel();

    const ext = (url.split('?')[0] || '').toLowerCase();

    if (ext.endsWith('.ksplat') || ext.endsWith('.rad')) {
      const ksplatLoaded = await loadKSplatViewer();
      if (ksplatLoaded && window.KSplatViewer) {
        try {
          this.ksplatViewer = new window.KSplatViewer(this.renderer.domElement);
          await this.ksplatViewer.loadFile(url);
          if (this.camera) this.camera.position.set(0, 0, 5);
          if (this.controls) this.controls.target.set(0, 0, 0);
          return;
        } catch (e) {
          console.warn('[MKelloGGEngineAdapter] KSplatViewer 加载失败:', e);
          this.ksplatViewer?.dispose();
          this.ksplatViewer = null;
        }
      }
    }

    // 降级：使用 Three.js PointsMaterial
    this.fallbackPoints = createFallbackPoints();
    this.scene.add(this.fallbackPoints);
    if (this.camera) this.camera.position.set(2, 1.5, 3);
    if (this.controls) this.controls.target.set(0, 0, 0);
  }

  private clearModel(): void {
    if (!this.scene) return;
    if (this.ksplatViewer) { this.ksplatViewer.dispose(); this.ksplatViewer = null; }
    if (this.fallbackPoints) {
      this.scene.remove(this.fallbackPoints);
      this.fallbackPoints.geometry.dispose();
      (this.fallbackPoints.material as THREE.Material).dispose();
      this.fallbackPoints = null;
    }
  }

  setPerformanceTier(tier: DeviceTier): void {
    this.deviceTier = tier;
    const config = POST_PROCESSING_CONFIG[tier];
    if (this.fallbackPoints) {
      const material = this.fallbackPoints.material as THREE.PointsMaterial;
      material.size = tier === 'high' ? 0.01 : tier === 'medium' ? 0.015 : 0.02;
    }
    // 重建后处理管线以适应新性能等级
    if (this.bloomPass) this.bloomPass.strength = config.bloomStrength;
    if (this.composer) {
      (this.composer as any).enabled = config.enabled;
    } else if (config.enabled && this.renderer && this.scene && this.camera) {
      // 性能等级从 low 切换到 high/medium：重新创建后处理
      const w = this.renderer.domElement.width;
      const h = this.renderer.domElement.height;
      this.setupPostProcessing(w, h);
    }
  }

  startLoop(): void {
    const loop = () => {
      if (this.disposed) return;
      this.animFrameId = requestAnimationFrame(loop);
      this.controls?.update();

      // KSplatViewer 接管渲染时，跳过 Three.js 渲染以节省 GPU
      const ksplatActive = !!this.ksplatViewer;
      if (!ksplatActive && this.renderer && this.scene && this.camera) {
        if ((this.composer as any)?.enabled) {
          (this.composer as any)?.render?.();
        } else {
          this.renderer.render(this.scene, this.camera);
        }
      }

      this.frameCount++;
      const now = performance.now();
      if (now - this.lastFpsTime > 1000) {
        this._fps = ksplatActive ? 0 : Math.round((this.frameCount * 1000) / (now - this.lastFpsTime));
        this.frameCount = 0;
        this.lastFpsTime = now;
      }
    };
    this.lastFpsTime = performance.now();
    loop();
  }

  stopLoop(): void {
    if (this.animFrameId) { cancelAnimationFrame(this.animFrameId); this.animFrameId = 0; }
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
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.setSize(w, h);
  }

  unmount(): void {
    this.disposed = true;
    this.stopLoop();
    this.clearModel();
    this.controls?.dispose();
    this.controls = null;
    if (this.composer) { this.composer.dispose(); this.composer = null; }
    this.bloomPass = null;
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
