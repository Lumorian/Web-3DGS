/** 3D 模型展示类型定义 — 零 any */

import type { ModelTransformParams } from '../../types/render-config';

// ─── 设备能力 ───
export type DeviceTier = 'high' | 'medium' | 'low';

export interface DeviceInfo {
  tier: DeviceTier;
  webgl: boolean;
  webglVersion: 1 | 2;
  webgpu: boolean;
  gpu: string;
  memory: number;        // GB
  network: 'slow' | 'medium' | 'fast';
  isMobile: boolean;
  isIOS: boolean;
  isWechat: boolean;
  screenSize: { w: number; h: number };
}

// ─── 渲染引擎 ───
export type EngineType = 'spark' | 'aholo' | 'playcanvas' | 'mkkellogg' | 'threepipe' | 'iframe';

export type EngineStatus = 'idle' | 'mounting' | 'ready' | 'switching' | 'error';

export type LoadingStage = 'idle' | 'poster' | 'loading' | 'ready' | 'error';

export interface EngineAdapter {
  mount(container: HTMLElement): Promise<void>;
  loadModel(url: string, options?: { modelTransform?: ModelTransformParams; signal?: AbortSignal }): Promise<void>;
  setPerformanceTier(tier: DeviceTier): void;
  startLoop(): void;
  stopLoop(): void;
  resize(w: number, h: number): void;
  unmount(): void;
  readonly fps?: number;
  readonly isReady: boolean;
  /** 获取相机状态（可选实现，iframe 引擎可通过 message 获取） */
  getCameraState?(): { position: [number, number, number]; target: [number, number, number] } | null;
  /** 恢复保存的相机（可选实现，Spark paged 模式需要，iframe 通过 URL param） */
  restoreCamera?(jsonParams: string): void;
}

/** 相机初始化参数 */
export interface EngineInitCamera {
  position?: [number, number, number];
  target?: [number, number, number];
  fov?: number;
  near?: number;
  far?: number;
}

/** 引擎初始化配置 */
export interface EngineInitConfig {
  container: HTMLElement;
  canvas?: HTMLCanvasElement;
  modelUrl?: string;
  modelTransform?: ModelTransformParams;
  backgroundColor?: string;
  performanceTier?: DeviceTier;
  signal?: AbortSignal;
  /** 是否开启抗锯齿 */
  antialias?: boolean;
  /** 初始相机参数 */
  camera?: EngineInitCamera;
}

/** 模型源 */
export type ModelSource = ModelItem | { url: string; name?: string; format?: ModelFormat };

// ─── 模型格式 ───
export type ModelFormat = 'ply' | 'spz' | 'splat' | 'ksplat' | 'rad' | 'sog' | 'streaming' | 'glb' | 'gltf' | 'obj' | 'stl' | 'unknown';

// ─── 模型 ───
export interface ModelItem {
  id: string;
  name: string;
  // 优先用 modelUrl（真正的模型文件），streamUrl 可能是 meta.json
  modelUrl: string;
  streamUrl?: string;
  thumbnailUrl?: string;
  posterUrl?: string;
  format: ModelFormat;
  formatLabel: string;  // 如 "PLY 格式" "KSPLAT 压缩"
  fileSize?: number;
  category?: string;
  engineHint?: EngineType;  // 建议使用的引擎
  /** 单模型方向/坐标系校正（来自 metadata_json.renderConfig.modelTransform） */
  modelTransform?: ModelTransformParams;
}

// ─── 相机 ───
export interface CameraState {
  position: [number, number, number];
  target: [number, number, number];
  zoom: number;
}

// ─── 模板 ───
export type LightingPreset = 'daylight' | 'night' | 'studio' | 'art' | 'product';
export type BackgroundPreset = 'black' | 'white' | 'gradient-blue' | 'hdr' | 'transparent';
export type CameraPreset = 'orbit' | 'fly' | 'closeup' | 'panoramic' | 'custom';

export interface TemplateState {
  lighting: LightingPreset;
  background: BackgroundPreset;
  camera: CameraPreset;
}

// ─── 加载进度 ───
export interface LoadProgress {
  stage: LoadingStage;
  percent: number;
  message?: string;
}
