/**
 * 模板预设系统 — T-401 / T-402 / T-403
 *
 * 灯光 / 背景 / 相机 预设
 * 直接操作 Three.js 场景（Spark 模式）
 */

import * as THREE from 'three';
import type { LightingPreset, BackgroundPreset, CameraPreset } from '../types/showcase';

// ═══════ T-401 灯光预设 ═══════

export interface LightingConfig {
  ambient: { color: number; intensity: number };
  directional: { color: number; intensity: number; position: [number, number, number] };
  hemisphere?: { sky: number; ground: number; intensity: number };
  fill?: { color: number; intensity: number; position: [number, number, number] };
}

export const LIGHTING_PRESETS: Record<LightingPreset, LightingConfig> = {
  daylight: {
    ambient: { color: 0xffffff, intensity: 0.4 },
    directional: { color: 0xffeedd, intensity: 1.2, position: [5, 10, 7] },
    hemisphere: { sky: 0x87ceeb, ground: 0x444444, intensity: 0.3 },
  },
  night: {
    ambient: { color: 0x4466aa, intensity: 0.2 },
    directional: { color: 0x88bbff, intensity: 0.6, position: [-3, 5, 4] },
    hemisphere: { sky: 0x112244, ground: 0x222233, intensity: 0.15 },
  },
  studio: {
    ambient: { color: 0xffffff, intensity: 0.3 },
    directional: { color: 0xffffff, intensity: 1.0, position: [3, 5, 4] },
    fill: { color: 0x8888ff, intensity: 0.5, position: [-3, 2, -2] },
  },
  art: {
    ambient: { color: 0xff88ff, intensity: 0.3 },
    directional: { color: 0xffaa44, intensity: 0.8, position: [4, 6, 5] },
    fill: { color: 0x44aaff, intensity: 0.6, position: [-3, 3, -3] },
  },
  product: {
    ambient: { color: 0xffffff, intensity: 0.5 },
    directional: { color: 0xffffff, intensity: 1.5, position: [0, 8, 2] },
    fill: { color: 0xffffff, intensity: 0.5, position: [0, 2, -5] },
  },
};

export function applyLighting(scene: THREE.Scene, preset: LightingPreset): void {
  const config = LIGHTING_PRESETS[preset];

  // 清除模板灯光（只清除带 preset-light 标记的，保留模型自带的灯光）
  const toRemove: THREE.Object3D[] = [];
  scene.traverse((child) => {
    if ((child as THREE.Object3D & { isLight?: boolean }).isLight && child.userData['preset-light']) {
      toRemove.push(child);
    }
  });
  toRemove.forEach((l) => { scene.remove(l); if ((l as any).dispose) (l as any).dispose(); });

  // 环境光
  const ambient = new THREE.AmbientLight(config.ambient.color, config.ambient.intensity);
  ambient.userData['preset-light'] = true;
  scene.add(ambient);

  // 方向光
  const dir = new THREE.DirectionalLight(config.directional.color, config.directional.intensity);
  dir.position.set(...config.directional.position);
  dir.userData['preset-light'] = true;
  scene.add(dir);

  // 半球光
  if (config.hemisphere) {
    const hemi = new THREE.HemisphereLight(config.hemisphere.sky, config.hemisphere.ground, config.hemisphere.intensity);
    hemi.userData['preset-light'] = true;
    scene.add(hemi);
  }

  // 辅助光
  if (config.fill) {
    const fill = new THREE.DirectionalLight(config.fill.color, config.fill.intensity);
    fill.position.set(...config.fill.position);
    fill.userData['preset-light'] = true;
    scene.add(fill);
  }
}

// ═══════ T-402 背景预设 ═══════

export const BACKGROUND_PRESETS: Record<BackgroundPreset, THREE.ColorRepresentation> = {
  black: 0x000000,
  white: 0xffffff,
  'gradient-blue': 0x0a0a2e,
  hdr: 0x111122,
  transparent: 0x000000,
};

export function applyBackground(renderer: THREE.WebGLRenderer, scene: THREE.Scene, preset: BackgroundPreset): void {
  if (preset === 'transparent') {
    renderer.setClearColor(0x000000, 0);
    scene.background = null;
  } else {
    const color = BACKGROUND_PRESETS[preset];
    renderer.setClearColor(color, 1);
    scene.background = new THREE.Color(color);
  }
}

// ═══════ T-403 相机预设 ═══════

export interface CameraAction {
  type: 'position' | 'orbit' | 'fly';
  target?: [number, number, number];
  position?: [number, number, number];
  duration?: number;
}

export const CAMERA_PRESETS: Record<CameraPreset, CameraAction> = {
  orbit: { type: 'orbit', target: [0, 0, 0], duration: 8000 },
  fly: { type: 'fly', target: [0, 0, 0], duration: 8000 },
  closeup: { type: 'position', position: [0, 0, 1.5], target: [0, 0, 0] },
  panoramic: { type: 'position', position: [0, 0, 5], target: [0, 0, 0] },
  custom: { type: 'position', position: [0, 0, 5], target: [0, 0, 0] },
};

export function applyCameraPreset(
  camera: THREE.PerspectiveCamera,
  controls: { target: THREE.Vector3 },
  preset: CameraPreset,
): void {
  const action = CAMERA_PRESETS[preset];
  if (action.position) {
    camera.position.set(...action.position);
  }
  if (action.target) {
    controls.target.set(...action.target);
  }
  if (action.type === 'orbit') {
    camera.position.set(2, 1, 3); // 初始位置，OrbitControls 接管旋转
  }
  camera.updateProjectionMatrix();
}

/** 相机飞行路径（Catmull-Rom 曲线） */
export function createFlightPath(): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3([
    new THREE.Vector3(3, 1.5, 3),
    new THREE.Vector3(-3, 1, 2),
    new THREE.Vector3(0, 2.5, -3),
    new THREE.Vector3(3, 1.5, 3),
  ], true);
}
