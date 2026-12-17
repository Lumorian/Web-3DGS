/**
 * useDeviceDetect — 设备能力检测 Hook
 *
 * 检测 WebGL/WebGPU/GPU/内存/网络 → 返回 DeviceInfo
 * 3 档设备分级：high / medium / low
 * 所有异常都有兜底值，永不抛错
 */

import { useState } from 'react';
import type { DeviceInfo, DeviceTier } from '../types/showcase';

// ─── GPU 分级正则（按渲染能力排序） ───
const GPU_PATTERNS: { tier: DeviceTier; regex: RegExp }[] = [
  // 高端
  { tier: 'high', regex: /(RTX\s?40|RX\s?79|RX\s?69|A100|V100|M2\s?Pro|M2\s?Max|M3\s?Pro|M3\s?Max|Adreno\s?74[05]|A17\s?Pro)/i },
  // 中端
  { tier: 'medium', regex: /(GTX\s?16|RTX\s?20|RTX\s?30[56789]|RX\s?5[6789]|RX\s?6[0-5]|A14|A15|A16|M1|M2|M3|Adreno\s?6[0-9]{2}|Mali-G[7-9]|Intel\s?Iris\s?Xe|UHD\s?7[0-9]{2})/i },
];

function detectGPU(): string {
  let canvas: HTMLCanvasElement | null = null;
  try {
    canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 'unknown';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? (gl as any).getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    (gl as WebGLRenderingContext).getExtension('WEBGL_lose_context')?.loseContext();
    return String(renderer || 'unknown');
  } catch {
    return 'unknown';
  } finally {
    // 释放 canvas 资源
    canvas?.remove();
  }
}

function detectWebGLVersion(): 1 | 2 | false {
  try {
    if (!!document.createElement('canvas').getContext('webgl2')) return 2;
    if (!!document.createElement('canvas').getContext('webgl')) return 1;
    return false;
  } catch {
    return false;
  }
}

function detectWebGPU(): boolean {
  try {
    return 'gpu' in navigator && !!navigator.gpu;
  } catch {
    return false;
  }
}

function tierFromGPU(gpu: string): DeviceTier {
  for (const p of GPU_PATTERNS) {
    if (p.regex.test(gpu)) return p.tier;
  }
  return 'medium'; // 未识别 GPU 默认中端
}

function detectMemory(): number {
  try {
    return (navigator as any).deviceMemory || 4;
  } catch {
    return 4;
  }
}

function detectNetwork(): 'slow' | 'medium' | 'fast' {
  try {
    const conn = (navigator as any).connection;
    if (!conn) return 'medium';
    if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return 'slow';
    if (conn.effectiveType === '3g') return 'medium';
    return 'fast';
  } catch {
    return 'medium';
  }
}

function detectMobile(): boolean {
  return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function detectIOS(): boolean {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function detectWechat(): boolean {
  return /miniprogram/i.test(navigator.userAgent) || !!(window as any).__wxjs_environment;
}

function determineTier(gpu: string, webgl: false | 1 | 2, memory: number, isMobile: boolean): DeviceTier {
  // 无 WebGL → low
  if (!webgl) return 'low';

  // 微信/低内存 → 降一级
  const baseTier = tierFromGPU(gpu);
  if (memory <= 2) return 'low';
  if (isMobile && memory < 4) return baseTier === 'high' ? 'medium' : 'low';

  return baseTier;
}

export function useDeviceDetect(): DeviceInfo {
  const [info] = useState<DeviceInfo>(() => {
    const gpu = detectGPU();
    const webglVersion = detectWebGLVersion();
    const memory = detectMemory();
    const isMobile = detectMobile();
    const tier = determineTier(gpu, webglVersion, memory, isMobile);

    return {
      tier,
      webgl: webglVersion !== false,
      webglVersion: webglVersion || 1,
      webgpu: detectWebGPU(),
      gpu,
      memory,
      network: detectNetwork(),
      isMobile,
      isIOS: detectIOS(),
      isWechat: detectWechat(),
      screenSize: { w: window.innerWidth, h: window.innerHeight },
    };
  });

  return info;
}
