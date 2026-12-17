/**
 * 传统 3D 格式加载器 — T-108
 *
 * 支持 .glb / .gltf / .obj / .stl
 * 统一接口：loadTraditionalModel(url) → Promise<THREE.Group>
 *
 * 纯函数，非 Hook
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';

// ─── DRACO 解码器（复用实例，双 CDN 回退） ───
let dracoLoader: DRACOLoader | null = null;
function getDracoLoader(): DRACOLoader {
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    // 主 CDN（国内可用）+ 备用 Google CDN
    dracoLoader.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
    // setDecoderConfig 第二个参数作为 fallback
    // DRACOLoader 不原生支持 fallback，通过重写 load 实现备用路径
    const originalLoad = dracoLoader.load.bind(dracoLoader);
    dracoLoader.load = function (url: string, onLoad: any, onProgress?: any, onError?: any) {
      originalLoad(url, onLoad, onProgress, (err: any) => {
        // 国内 CDN 失败，尝试 Google CDN
        console.warn('[DRACOLoader] 主 CDN 失败，尝试备用 CDN:', err);
        dracoLoader!.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.6/');
        originalLoad(url, onLoad, onProgress, onError);
      });
    };
  }
  return dracoLoader;
}

// ─── 加载器 ───

function loadGLTF(url: string, signal?: AbortSignal): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getDracoLoader());
    loader.load(
      url,
      (gltf) => resolve(gltf.scene),
      undefined,
      (err) => reject(err),
    );
    if (signal) {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }
  });
}

function loadOBJ(url: string, signal?: AbortSignal): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    // 尝试加载同名的 MTL 材质文件
    const mtlUrl = url.replace(/\.obj$/i, '.mtl');
    const objLoader = new OBJLoader();

    fetch(mtlUrl)
      .then((res) => {
        if (res.ok) {
          const mtlLoader = new MTLLoader();
          mtlLoader.load(
            mtlUrl,
            (materials) => {
              materials.preload();
              objLoader.setMaterials(materials);
              objLoader.load(url, (obj) => resolve(obj), undefined, reject);
            },
            undefined,
            () => {
              // MTL 加载失败，回退无材质加载
              objLoader.load(url, (obj) => resolve(obj), undefined, reject);
            },
          );
        } else {
          objLoader.load(url, (obj) => resolve(obj), undefined, reject);
        }
      })
      .catch(() => {
        objLoader.load(url, (obj) => resolve(obj), undefined, reject);
      });

    if (signal) {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }
  });
}

function loadSTL(url: string, signal?: AbortSignal): Promise<THREE.Group> {
  return new Promise((resolve, reject) => {
    const loader = new STLLoader();
    loader.load(
      url,
      (geometry) => {
        const material = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.6, metalness: 0.3 });
        const mesh = new THREE.Mesh(geometry, material);
        const group = new THREE.Group();
        group.add(mesh);
        resolve(group);
      },
      undefined,
      reject,
    );
    if (signal) {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }
  });
}

// ─── 格式检测 ───

export type TraditionalFormat = 'glb' | 'gltf' | 'obj' | 'stl' | null;

export function detectTraditionalFormat(url: string): TraditionalFormat {
  const ext = url.split('?')[0].toLowerCase();
  if (ext.endsWith('.glb')) return 'glb';
  if (ext.endsWith('.gltf')) return 'gltf';
  if (ext.endsWith('.obj')) return 'obj';
  if (ext.endsWith('.stl')) return 'stl';
  return null;
}

// ─── 统一入口 ───

export async function loadTraditionalModel(url: string, signal?: AbortSignal): Promise<THREE.Group> {
  const format = detectTraditionalFormat(url);
  switch (format) {
    case 'glb':
    case 'gltf':
      return loadGLTF(url, signal);
    case 'obj':
      return loadOBJ(url, signal);
    case 'stl':
      return loadSTL(url, signal);
    default:
      throw new Error(`不支持的传统格式: ${url}`);
  }
}
