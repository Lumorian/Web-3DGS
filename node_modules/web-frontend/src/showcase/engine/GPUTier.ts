/**
 * 渲染引擎分级枚举
 *
 * 独立文件，避免与 engineRecommend.ts 互相循环引用导致 TDZ
 * "Cannot access 'GPUTier' before initialization" 错误。
 *
 * 与 WebGPUDetector 协同，UI 提示、引擎推荐、EngineManager 三处共用此枚举。
 */
export const GPUTier = {
  LOW: 'low',
  MEDIUM: 'medium',
  HIGH: 'high',
  ULTRA: 'ultra',
} as const;

export type GPUTier = (typeof GPUTier)[keyof typeof GPUTier];