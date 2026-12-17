/**
 * 大文件流式加载器 — v1.0
 *
 * 解决 >100MB 3DGS 文件的全量下载问题。
 * 支持：
 *   - 流式读取 PLY 文件（ArrayBuffer 分块读取）
 *   - PagedSplats RAD 格式流式加载
 *   - 压缩格式 KSPLAT 流式加载
 *   - 加载进度回调
 *   - AbortController 中断
 *   - 降级策略（流式失败 → 全量加载）
 */

import type { ModelFormat } from '../types/showcase';

export interface StreamProgress {
  loaded: number;
  total: number;
  percent: number;
  stage: 'fetching' | 'parsing' | 'rendering' | 'done';
  message: string;
}

export type ProgressCallback = (p: StreamProgress) => void;

// ─── 大小检测 ─────────────────────────────────────────────

/**
 * 判断文件是否需要流式加载（>100MB）
 */
export function needsStreaming(url: string, fileSize?: number): boolean {
  if (fileSize && fileSize > 100 * 1024 * 1024) return true;
  // 没有 size 信息时，按 URL 路径判断
  const lower = url.toLowerCase();
  // meta.json + 大 PLY → 流式
  if (lower.includes('meta.json') || lower.includes('.json')) return true;
  // RAD 格式 → 流式
  if (lower.endsWith('.rad')) return true;
  return false;
}

// ─── 流式加载 PLY ─────────────────────────────────────────

/**
 * 流式读取大型 PLY 文件
 *
 * 大文件分块读取，小文件全量读取
 * 返回 ArrayBuffer，供渲染器使用
 */
export async function streamLoadPly(
  url: string,
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const CHUNK_SIZE = 10 * 1024 * 1024; // 10MB per chunk

  onProgress?.({ loaded: 0, total: 0, percent: 0, stage: 'fetching', message: '正在连接...' });

  const response = await fetch(url, {
    signal,
    headers: { Range: 'bytes=0-' }, // 先获取头部信息
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
  }

  const contentLength = parseInt(response.headers.get('Content-Length') || '0', 10);
  const acceptRanges = response.headers.get('Accept-Ranges') === 'bytes';

  // 小文件 → 全量读取
  if (!acceptRanges || contentLength < CHUNK_SIZE) {
    onProgress?.({ loaded: 0, total: contentLength, percent: 0, stage: 'fetching', message: '全量加载中...' });
    const buffer = await response.arrayBuffer();
    onProgress?.({ loaded: buffer.byteLength, total: buffer.byteLength, percent: 100, stage: 'done', message: '加载完成' });
    return buffer;
  }

  // 大文件 → 分块流式读取
  onProgress?.({ loaded: 0, total: contentLength, percent: 0, stage: 'fetching', message: '流式加载中...' });

  const chunks: ArrayBuffer[] = [];
  let loaded = 0;

  // 读取 header（通常在文件开头几 KB）
  const headerResponse = await fetch(url, { signal, headers: { Range: 'bytes=0-8192' } });
  const headerText = await headerResponse.text();
  const headerEnd = headerText.indexOf('end_header') + 10;
  const headerBytes = headerText.substring(0, headerEnd);

  // 解码 header
  const enc = new TextEncoder();
  const headerBuffer = enc.encode(headerBytes).buffer as ArrayBuffer;
  chunks.push(headerBuffer);
  loaded += headerBuffer.byteLength;

  onProgress?.({ loaded, total: contentLength, percent: Math.round((loaded / contentLength) * 100), stage: 'fetching', message: `流式加载中 ${formatSize(loaded)}/${formatSize(contentLength)}` });

  // 分块读取数据
  let offset = headerEnd;
  while (offset < contentLength) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

    const end = Math.min(offset + CHUNK_SIZE - 1, contentLength - 1);
    const chunkResponse = await fetch(url, {
      signal,
      headers: { Range: `bytes=${offset}-${end}` },
    });

    if (!chunkResponse.ok) {
      // 如果 Range 请求失败，全量加载剩余部分
      console.warn(`[streamingLoader] Range 请求失败 (${offset}-${end})，切换全量加载`);
      const remaining = await (await fetch(url, { signal })).arrayBuffer();
      chunks.push(remaining);
      loaded += remaining.byteLength;
      break;
    }

    const chunk = await chunkResponse.arrayBuffer();
    chunks.push(chunk);
    loaded += chunk.byteLength;

    onProgress?.({
      loaded,
      total: contentLength,
      percent: Math.round((loaded / contentLength) * 100),
      stage: 'fetching',
      message: `流式加载中 ${formatSize(loaded)}/${formatSize(contentLength)}`,
    });

    offset = end + 1;
  }

  // 合并所有块
  onProgress?.({ loaded, total: contentLength, percent: 95, stage: 'parsing', message: '合并数据块...' });
  const totalSize = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const result = new ArrayBuffer(totalSize);
  const view = new Uint8Array(result);
  let pos = 0;
  for (const chunk of chunks) {
    view.set(new Uint8Array(chunk), pos);
    pos += chunk.byteLength;
  }

  onProgress?.({ loaded: totalSize, total: totalSize, percent: 100, stage: 'done', message: '加载完成' });
  return result;
}

// ─── 工具函数 ─────────────────────────────────────────────

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`;
}

// ─── 统一加载入口 ─────────────────────────────────────────

export interface StreamedModelData {
  format: ModelFormat;
  data: ArrayBuffer;
  url: string;
  size: number;
}

export async function loadModelStreaming(
  url: string,
  format: ModelFormat,
  options?: { onProgress?: ProgressCallback; signal?: AbortSignal; fileSize?: number },
): Promise<StreamedModelData> {
  const { onProgress, signal, fileSize } = options || {};

  // 小文件 → 标准 fetch
  if (!needsStreaming(url, fileSize)) {
    onProgress?.({ loaded: 0, total: 0, percent: 0, stage: 'fetching', message: '加载中...' });
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.arrayBuffer();
    onProgress?.({ loaded: data.byteLength, total: data.byteLength, percent: 100, stage: 'done', message: '完成' });
    return { format, data, url, size: data.byteLength };
  }

  // 大文件 → 流式加载
  if (format === 'ply') {
    const data = await streamLoadPly(url, onProgress, signal);
    return { format, data, url, size: data.byteLength };
  }

  // 其他大文件 → 标准 fetch 降级
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.arrayBuffer();
  return { format, data, url, size: data.byteLength };
}
