/**
 * Gallery API Service
 * 画廊页面数据接口服务
 */

const API_BASE = '/api/v1';

export interface GalleryModelItem {
  id: string;
  name: string;
  description?: string;
  category: string;
  format: string;
  model_url: string;
  stream_url?: string;  // 流式渲染URL（优先使用）
  has_streaming?: boolean;  // 磁盘上是否有 meta.json+.webp 流式渲染文件
  camera_params?: string;  // 保存的镜头参数JSON
  thumbnail_url?: string;
  tags?: string[];
  file_size: number;
  created_at: string;
  likes_count?: number;
  views_count?: number;
  metadata_json?: Record<string, any>;  // 模型元数据（含 renderConfig.modelTransform）
}

export interface GalleryListResponse {
  data: GalleryModelItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

/**
 * 获取公开模型列表（画廊展示用）
 */
export async function fetchPublicModels(params?: {
  page?: number;
  page_size?: number;
  category?: string;
}): Promise<GalleryListResponse> {
  const searchParams = new URLSearchParams();
  if (params?.page) searchParams.set('page', String(params.page));
  if (params?.page_size) searchParams.set('page_size', String(params.page_size));
  if (params?.category) searchParams.set('category', params.category);

  const url = `${API_BASE}/models/public${searchParams.toString() ? '?' + searchParams.toString() : ''}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch models: ${res.statusText}`);
  }
  return res.json();
}

/**
 * 从后端 API 获取模型分类列表
 */
export async function fetchModelCategories(): Promise<string[]> {
  try {
    const data = await fetchPublicModels({ page_size: 100 });
    const categories = new Set<string>();
    data.data.forEach(m => {
      if (m.category) categories.add(m.category);
    });
    return Array.from(categories).sort();
  } catch {
    return [];
  }
}

/**
 * 模型分类中文显示映射
 */
export const CATEGORY_LABELS: Record<string, string> = {
  character: '角色',
  scene: '场景',
  prop: '道具',
  vehicle: '车辆',
  box: '精品盒',
  animation: '动画',
  nature: '自然',
  animal: '动物',
  architecture: '建筑',
  food: '食品',
  industry: '工业',
  art: '艺术',
  other: '其他',
};

/** 模型分类英文显示映射（与 CATEGORY_LABELS 对称） */
export const CATEGORY_LABELS_EN: Record<string, string> = {
  character: 'Character',
  scene: 'Scene',
  prop: 'Prop',
  vehicle: 'Vehicle',
  box: 'Gift Box',
  animation: 'Animation',
  nature: 'Nature',
  animal: 'Animal',
  architecture: 'Architecture',
  food: 'Food',
  industry: 'Industry',
  art: 'Art',
  other: 'Other',
};

/** 按当前语言返回分类显示名 */
export function getCategoryLabel(cat?: string | null, isZh = true): string {
  const key = cat || 'other';
  return isZh ? (CATEGORY_LABELS[key] || key) : (CATEGORY_LABELS_EN[key] || key);
}

/**
 * 格式化文件大小
 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
  return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
}

/**
 * 归一化流式渲染地址。
 *
 * 说明：
 * - supersplat-viewer26 内部根据 URL 后缀选择 parser：
 *   - .sog  → SogBundleParser，直接下载 sog 自包含 bundle
 *   - meta.json / .json → SogParser，按索引加载 webp 分片
 * - 因此 .sog 文件【不要】改写成 meta.json，否则会遇到 404 且失去 bundle 能力。
 */
export function normalizeStreamUrl(
  model: Pick<GalleryModelItem, 'model_url' | 'stream_url' | 'format' | 'has_streaming'>
): string {
  return resolveGalleryStreamUrl(model);
}

/**
 * 解析画廊流式入口：
 * 1. 后端已给出 stream_url（指向 meta.json 的 PCSOGS 目录）直接复用；
 * 2. model_url 以 .sog 结尾 → 保留 .sog，让 viewer SogBundleParser 直接加载；
 * 3. 其它返回原 model_url。
 */
export function resolveGalleryStreamUrl(
  model: Pick<GalleryModelItem, 'model_url' | 'stream_url' | 'format' | 'has_streaming'>
): string {
  // 后端明确返回的流式地址优先级最高（指向 meta.json 的已解包目录）
  if (model.stream_url) return model.stream_url;

  const raw = model.model_url;
  if (!raw) return '';

  // .sog 自包含 bundle：直接交给 viewer 解析，禁止改写成 /meta.json
  if (raw.toLowerCase().endsWith('.sog')) {
    return raw;
  }

  return raw;
}

/**
 * 判断模型在画廊中是否应走流式渲染（iframe / SuperSplat viewer）。
 * 只要解析出的地址以 .sog 或 /meta.json 结尾，即视为 viewer 可流式加载的模型。
 */
export function isGalleryStreamModel(
  model: Pick<GalleryModelItem, 'model_url' | 'stream_url' | 'format' | 'has_streaming'>
): boolean {
  const fmt = (model.format || '').toLowerCase();
  const url = resolveGalleryStreamUrl(model);
  const lower = url.toLowerCase();
  // 数据库明确标记为流式/已转换的 PCSOGS，或 URL 本身就是 sog/meta.json 流式入口
  if (fmt === 'streaming' || model.has_streaming === true) return true;
  return lower.endsWith('.sog') || lower.endsWith('/meta.json') || lower.endsWith('.json');
}

