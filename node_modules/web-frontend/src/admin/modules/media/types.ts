/**
 * 视频抽帧模块 - 共享类型与常量
 */

/** 单帧结果 */
export interface FrameItem {
  name: string;
  url: string;
  sharpest?: boolean;
  angle_deg?: number;
  sharpness?: number;
  dropped?: boolean;
  matted_url?: string;
  batchError?: string | null;
}

/** 视频会话：每个视频独立一组结果（避免多视频帧混在一起） */
export interface VideoSession {
  id: string;
  videoName: string;
  meta: Record<string, any> | null;
  frames: FrameItem[];
  zipUrl: string | null;
  zipMattedUrl: string | null;
  savedAt?: string;
  createdAt: number;
}

/** 进度步骤 */
export interface ProgressStep {
  label: string;
  percent: number;
  status: 'waiting' | 'active' | 'done';
  current?: number;
  total?: number;
  left?: string;
}

/** 归一化多边形顶点 (0~1) */
export type NormalizedPoint = { x: number; y: number };

/** 抽帧参数（用于缓存/回传） */
export interface ExtractParams {
  date?: string;
  outputFormat?: string;
  frameRate?: number;
  extractMode?: 'time' | 'angle';
  angleStep?: number;
  rotationPeriod?: number;
  autoPeriod?: boolean;
  namePrefix?: string;
  nameSuffixMode?: string;
  keepVideoLocal?: boolean;
  blurThreshold?: number;
  ssimThreshold?: number;
  minFrames?: number;
  minOverlap?: number;
  autoMatting?: boolean;
  mattingModel?: string;
}

/** 缓存的抽帧结果 */
export interface CachedResult {
  videoName?: string;
  results: FrameItem[];
  zipUrl?: string | null;
  zipMattedUrl?: string | null;
  taskMeta?: Record<string, any> | null;
  extractMode?: string;
  angleStep?: number;
  rotationPeriod?: number;
  autoPeriod?: boolean;
}

/* ===================== SAM2 增强类型（阶段 A 仅声明，不接后端） ===================== */
/* 说明：以下类型为阶段 B/C 预留接口契约，阶段 A 不消费，仅保证类型体系完整、不破坏现有逻辑。 */

/** SAM2 multimask 候选（紧/中/松） */
export interface MattingCandidate {
  url: string;
  score: number;
  tightness: 'tight' | 'medium' | 'loose';
  /** 256×256 低分辨率 mask prompt（base64 PNG），供 mask_input 迭代精修回传 */
  mask_input_b64: string;
}

/** 单帧 SAM2 增强字段（阶段 B 后端返回，阶段 A 暂不写） */
export interface FrameSAM2Ext {
  /** 该帧视频传播是否成功（前端标红） */
  track_ok?: boolean;
  /** 3 个候选（紧/中/松） */
  matted_candidates?: MattingCandidate[];
  /** 是否经 mask_input 迭代精修 */
  refined?: boolean;
  /** 最终选定 mask 的 256×256 低分辨率 prompt（base64 PNG），供 refine 回传 */
  mask_input_b64?: string;
}

/** MattingPanel 子模式 */
export type MattingMode = 'single' | 'propagate';

/** 视频传播结果（阶段 B 返回） */
export interface PropagateResult {
  task_id: string;
  frames: Array<{
    name: string;
    matted_url: string;
    angle_deg: number | null;
    track_ok: boolean;
    mask_input_b64?: string;
  }>;
  track_failed_count: number;
}

/** FrameItem 扩展合并 SAM2 字段（阶段 B 后生效，阶段 A 不强制） */
export type FrameItemWithSAM2 = FrameItem & FrameSAM2Ext;

/** 本地存储 key 常量 */
export const STORAGE_KEYS = {
  PARAMS_TODAY: 'vti_params_today',
  RESULT_CACHE: 'vti_extract_result_cache',
  RESULT_CACHE_TIME: 'vti_extract_cache_time',
  FRAME_RETENTION_DAYS: 'frame_retention_days',
} as const;

/** 每批渲染数量（提升首屏速度） */
export const PAGE_SIZE = 12;
