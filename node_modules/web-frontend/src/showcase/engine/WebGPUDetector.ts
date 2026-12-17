/**
 * WebGPU 设备检测器
 * 
 * 自动检测设备 GPU 能力并分级，实现智能引擎选择：
 * - LOW: WebGL1 only（极老设备）
 * - MEDIUM: WebGL2（绝大多数设备）
 * - HIGH: WebGPU available（高端移动/中端桌面）
 * - ULTRA: WebGPU + high memory（旗舰级设备）
 * 
 * 引擎自动选择策略：
 * - ULTRA/HIGH → supersplat (WebGPU 后端，最快)
 * - MEDIUM → spark (WebGL2 稳定版，LoD 流式)
 * - LOW → threepipe (通用回退)
 */
// ★ 阶段 8（AI 引擎推荐）：接入当前后台真实可用引擎清单，使推荐可用感知
import { getAvailableEngineKeys } from '../../core/template/resolveViewer';
// ★ 阶段 8 续：recommendEngine 纯逻辑抽到 engineRecommend.ts（无 DOM 依赖，可单测/联调复用）
import { recommendEngine as recommendEngineFn, ENGINE_FOR_TIER } from './engineRecommend';
// ★ GPUTier 抽到独立文件，避免与 engineRecommend 互相循环引用导致 TDZ
import { GPUTier } from './GPUTier';
export { GPUTier } from './GPUTier';

export interface GPUAdapterInfo {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
}

export interface GPUInfo {
  tier: GPUTier;
  webgpu: boolean;
  webgl2: boolean;
  deviceName: string;
  memoryGB: number;
  recommendedEngine: string;
  details: string;
  /** ★ 阶段 8 增强：WebGPU 适配器原始信息（vendor/architecture/description），用于精准引擎推荐 */
  adapterInfo?: GPUAdapterInfo;
  /** ★ 阶段 8 增强：浏览器是否声明支持 WebGPU（navigator.gpu 存在），与「能否拿到 adapter」区分 */
  webgpuSupported: boolean;
}

export class WebGPUDetector {
  private static cachedResult: GPUInfo | null = null;

  /**
   * 检测设备 GPU 能力（结果缓存）
   */
  static async detect(): Promise<GPUInfo> {
    if (this.cachedResult) return this.cachedResult;

    let tier: GPUTier = GPUTier.MEDIUM;
    let webgpu = false;
    let webgl2 = false;
    let deviceName = 'Unknown GPU';
    let memoryGB = 1;
    let details = '';

    // 1. 检测 WebGL
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      webgl2 = !!gl;

      if (gl) {
        const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
        if (debugInfo) {
          deviceName = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || 'Unknown GPU';
          deviceName = this.normalizeDeviceName(deviceName);
        }
      } else {
        tier = GPUTier.LOW;
        deviceName = 'WebGL1 Only';
      }
    } catch {
      tier = GPUTier.LOW;
      deviceName = 'No WebGL';
    }

    // 2. 检测 WebGPU
    const webgpuSupported = 'gpu' in navigator;
    let adapterInfo: GPUAdapterInfo | undefined;
    if (webgpuSupported) {
      try {
        const adapter = await navigator.gpu.requestAdapter({
          powerPreference: 'high-performance',
        });
        webgpu = !!adapter;

        if (adapter) {
          tier = GPUTier.HIGH;

          // ★ 阶段 8 修复：requestAdapterInfo() 已在 Chrome 120+ 废弃，
          //   改用同步属性 `adapter.info`（或 navigator.gpu.getAdapterInfo，回退）。
          let info: any = null;
          try {
            // @ts-ignore：adapter.info 为较新标准属性
            info = adapter.info;
          } catch {
            info = null;
          }
          if (!info && typeof (navigator.gpu as any).getAdapterInfo === 'function') {
            try {
              // ★ 标准 API 为无参调用：navigator.gpu.getAdapterInfo()，传 adapter 在部分实现会抛错
              info = await (navigator.gpu as any).getAdapterInfo();
            } catch {
              info = null;
            }
          }
          if (info) {
            adapterInfo = {
              vendor: info.vendor || '',
              architecture: info.architecture || '',
              device: info.device || '',
              description: info.description || '',
            };
            const desc = adapterInfo.description || `${adapterInfo.vendor} ${adapterInfo.architecture}`.trim();
            if (desc) deviceName = desc;
          }

          // ★ 阶段 8 增强：基于 maxStorageBufferBindingSize 估算显存档位（比 maxBufferSize 更接近真实上限）
          if ((adapter as any).limits) {
            const limits = (adapter as any).limits;
            const maxStore = limits.maxStorageBufferBindingSize
              || limits.maxBufferSize || 0;
            const est = maxStore / (1024 * 1024 * 1024);
            // 真实设备显存通常远大于单 buffer 上限；用经验系数折算并封顶，避免集显被高估为 ULTRA
            memoryGB = Math.min(Math.max(est * 4, 0.5), 8);

            // ★ 口径一致：ULTRA 判定统一用「折算后显存 memoryGB」（与展示一致），
            //   避免 est（未折算）判 ULTRA 但 memoryGB（×4）描述矛盾的临界情况。
            if (memoryGB >= 4) {
              tier = GPUTier.ULTRA;
            }
          }
        }
      } catch {
        // WebGPU 请求失败，保持在 WebGL 检测结果
      }
    }