// ==================== 画廊布局配置类型和 API ====================

/**
 * 响应式断点配置
 */
export interface ResponsiveBreakpoint {
  breakpoint: number;      // 断点像素值
  columns: number;         // 断点下的列数
  rows: number;           // 断点下的行数
}

/**
 * 单个布局配置
 */
export interface LayoutConfig {
  name: string;           // 中文名称
  nameEn: string;         // 英文名称
  columns: number;        // 列数
  rows: number;          // 行数
  gap: number;           // 间距 (px)
  padding: number;       // 内边距 (px)
  pageSize: number;      // 每页数量
  thumbnail: string;     // 预览图标识
  responsive?: ResponsiveBreakpoint[];  // 响应式配置
}

/**
 * 画廊布局配置响应
 */
export interface GalleryLayoutConfig {
  currentLayout: string;              // 当前使用的布局 key
  layouts: Record<string, LayoutConfig>;  // 所有可用布局
}

/**
 * 获取画廊布局配置
 */
export async function fetchGalleryLayouts(): Promise<{
  key: string;
  value: GalleryLayoutConfig;
}> {
  const url = `${API_BASE}/settings/gallery-layouts`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch gallery layouts: ${res.statusText}`);
  }
  return res.json();
}

/**
 * 更新画廊布局配置（管理员）
 */
export async function updateGalleryLayouts(config: {
  currentLayout: string;
  layouts: Record<string, LayoutConfig>;
}): Promise<{
  key: string;
  value: GalleryLayoutConfig;
  updated_at: string;
}> {
  const url = `${API_BASE}/settings/gallery-layouts`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      value: config,
    }),
  });
  if (!res.ok) {
    throw new Error(`Failed to update gallery layouts: ${res.statusText}`);
  }
  return res.json();
}

/**
 * 默认布局配置（作为 fallback）
 */
export const DEFAULT_LAYOUTS: Record<string, LayoutConfig> = {
  'grid-3x2': {
    name: '经典 3×2',
    nameEn: 'Classic 3×2',
    columns: 3,
    rows: 2,
    gap: 12,
    padding: 12,
    pageSize: 6,
    thumbnail: '3x2',
    responsive: [
      { breakpoint: 1200, columns: 2, rows: 3 },
      { breakpoint: 900, columns: 1, rows: 6 },
    ],
  },
  'grid-2x3': {
    name: '紧凑 2×3',
    nameEn: 'Compact 2×3',
    columns: 2,
    rows: 3,
    gap: 16,
    padding: 16,
    pageSize: 6,
    thumbnail: '2x3',
    responsive: [
      { breakpoint: 900, columns: 1, rows: 6 },
    ],
  },
  'grid-4x2': {
    name: '宽屏 4×2',
    nameEn: 'Wide 4×2',
    columns: 4,
    rows: 2,
    gap: 8,
    padding: 8,
    pageSize: 8,
    thumbnail: '4x2',
    responsive: [
      { breakpoint: 1400, columns: 3, rows: 3 },
      { breakpoint: 1200, columns: 2, rows: 4 },
      { breakpoint: 900, columns: 1, rows: 8 },
    ],
  },
  'grid-2x2': {
    name: '大图 2×2',
    nameEn: 'Large 2×2',
    columns: 2,
    rows: 2,
    gap: 20,
    padding: 20,
    pageSize: 4,
    thumbnail: '2x2',
    responsive: [
      { breakpoint: 900, columns: 1, rows: 4 },
    ],
  },
  'grid-6x1': {
    name: '横幅 6×1',
    nameEn: 'Banner 6×1',
    columns: 6,
    rows: 1,
    gap: 6,
    padding: 6,
    pageSize: 6,
    thumbnail: '6x1',
    responsive: [
      { breakpoint: 1400, columns: 4, rows: 2 },
      { breakpoint: 1200, columns: 3, rows: 2 },
      { breakpoint: 900, columns: 2, rows: 3 },
    ],
  },
  'grid-1x6': {
    name: '列表 1×6',
    nameEn: 'List 1×6',
    columns: 1,
    rows: 6,
    gap: 12,
    padding: 12,
    pageSize: 6,
    thumbnail: '1x6',
    responsive: [],
  },
  // ★ 实验界面风格（SOG 实验室同款）：3 列网格，每行 3 张卡片，9 张/页（与 /app/streamed-sog/ 一致）
  'sog-lab-3': {
    name: '实验界面 3×N（SOG 风格）',
    nameEn: 'Lab 3×N (SOG)',
    columns: 3,
    rows: 3,
    gap: 18,
    padding: 18,
    pageSize: 9,
    thumbnail: 'sog-lab-3',
    responsive: [
      { breakpoint: 1200, columns: 2, rows: 5 },
      { breakpoint: 900, columns: 1, rows: 9 },
    ],
  },
  // ★ 实验界面风格：4 列网格，每行 4 张卡片，8 张/页（高密度实验台风格）
  'sog-lab-4': {
    name: '实验界面 4×N（SOG 风格）',
    nameEn: 'Lab 4×N (SOG)',
    columns: 4,
    rows: 2,
    gap: 14,
    padding: 14,
    pageSize: 8,
    thumbnail: 'sog-lab-4',
    responsive: [
      { breakpoint: 1200, columns: 3, rows: 3 },
      { breakpoint: 900, columns: 2, rows: 4 },
    ],
  },
};
