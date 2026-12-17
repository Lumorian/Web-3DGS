/** 视频抽帧模块 - 纯工具函数
 * 不依赖 React 状态，便于单测与复用。
 */

/** 等待指定毫秒 */
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** 时间字符串（m:ss 或纯秒）解析为秒数；非法返回 -1 */
export function parseTimeToSec(str: string): number {
  if (!str) return -1;
  const parts = str.trim().split(':');
  if (parts.length === 2) {
    const min = parseFloat(parts[0]) || 0;
    const sec = parseFloat(parts[1]) || 0;
    return min * 60 + sec;
  }
  const parsed = parseFloat(str);
  return isNaN(parsed) ? -1 : parsed;
}

/** 秒数格式化为 m:ss 文本 */
export function formatDuration(totalSeconds: number): string {
  if (!isFinite(totalSeconds) || totalSeconds < 0) totalSeconds = 0;
  const m = Math.floor(totalSeconds / 60);
  const s = Math.round(totalSeconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/** 生成会话唯一 ID（基于时间戳 + 随机串） */
export function generateSessionId(): string {
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/** 将后端返回的相对/绝对 URL 归一化为完整访问地址
 * - 已以 /api/ 或 http(s):// 开头的直接使用
 * - 否则拼 base（base 一般已含 /api/v1）
 */
export function normalizeUrl(raw: string, base: string): string {
  if (!raw) return '';
  return raw.startsWith('/api/') || raw.startsWith('http') ? raw : `${base}${raw}`;
}

/** 从 task / list API 的单条帧数据映射为前端帧结构 */
export function mapFrameItem(f: any, base: string) {
  const url = normalizeUrl(f.url || '', base);
  const rawMatted = f.matted_url || '';
  const matted_url = rawMatted ? normalizeUrl(rawMatted, base) : undefined;
  return {
    name: f.name,
    url,
    sharpest: !!f.sharpest,
    angle_deg: f.angle_deg,
    sharpness: f.sharpness,
    dropped: !!f.dropped,
    matted_url,
  };
}

/** 拼接最终 zip 下载地址（修复可能的 /api/v1 重复前缀） */
export function buildZipUrl(rawZip: string, base: string): string | null {
  if (!rawZip) return null;
  return rawZip.startsWith('/api/')
    ? `${base.split('/api/v1')[0] || ''}${rawZip}`
    : `${base}${rawZip}`;
}
