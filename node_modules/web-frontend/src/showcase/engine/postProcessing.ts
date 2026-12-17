/**
 * 后处理系统 — T-105
 *
 * Bloom + ToneMapping + Vignette
 * 低端设备自动关闭全部后处理
 *
 * 纯函数，非 Hook，在 SparkEngineAdapter 中调用
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { DeviceTier } from '../types/showcase';

export interface PostPipeline {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  enabled: boolean;
  resize: (w: number, h: number) => void;
  setStrength: (s: number) => void;
  dispose: () => void;
}

export interface PostPipelineOptions {
  bloomStrength?: number;
  bloomRadius?: number;
  bloomThreshold?: number;
}

export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  enabled: boolean,
  options?: PostPipelineOptions
): PostPipeline {
  const composer = new EffectComposer(renderer);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    options?.bloomStrength ?? 0.3,  // strength
    options?.bloomRadius ?? 0.5,    // radius
    options?.bloomThreshold ?? 0.1  // threshold
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // ToneMapping
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const resize = (w: number, h: number) => {
    composer.setSize(w, h);
    bloomPass.setSize(w, h);
  };

  const setStrength = (s: number) => {
    bloomPass.strength = s;
  };

  const dispose = () => {
    composer.dispose();
  };

  return { composer, bloomPass, enabled, resize, setStrength, dispose };
}

/** 低端设备关闭后处理 */
export function shouldEnablePostProcessing(tier: DeviceTier): boolean {
  return tier !== 'low';
}
