/**
 * 格式检测与引擎选择工具 — v2.0
 *
 * 负责：
 *   - 从 URL + format 字段检测真实模型格式
 *   - 判断是否为有效模型 URL（非 meta.json）
 *   - 解析真实可用的模型 URL（修复 stream_url=meta.json 问题）
 *   - 为模型选择最佳渲染引擎（智能策略）
 *   - 设备能力检测与适配
 */

import type { EngineType, ModelFormat, DeviceTier } from '../types/showcase';

// ─── 设备检测 ─────────────────────────────────────────────

/**
 * 检测当前设备能力
 */
/**
 * 检测当前设备能力（纯函数版本，非 Hook）
 * 注意：与 useDeviceDetect.ts 功能重复，后续应统一为单一实现
 */
export function detectDeviceTier(): DeviceTier {
  let canvas: HTMLCanvasElement | null = null;
  // 检测 WebGL 能力
  canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
  
  if (!gl) { canvas.remove(); return 'low'; }

  // 检测 GPU 信息（通过 debug extension）
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : '';
  
  // 释放 WebGL 上下文和 canvas
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  canvas.remove();
  
  // 检测内存（如果支持）
  const memory = (performance as any).memory;
  const memoryMB = memory ? memory.jsHeapSizeLimit / (1024 * 1024) : 0;

  // 检测是否为移动设备
  const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

  // 高端设备判断
  const isHighEnd = 
    (memoryMB > 4096 && !isMobile) || // 桌面端 + >4GB 内存
    /NVIDIA|Radeon|GeForce|RTX|GTX/i.test(renderer); // 独立显卡

  // 低端设备判断
  const isLowEnd = 
    isMobile || 
    memoryMB < 2048 || // <2GB 内存
    /Intel|Mali|Adreno [3-5]/i.test(renderer); // 低端集成显卡

  if (isHighEnd) return 'high';
  if (isLowEnd) return 'low';
  return 'medium';
}

// ─── 格式检测 ───────────────────────────────────────────────

/**
 * 从 URL 和 format 字段检测真正的模型格式
 */
export function detectModelFormat(url: string = '', format?: string): ModelFormat {
  const lower = url.toLowerCase();
  const fmt = (format || '').toLowerCase();

  // 2026-08-16：后端存储为 streaming 的 meta.json+webp 渐进式资源，优先按 format 识别
  if (fmt === 'streaming') return 'streaming';

  if (lower.endsWith('.ksplat') || fmt === 'ksplat') return 'ksplat';
  if (lower.endsWith('.rad') || lower.includes('.rad') || fmt === 'rad') return 'rad';
  if (lower.endsWith('.splat') || lower.includes('.splat') || fmt === 'splat') return 'splat';
  if (lower.endsWith('.spz') || lower.includes('.spz') || fmt === 'spz') return 'spz';
  if (lower.endsWith('.sog') || lower.includes('.sog') || fmt === 'sog') return 'sog';
  if (lower.endsWith('.ply') || lower.includes('.ply') || fmt === 'ply') return 'ply';
  if (lower.endsWith('.glb') || fmt === 'glb') return 'glb';
  if (lower.endsWith('.gltf') || fmt === 'gltf') return 'glb';
  if (lower.endsWith('.obj') || fmt === 'obj') return 'obj';
  if (lower.endsWith('.stl') || fmt === 'stl') return 'stl';
  return 'unknown';
}

// ─── 格式标签 ───────────────────────────────────────────────

/**
 * 获取模型格式的显示标签
 */
export function getFormatLabel(fmt: ModelFormat): string {
  const labels: Record<ModelFormat, string> = {
    ply: 'PLY',
    spz: 'SPZ',
    splat: 'Splat',
    ksplat: 'KSPLAT',
    rad: 'RAD',
    sog: 'SOG',
    streaming: 'STREAMING',
    glb: 'GLB',
    gltf: 'GLTF',
    obj: 'OBJ',
    stl: 'STL',
    unknown: '未知',
  };
  return labels[fmt] || '未知';
}

/**
 * 获取格式对应的颜色
 */
export function getFormatColor(fmt: ModelFormat): string {
  const colors: Record<ModelFormat, string> = {
    ply: 'rgba(59,130,246,0.9)',      // 蓝色
    spz: 'rgba(168,85,247,0.9)',      // 紫色
    splat: 'rgba(236,72,153,0.9)',    // 粉色
    ksplat: 'rgba(34,211,238,0.9)',   // 青色
    rad: 'rgba(16,185,129,0.9)',      // 绿色
    sog: 'rgba(245,158,11,0.9)',      // 琥珀色（SOG 专属）
    streaming: 'rgba(16,185,129,0.9)', // 绿色（流式渐进加载）
    glb: 'rgba(249,115,22,0.9)',      // 橙色
    gltf: 'rgba(249,115,22,0.9)',     // 橙色
    obj: 'rgba(234,179,8,0.9)',       // 黄色
    stl: 'rgba(239,68,68,0.9)',       // 红色
    unknown: 'rgba(156,163,175,0.9)', // 灰色
  };
  return colors[fmt] || 'rgba(156,163,175,0.9)';
}

