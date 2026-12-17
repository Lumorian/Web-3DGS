/**
 * PLY 文件 Web Worker 解码器
 *
 * 功能：
 * 1. HTTP Range 分块下载大型 PLY 文件
 * 2. 实时报告下载进度
 * 3. 完成后组装为 Blob URL 返回主线程
 *
 * 消息协议：
 *   main → worker: { type: 'load', url: string }
 *   worker → main: { type: 'progress', loaded: number, total: number, percent: number }
 *   worker → main: { type: 'complete', blobUrl: string }
 *   worker → main: { type: 'error', message: string }
 */
self.addEventListener('message', async (e) => {
  const { type, url } = e.data;
  if (type !== 'load' || !url) return;

  try {
    // 1. HEAD 请求获取文件大小
    const headResp = await fetch(url, { method: 'HEAD' });
    const totalSize = parseInt(headResp.headers.get('content-length') || '0', 10);
    const supportsRange = headResp.headers.get('accept-ranges') === 'bytes';

    if (!totalSize) {
      // 不支持 Range → 直接下载整个文件
      const resp = await fetch(url);
      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);
      self.postMessage({ type: 'complete', blobUrl, size: blob.size });
      return;
    }

    // 2. 支持 Range → 分块下载
    const CHUNK_SIZE = 1024 * 1024; // 1MB per chunk
    const chunks = [];
    let loaded = 0;

    // 先下载文件头（前 10KB，包含 PLY header）
    const headerResp = await fetch(url, {
      headers: { Range: `bytes=0-${Math.min(CHUNK_SIZE - 1, totalSize - 1)}` }
    });
    const headerData = await headerResp.arrayBuffer();
    chunks.push(headerData);
    loaded = headerData.byteLength;

    // 解析 header 获取顶点数（用于进度估算）
    const headerText = new TextDecoder('ascii').decode(
      headerData.slice(0, Math.min(headerData.byteLength, 10240))
    );
    const vertexMatch = headerText.match(/element vertex (\d+)/);
    const vertexCount = vertexMatch ? parseInt(vertexMatch[1], 10) : 0;
    const headerEnd = headerText.indexOf('end_header');
    const headerSize = headerEnd > 0 ? headerEnd + 11 : headerData.byteLength;

    self.postMessage({
      type: 'progress',
      loaded: headerData.byteLength,
      total: totalSize,
      percent: Math.round(headerData.byteLength / totalSize * 100),
      vertexCount,
    });

    // 逐块下载剩余数据
    let offset = Math.max(headerSize, CHUNK_SIZE);
    const maxConcurrent = 4; // 4 个并发下载
    while (offset < totalSize) {
      const batchPromises = [];
      for (let i = 0; i < maxConcurrent && offset < totalSize; i++) {
        const end = Math.min(offset + CHUNK_SIZE - 1, totalSize - 1);
        batchPromises.push(
          fetch(url, { headers: { Range: `bytes=${offset}-${end}` } })
            .then(r => r.arrayBuffer())
            .then(buf => {
              chunks.push(buf);
              loaded += buf.byteLength;
            })
        );
        offset += CHUNK_SIZE;
      }
      await Promise.all(batchPromises);

      // 报告进度
      self.postMessage({
        type: 'progress',
        loaded,
        total: totalSize,
        percent: Math.round(loaded / totalSize * 100),
        vertexCount,
      });
    }

    // 3. 组装 Blob
    const blob = new Blob(chunks, { type: 'application/octet-stream' });
    const blobUrl = URL.createObjectURL(blob);
    chunks.length = 0; // 释放内存

    self.postMessage({
      type: 'complete',
      blobUrl,
      size: blob.size,
      vertexCount,
    });

  } catch (err) {
    self.postMessage({ type: 'error', message: err.message || 'Worker error' });
  }
});
