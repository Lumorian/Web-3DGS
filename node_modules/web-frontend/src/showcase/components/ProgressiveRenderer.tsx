/**
 * ProgressiveRenderer — 卡片缩略图渲染器
 *
 * ★ 仅负责显示缩略图/占位图标，不加载任何 3D 模型
 * ★ 模型在用户点击卡片进入预览后才加载
 * ★ 避免 Spark Worker 的 onProgress/Unknown file type 错误
 */

import { useEffect, useRef } from 'react';

interface Props {
  thumbnailUrl?: string;
  posterUrl?: string;
  className?: string;
}

export function ProgressiveRenderer({
  thumbnailUrl,
  posterUrl,
  className = '',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const drawPlaceholder = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = container.clientWidth || 200;
      canvas.height = 170;
      ctx.fillStyle = '#0f0f1a';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.font = '40px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🧊', canvas.width / 2, canvas.height / 2);
    };

    const posterSrc = posterUrl || thumbnailUrl;
    if (posterSrc) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = img.naturalWidth || container.clientWidth;
        canvas.height = img.naturalHeight || container.clientHeight;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.onerror = drawPlaceholder;
      img.src = posterSrc;
    } else {
      drawPlaceholder();
    }
  }, [posterUrl, thumbnailUrl]);

  return (
    <div
      ref={containerRef}
      className={`progressive-renderer ${className}`}
      style={{
        position: 'relative',
        width: '100%',
        height: 170,
        overflow: 'hidden',
        background: '#0f0f1a',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }}
      />
    </div>
  );
}