// ─── URL 有效性 ─────────────────────────────────────────────

/**
 * 判断 URL 是否为有效的模型文件（非 meta.json 等非模型文件）
 */
export function isValidModelUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (lower.includes('meta.json') || lower.endsWith('.json')) return false;
  return /\.(ply|spz|splat|ksplat|rad|sog|glb|gltf|obj|stl)(\?.*)?$/i.test(lower);
}

// ─── URL 解析（核心修复）───────────────────────────────────

/**
 * 获取真实可用的模型 URL
 *
 * 修复 bug：数据库 stream_url 指向 meta.json 而非 .ply 文件
 * 策略：
 *   1. 优先用 modelUrl（数据库里这是真正的 .ply 路径）
 *   2. 其次用 streamUrl（确保不是 meta.json）
 *   3. 如果两者都是 meta.json，回退到 streamUrl（iframe viewer 可以处理 meta.json 的 PLY）
 *   4. 最终回退到任意非空 URL
 */
export function resolveModelUrl(streamUrl?: string, modelUrl?: string): string {
  if (modelUrl && isValidModelUrl(modelUrl)) return modelUrl;
  if (streamUrl && isValidModelUrl(streamUrl)) return streamUrl;
  if (modelUrl) return modelUrl;
  if (streamUrl) return streamUrl;
  return '';
}

// ─── 引擎选择（智能策略 v2.0）────────────────────────────────────────────

/**
 * 引擎选择策略配置
 */
const ENGINE_STRATEGY = {
  // 大文件阈值（100MB）
  LARGE_FILE_THRESHOLD: 100 * 1024 * 1024,
  // 超大文件阈值（500MB），强制使用 iframe
  HUGE_FILE_THRESHOLD: 500 * 1024 * 1024,
};

/**
 * 为模型选择最佳渲染引擎（智能策略 v2.0）
 *
 * 策略（优先级从高到低）：
 *   1. 压缩/流式格式：KSPLAT/RAD/SOG/streaming → iframe（MKelloGG 已下架，SuperSplat 支持）
 *   2. SuperSplat 原生格式：SPZ/SPLAT → iframe（原生支持、坐标系正确，规避 Spark 硬编码旋转倒立）
 *   3. PLY → iframe（SuperSplat/PlayCanvas 官方推荐的 Web 交付与编辑路径，大文件内存更友好）
 *   4. 传统 3D 格式：GLB/GLTF/OBJ/FBX → threepipe；STL → Spark（threepipe 无 STLLoader）
 *   5. 默认 → iframe（兼容性最好）
 *   注：用户仍可在引擎按钮手动切换到 Spark（含后处理）做对比，自动推断仅决定默认项。
 */
/**
 * ★ 格式→引擎硬性映射表（2026-08-25 重构）
 *
 * 设计原则：
 *   - 某些格式只能由特定引擎渲染（技术限制），不允许菜单绑定覆盖
 *   - 某些格式两种引擎都能渲染，但默认推荐一个（可被覆盖）
 *   - 菜单绑定只对「双引擎兼容」格式生效
 */
export const FORMAT_ENGINE_RULES: Record<ModelFormat, {
  /** 唯一能渲染此格式的引擎（undefined = 多引擎可用） */
  required?: EngineType;
  /** 默认推荐引擎（当 required 未设置时） */
  default: EngineType;
  /** 是否允许菜单绑定覆盖 default */
  overridable: boolean;
}> = {
  // ── 只能走 iframe 的格式 ──
  sog:        { required: 'iframe', default: 'iframe', overridable: false },  // SogBundleParser 仅 SuperSplat
  streaming:  { required: 'iframe', default: 'iframe', overridable: false },  // meta.json+webp 渐进加载
  ksplat:     { required: 'iframe', default: 'iframe', overridable: false },  // MKelloGG 已下架
  rad:        { required: 'iframe', default: 'iframe', overridable: false },

  // ── 3DGS 原生格式：默认 iframe（SuperSplat/PlayCanvas 色彩还原最优）──
  //   注：Spark 对 .splat/.spz 的 SH 球谐系数处理不如 PlayCanvas 完善，
  //   实测色彩过曝泛白（ACESFilmic toneMapping + 无 gamma 校正）。
  //   用户仍可通过引擎按钮手动切换到 Spark 做对比。
  spz:        { default: 'iframe',   overridable: false },
  splat:      { default: 'iframe',   overridable: false },

  // ── 双引擎兼容（允许菜单绑定覆盖）──
  ply: {
    default: 'spark',
    overridable: true,
    // PLY 大文件策略在 selectBestEngine 中动态判断
  },
  glb:        { default: 'threepipe', overridable: true },
  gltf:       { default: 'threepipe', overridable: true },
  obj:        { default: 'threepipe', overridable: true },
  stl:        { default: 'spark',     overridable: true },
  unknown:    { default: 'iframe',    overridable: false },
};