    // 3. 特殊设备识别（★ 阶段 8：优先用 adapterInfo.vendor/architecture，回退 deviceName）
    const v = (adapterInfo?.vendor || '').toLowerCase();
    const arch = (adapterInfo?.architecture || '').toLowerCase();
    const vendorIsApple = v.includes('apple') || arch.includes('apple');
    if (vendorIsApple || deviceName.includes('Apple')) {
      // Apple Silicon（M1/M2/M3/M4）：统一内存架构，WebGPU 下视为 ULTRA
      memoryGB = Math.max(memoryGB, 3);
      tier = webgpu ? GPUTier.ULTRA : GPUTier.HIGH;
    } else if (v.includes('intel') || deviceName.includes('Intel')) {
      if (deviceName.includes('Iris') || arch.includes('iris')) {
        // Intel 集显（Iris）：显存受限
        memoryGB = Math.min(memoryGB, 0.5);
      } else {
        memoryGB = Math.min(memoryGB, 1);
      }
    }

    // 4. 构建详情
    const tierLabels: Record<GPUTier, string> = {
      [GPUTier.LOW]: '低端设备',
      [GPUTier.MEDIUM]: '标准设备',
      [GPUTier.HIGH]: '高端设备 (WebGPU)',
      [GPUTier.ULTRA]: '旗舰设备 (WebGPU + 大内存)',
    };

    details = `${tierLabels[tier]} | ${deviceName} | WebGPU:${webgpu} WebGL2:${webgl2} | Mem:~${memoryGB.toFixed(1)}GB`;

    // ★ 阶段 8（AI 引擎推荐）：可用感知择优——优先用后台真实可用引擎清单，否则回退静态映射
    const availableEngines = getAvailableEngineKeys();
    const baseInfo: GPUInfo = {
      tier,
      webgpu,
      webgl2,
      deviceName,
      memoryGB,
      recommendedEngine: ENGINE_FOR_TIER[tier],
      details,
      adapterInfo,
      webgpuSupported,
    };
    const recommendedEngine = this.recommendEngine(baseInfo, availableEngines);

    const result: GPUInfo = {
      ...baseInfo,
      recommendedEngine,
      details: availableEngines.length
        ? `${details} | 推荐:${recommendedEngine}(可用感知)`
        : `${details} | 推荐:${recommendedEngine}(静态)`,
    };

    this.cachedResult = result;
    return result;
  }

  /**
   * 获取当前 GPU 分级对应的推荐引擎（静态回退，不感知可用引擎）
   */
  static getEngineForTier(tier: GPUTier): string {
    return ENGINE_FOR_TIER[tier] || 'spark';
  }

  /**
   * ★ 阶段 8（AI 引擎推荐）：基于 GPU 能力 + 当前可用引擎清单做择优推荐。
   * 委托给 engineRecommend.ts 的纯函数（单一数据源，可单测）。
   *
   * @param gpu 检测结果（含 tier / adapterInfo / memoryGB）
   * @param availableEngines 当前可用引擎 key 列表（来自后端注册/stable，传空则回退静态映射）
   * @returns 推荐引擎 key
   */
  static recommendEngine(gpu: GPUInfo, availableEngines: string[] = []): string {
    return recommendEngineFn(gpu, availableEngines);
  }


  /**
   * 判断是否为高端设备（WebGPU 可用）
   */
  static isHighEndDevice(info: GPUInfo): boolean {
    return info.tier === GPUTier.HIGH || info.tier === GPUTier.ULTRA;
  }

  /**
   * 清除缓存（用于重新检测）
   */
  static clearCache(): void {
    this.cachedResult = null;
  }

  // ─── Internal helpers ───

  private static normalizeDeviceName(name: string): string {
    // 简化 GPU 名称
    const patterns: [RegExp, string][] = [
      [/ANGLE\s*\(([^)]+)\)/, '$1'],
      [/NVIDIA GeForce (RTX \d+)/, 'NVIDIA $1'],
      [/Intel.*?((?:UHD|HD|Iris)\s*\w*\s*\d*)/, 'Intel $1'],
      [/Apple (M\d+\s*\w*)/, 'Apple $1'],
      [/Radeon (RX \d+)/, 'AMD $1'],
      [/Qualcomm.*(Adreno\s*\w+)/, 'Snapdragon $1'],
      [/ARM.*(Mali[-\s]\w+)/, 'ARM $1'],
    ];

    for (const [pattern, replacement] of patterns) {
      if (pattern.test(name)) {
        return name.replace(pattern, replacement).trim();
      }
    }

    return name.split('Direct3D')[0].trim();
  }
}
