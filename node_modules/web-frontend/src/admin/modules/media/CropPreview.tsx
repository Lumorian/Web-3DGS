/**
 * 裁剪效果预览（CropPreview）
 *
 * 独立画布组件，供 MattingAdvancedDrawer 内联预览。
 *
 * 两种模式：
 *  1. 真实预览（realBbox 有值）：后端已对单帧跑 SAM2 抠图，返回真实 mask bbox（归一化 x,y,w,h）。
 *     此处直接在原图画精确橙框——所见即所得，不再用中心矩形近似误导。
 *  2. 示意预览（realBbox 无值）：诚实提示。
 *     - 有 polygon：画提示区轮廓，并标注「实际裁剪会更贴合玩偶」
 *     - 无 polygon：标注「将自动检测主体并按真实 mask 裁剪」，不画任何裁剪框
 */
import React, { useEffect, useRef } from 'react';

type BBox = [number, number, number, number]; // 归一化 x, y, w, h

type Props = {
  imageUrl?: string | null;
  cropMode: 'none' | 'mask_bbox';
  outputSize: number | null;
  paddingRatio: number;
  polygon?: { x: number; y: number }[];
  /** 后端真实返回的 mask bbox（归一化），有则画精确框 */
  realBbox?: BBox | null;
};

const CropPreview: React.FC<Props> = ({ imageUrl, cropMode, outputSize, paddingRatio, polygon, realBbox }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 320;
    const H = 240;
    canvas.width = W;
    canvas.height = H;

    const draw = (img: HTMLImageElement) => {
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(0, 0, W, H);
      const scale = Math.min(W / img.width, H / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      const dx = (W - dw) / 2;
      const dy = (H - dh) / 2;
      ctx.drawImage(img, dx, dy, dw, dh);

      ctx.lineWidth = 2;
      if (realBbox) {
        // ── 真实预览：精确橙框（后端 mask bbox）──
        const [bx, by, bw, bh] = realBbox;
        const rx = dx + bx * dw;
        const ry = dy + by * dh;
        const rw = bw * dw;
        const rh = bh * dh;
        ctx.strokeStyle = '#fa541c';
        ctx.setLineDash([]);
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.fillStyle = 'rgba(250,84,28,0.10)';
        ctx.fillRect(rx, ry, rw, rh);
        ctx.fillStyle = '#fa541c';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText('✓ 真实内容感知裁剪框', 8, 18);
      } else if (cropMode === 'mask_bbox') {
        // ── 示意预览：有 polygon 画提示区轮廓，不画误导性中心矩形 ──
        if (polygon && polygon.length >= 3) {
          ctx.strokeStyle = '#1677ff';
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          polygon.forEach((p, i) => {
            const px = dx + p.x * dw;
            const py = dy + p.y * dh;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#666';
          ctx.font = '11px sans-serif';
          ctx.fillText('提示区（SAM2 在此区域内分割，真实裁剪更贴合）', 8, H - 8);
        } else {
          ctx.fillStyle = '#999';
          ctx.font = '11px sans-serif';
          const msg = '自动模式：点击下方「预览首帧裁剪」查看真实裁剪框';
          ctx.fillText(msg, 10, H - 10);
        }
      } else {
        // ── 不裁剪 ──
        ctx.strokeStyle = '#52c41a';
        ctx.setLineDash([]);
        ctx.strokeRect(dx, dy, dw, dh);
        ctx.fillStyle = '#52c41a';
        ctx.font = '11px sans-serif';
        ctx.fillText('不裁剪，原图直送', 8, H - 8);
      }

      if (cropMode === 'mask_bbox' && outputSize) {
        ctx.fillStyle = '#fa541c';
        ctx.font = '11px sans-serif';
        ctx.fillText(`输出 → ${outputSize}²`, 8, 18);
      } else if (outputSize) {
        ctx.fillStyle = '#1677ff';
        ctx.font = '11px sans-serif';
        ctx.fillText(`输出 → ${outputSize}²`, 8, 18);
      }
    };

    if (imageUrl) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => draw(img);
      img.src = imageUrl;
    } else {
      ctx.fillStyle = '#999';
      ctx.font = '12px sans-serif';
      ctx.fillText('抽帧后显示预览', 100, 120);
    }
  }, [imageUrl, cropMode, outputSize, paddingRatio, polygon, realBbox]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: '100%', border: '1px solid #eee', borderRadius: 6, background: '#fff' }}
    />
  );
};

export default CropPreview;

