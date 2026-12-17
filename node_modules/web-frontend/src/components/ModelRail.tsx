/**
 * ModelRail — 可复用模型切换面板（统一复用 Gallery 的 gallery-modal-rail 样式与交互）
 *
 * 设计来源：GalleryPage 详情弹框的右侧模型切换轨道（缩略图列表 + 上下箭头）。
 * 抽出来作为共享组件，让 SOG 实验室全屏预览也能直接复用同一套视觉与交互。
 *
 * 使用方传入：
 *   - models: 当前可选的模型列表（含缩略图/名称）
 *   - activeId: 当前选中模型的 id
 *   - onSelect(model): 点击缩略图/箭头时的切换回调
 *   - onPrev/onNext: 上下箭头回调（可选，不传则用 onSelect 找前后项）
 *
 * @version v1.0 — 2026-08-04 抽离自 GalleryPage，作为可复用功能模块
 */
import React, { useEffect, useRef } from 'react';
import { getT } from '../i18n';

export interface ModelRailItem {
  id: string;
  name: string;
  thumbnail_url?: string;
  /** 无缩略图时的兜底字符（emoji/图标） */
  fallback?: string;
  category?: string;
  format?: string;
}

interface ModelRailProps {
  models: ModelRailItem[];
  activeId: string | undefined;
  onSelect: (model: ModelRailItem) => void;
  /** 列表容器 ref（外层可选传入，用于自动滚动到 active 项） */
  railRef?: React.RefObject<HTMLDivElement | null>;
  /** 上下箭头按钮文案（默认 ⌃ / ⌄） */
  prevLabel?: string;
  nextLabel?: string;
}

export default function ModelRail({
  models,
  activeId,
  onSelect,
  railRef: externalRailRef,
  prevLabel = '⌃',
  nextLabel = '⌄',
}: ModelRailProps) {
  const internalRailRef = useRef<HTMLDivElement>(null);
  const railRef = externalRailRef || internalRailRef;

  const activeIndex = models.findIndex((m) => m.id === activeId);
  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex >= 0 && activeIndex < models.length - 1;

  // ★ 自动滚动到当前激活项（视觉对齐）
  useEffect(() => {
    if (!railRef.current || !activeId) return;
    const activeEl = railRef.current.querySelector(
      `.gallery-modal-rail-item.active`
    ) as HTMLElement | null;
    if (activeEl && railRef.current) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeId, railRef]);

  if (!models || models.length <= 1) return null;

  return (
    <div className="gallery-modal-rail" ref={railRef as any}>
      <button
        className="gallery-modal-rail-arrow-up"
        onClick={(e) => {
          e.stopPropagation();
          if (hasPrev) onSelect(models[activeIndex - 1]);
        }}
        disabled={!hasPrev}
        title={getT().gallery.railPrev}
      >
        {prevLabel}
      </button>
      <div className="gallery-modal-rail-list">
        {models.map((m) => (
          <button
            key={m.id}
            className={`gallery-modal-rail-item ${m.id === activeId ? 'active' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(m);
            }}
            title={m.name}
            aria-label={m.name}
          >
            {m.thumbnail_url ? (
              <img src={m.thumbnail_url} alt={m.name} loading="lazy" />
            ) : (
              <div className="gallery-modal-rail-item-fallback">
                <span>{m.fallback || '📦'}</span>
              </div>
            )}
            <div className="gallery-modal-rail-item-name">{m.name}</div>
          </button>
        ))}
      </div>
      <button
        className="gallery-modal-rail-arrow-down"
        onClick={(e) => {
          e.stopPropagation();
          if (hasNext) onSelect(models[activeIndex + 1]);
        }}
        disabled={!hasNext}
        title={getT().gallery.railNext}
      >
        {nextLabel}
      </button>
    </div>
  );
}