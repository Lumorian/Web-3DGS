/**
 * ★ 阶段 8 续（AI 引擎推荐）核心逻辑，抽为无 DOM 依赖的纯模块，便于单元测试与联调验证脚本复用。
 * WebGPUDetector 与验证脚本均 import 本模块，避免逻辑分散 / 循环依赖。
 */
import { GPUTier } from './GPUTier';
import type { GPUInfo } from './WebGPUDetector';

/** tier → 默认引擎（静态回退，仅在无可用清单时使用）
 * ★ 与 EngineManager.autoSelect 的 GPU 映射保持一致（单一真相）：
 *   ULTRA→aholo, HIGH→spark(WebGPU 用 Spark LoD), MEDIUM→spark, LOW→iframe。
 *   supersplat 仅在「有可用清单 + Apple/高内存」时由 vendor 微调分支优先选中。 */
export const ENGINE_FOR_TIER: Record<GPUTier, string> = {
  [GPUTier.ULTRA]: 'aholo',
  [GPUTier.HIGH]: 'spark',
  [GPUTier.MEDIUM]: 'spark',
  [GPUTier.LOW]: 'iframe',
};

/**
 * 基于 GPU 能力 + 当前可用引擎清单做择优推荐（可用感知）。
 * 按 GPU 能力从高到低匹配「清单中真实存在」的最优引擎；
 * vendor 微调（Apple/高内存优先 WebGPU 后端；集显低内存优先 spark/threepipe）；无清单回退静态映射。
 *
 * @param gpu 检测结果（含 tier / adapterInfo / memoryGB）
 * @param availableEngines 当前可用引擎 key 列表（来自后台注册/stable，传空则回退静态映射）
 */
export function recommendEngine(gpu: GPUInfo, availableEngines: string[] = []): string {
  const has = (k: string) => availableEngines.includes(k);
  const candidateByTier: GPUTier[] = [GPUTier.ULTRA, GPUTier.HIGH, GPUTier.MEDIUM, GPUTier.LOW];

  const startIdx = candidateByTier.indexOf(gpu.tier);
  for (let i = startIdx; i < candidateByTier.length; i++) {
    const eng = ENGINE_FOR_TIER[candidateByTier[i]];
    if (has(eng)) return eng;
  }

  if (availableEngines.length > 0) {
    const v = (gpu.adapterInfo?.vendor || '').toLowerCase();
    if (gpu.webgpu && (v.includes('apple') || gpu.memoryGB >= 3)) {
      const prefer = availableEngines.find((e) => e === 'aholo' || e === 'supersplat');
      if (prefer) return prefer;
    }
    if (gpu.memoryGB < 1.5) {
      const fallback = availableEngines.find((e) => e === 'spark' || e === 'threepipe');
      if (fallback) return fallback;
    }
    return availableEngines[0];
  }

  return ENGINE_FOR_TIER[gpu.tier] || 'spark';
}