export function selectBestEngine(fmt: ModelFormat, fileSize?: number, deviceTier?: DeviceTier): EngineType {
  const rule = FORMAT_ENGINE_RULES[fmt];

  // ★ 硬性规则：如果格式规定了唯一引擎，直接返回，不接受任何覆盖
  if (rule?.required) {
    return rule.required;
  }

  // ── PLY 特殊逻辑：按文件大小动态选择 ──
  if (fmt === 'ply') {
    if (fileSize && fileSize > ENGINE_STRATEGY.HUGE_FILE_THRESHOLD) return 'iframe';
    if (fileSize && fileSize > ENGINE_STRATEGY.LARGE_FILE_THRESHOLD) return 'iframe';
    if (deviceTier === 'low') return 'iframe';
    return 'spark';
  }

  // ── 其他格式：返回 rule.default ──
  return rule?.default ?? 'spark';
}

/**
 * 判断某格式是否允许被菜单绑定覆盖默认引擎选择
 */
export function isFormatOverridable(fmt: ModelFormat): boolean {
  return FORMAT_ENGINE_RULES[fmt]?.overridable ?? false;
}

/**
 * 获取引擎优先级（用于回退链排序）
 */
export function getEnginePriority(engine: EngineType): number {
  const priorities: Record<EngineType, number> = {
    spark: 1,       // 最高优先级（最佳平衡）
    threepipe: 2,   // 第二优先级（传统网格）
    iframe: 5,      // 最后回退（兼容性最好）
    aholo: 6,       // 实验性
    // 已下架引擎：保留 key 避免 TS 报错，但实际 UI/自动推断不再使用
    mkkellogg: 99,
    playcanvas: 99,
  };
  return priorities[engine] ?? 99;
}

// ─── 引擎信息 ─────────────────────────────────────────────

export interface EngineOption {
  id: EngineType;
  label: string;
  icon: string;
  desc: string;
  formats: string[];
  recommended: string[];
  tier: DeviceTier[]; // 推荐的设备等级
}

// ★ 前台展示/自动推断只用这 3 个引擎：
//   - iframe: SuperSplat/PlayCanvas 预构建 viewer（3DGS 族格式最全）
//   - spark: 3DGS + 传统网格
//   - threepipe: 传统网格通用；threepipe 没有内置 PLY/Splat/STL/KSPLAT 加载器，不写进 formats 避免误导
export const ENGINE_OPTIONS: EngineOption[] = [
  {
    id: 'spark',
    label: 'Spark',
    icon: '⚡',
    desc: '流式 LOD + 后处理（推荐）',
    formats: ['PLY', 'SPZ', 'Splat', 'KSPLAT', 'GLB', 'OBJ', 'GLTF'],
    recommended: ['ply'],
    tier: ['high', 'medium'],
  },
  {
    id: 'threepipe',
    label: 'Threepipe',
    icon: '🔧',
    desc: '多格式通用引擎（传统网格）',
    formats: ['GLB', 'GLTF', 'OBJ', 'FBX', 'DRACO', 'ZIP'],
    recommended: ['glb', 'gltf', 'obj', 'fbx'],
    tier: ['high', 'medium'],
  },
  {
    id: 'iframe',
    label: 'iframe',
    icon: '🖼️',
    desc: '独立 Viewer（兼容性最好）',
    formats: ['PLY', 'SPZ', 'Splat', 'SOG', 'KSPLAT'],
    recommended: [],
    tier: ['low', 'medium', 'high'],
  },
];

/**
 * 获取引擎的描述信息
 */
export function getEngineInfo(id: EngineType): EngineOption | undefined {
  return ENGINE_OPTIONS.find((e) => e.id === id);
}

/**
 * 获取推荐引擎（用于显示）
 */
export function getRecommendedEngine(fmt: ModelFormat): EngineOption | undefined {
  return ENGINE_OPTIONS.find((e) => e.recommended.includes(fmt));
}

/**
 * 获取适合当前设备的引擎列表（按优先级排序）
 */
export function getEnginesForDevice(deviceTier: DeviceTier): EngineOption[] {
  return ENGINE_OPTIONS
    .filter((e) => e.tier.includes(deviceTier))
    .sort((a, b) => {
      const aPrio = getEnginePriority(a.id);
      const bPrio = getEnginePriority(b.id);
      return aPrio - bPrio;
    });
}
