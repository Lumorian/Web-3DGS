/**
 * ModelSwitcherSidebar — 模型切换侧边栏（复用 supersplat viewer26 的模型列表 UI）
 *
 * 功能：
 *   - 固定面板（左侧或右侧），显示模型缩略图 + 名称列表
 *   - 点击模型项 → 触发 onModelChange 回调（由父组件决定如何渲染新模型）
 *   - 顶部关闭按钮（隐藏侧边栏）
 *   - 底部显示 3DGS FPS 状态栏
 *   - 支持后台 nav_menu.config 动态控制：
 *     config.show_model_switcher = true/false  （是否显示侧边栏）
 *     config.model_ids = ['id1','id2',...]     （指定显示哪些模型，缺省用全部）
 *     config.model_switcher_side = 'left'|'right'  （面板位置，默认右侧）
 *
 * 设计参考：supersplat viewer26 静态页右侧模型列表面板（截图一致）
 *
 * @version v1.1 — 2026-08-04 新增 side 属性支持左右位置切换
 */

import { useState, useEffect } from 'react';
import { useTranslation } from '../i18n';
import { fetchPublicModels } from '../pages/Gallery/gallery.api';
import type { GalleryModelItem } from '../pages/Gallery/gallery.api';

// ==================== 类型定义 ====================

export interface ModelSwitcherProps {
  /** 当前选中的模型 ID */
  activeModelId?: string;
  /** 点击模型项时的回调（父组件负责实际切换 iframe/src） */
  onModelChange: (model: GalleryModelItem) => void;
  /** 关闭侧边栏回调 */
  onClose: () => void;
  /** 是否可见 */
  visible?: boolean;
  /** 后台配置的模型 ID 列表（可选，缺省使用全部公开模型） */
  modelIds?: string[];
  /** 面板宽度，默认 220px。collpased=true 时自动忽略 */
  width?: number;
  /** 面板位置：'right'(右侧默认) | 'left'(左侧)。后台 config.model_switcher_side 控制 */
  side?: 'left' | 'right';
  /** ★ 定位方式：'absolute'(默认，dock 在父容器边缘) | 'fixed'(贴浏览器视口右缘，真·右侧抽屉)。
   *   编辑器里用 'fixed'，让模型列表成为右侧抽屉，不再叠在画布中。 */
  position?: 'absolute' | 'fixed';
  /** 面板 X 坐标偏移 (px)，后台 config.model_switcher_x 控制。正数向右，负数向左 */
  offsetX?: number;
  /** 面板 Y 坐标偏移 (px)，后台 config.model_switcher_y 控制。正数向下，负数向上 */
  offsetY?: number;
  // ★ 2026-08-06 扩展：宽高 + 折叠态
  /** 面板高度（px），>0 时生效。0 或 undefined = 自适应（占满父容器高度） */
  height?: number;
  /** 默认折叠状态。true = 默认收起只显示一条触发条；点击展开 */
  defaultCollapsed?: boolean;
  /** 自动 hover 展开（空闲 1.5s 后自动折叠回去）。defaultCollapsed=true 时生效 */
  autoCollapseOnIdle?: boolean;
}

// ==================== 组件实现 ====================

export function ModelSwitcherSidebar({
  activeModelId,
  onModelChange,
  onClose,
  visible = true,
  modelIds,
  width = 220,
  side = 'right',
  position = 'absolute',
  offsetX = 0,
  offsetY = 0,
  height = 0,
  defaultCollapsed = false,
  autoCollapseOnIdle = false,
}: ModelSwitcherProps) {
  const { t } = useTranslation();
  const [models, setModels] = useState<GalleryModelItem[]>([]);
  const [loading, setLoading] = useState(true);
  // ★ 2026-08-06 折叠状态：用户点击或自动 idle 触发
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [hover, setHover] = useState(false);

  // ★ 自动 idle 折叠：用户停止交互 1.5s 后自动收起（hover 时暂不折叠）
  useEffect(() => {
    if (!autoCollapseOnIdle || !collapsed) return;
    const timer = setTimeout(() => {
      if (!hover) setCollapsed(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [autoCollapseOnIdle, collapsed, hover]);

  // 加载模型列表
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    fetchPublicModels({ page_size: 100 })
      .then(res => {
        if (cancelled) return;
        let data = res.data || [];
        // 如果后台指定了 model_ids，只保留这些模型
        if (modelIds && modelIds.length > 0) {
          data = data.filter(m => modelIds.includes(m.id));
        }
        // 只保留有流式渲染能力的模型（有 stream_url 或 meta.json）
        data = data.filter(m => m.stream_url || m.has_streaming || m.format === 'streaming' || m.format === 'sog');
        setModels(data);
      })
      .catch(() => { if (!cancelled) setModels([]); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [visible, modelIds]);

  // ESC 关闭
  useEffect(() => {
    if (!visible) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [visible, onClose]);

  if (!visible) return null;

  // ★ 2026-08-06 折叠态：只显示一条触发条（三角形箭头 + 文字），点击展开
  if (collapsed) {
    const collapseWidth = 36;
    return (
      <div
        onMouseEnter={() => { setHover(true); if (autoCollapseOnIdle) setCollapsed(false); }}
        onMouseLeave={() => setHover(false)}
        onClick={() => setCollapsed(false)}
        title={t.annotationEditor.expandModelList ?? '展开模型列表'}
        style={{
          position,
          top: 0,
          ...(side === 'right' ? { right: `${-offsetX}px` } : { left: `${offsetX}px` }),
          bottom: 0,
          marginTop: offsetY,
          width: collapseWidth,
          zIndex: 800,
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          background: hover ? 'rgba(8,14,26,0.98)' : 'rgba(8,14,26,0.85)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          borderLeft: side === 'right' ? '1px solid rgba(120,160,255,0.18)' : undefined,
          borderRight: side === 'left' ? '1px solid rgba(120,160,255,0.18)' : undefined,
          boxShadow: side === 'right' ? '-4px 0 24px rgba(0,0,0,0.45)' : '4px 0 24px rgba(0,0,0,0.45)',
          cursor: 'pointer',
          transition: 'all 180ms ease',
          gap: 12,
        }}>
        <style>{`
          @keyframes collapseArrowRight { 0%,100%{transform:translateX(0)} 50%{transform:translateX(-3px)} }
          @keyframes collapseArrowLeft  { 0%,100%{transform:translateX(0)} 50%{transform:translateX(3px)} }
        `}</style>
        <div style={{
          writingMode: 'vertical-rl', textOrientation: 'mixed',
          fontSize: 12, color: '#9fb2d6', letterSpacing: 1.5, userSelect: 'none',
        }}>{t.annotationEditor.modelList ?? '模型列表'}</div>
        <div style={{
          fontSize: 18, color: '#9fb2d6', lineHeight: 1,
          animation: side === 'right' ? 'collapseArrowRight 1.5s ease-in-out infinite' : 'collapseArrowLeft 1.5s ease-in-out infinite',
        }}>{side === 'right' ? '◀' : '▶'}</div>
      </div>
    );
  }

  return (
    <div
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
      position,
      top: 0,
      // ★ X 偏移：right 面板用 `right: -${offsetX}px`（正数 = 面板向右移），left 面板用 `left: ${offsetX}px`
      //   语义统一为「正数向右偏移，负数向左偏移」
      ...(side === 'right'
        ? { right: `${-offsetX}px` }
        : { left: `${offsetX}px` }),
      bottom: 0,
      // Y 偏移：top 起点 + offsetY（正数向下）
      marginTop: offsetY,
      width,
      // ★ 高度：height > 0 时固定（垂直不占满），否则 top:0 + bottom:0 撑满父容器
      height: height > 0 ? height : undefined,
      zIndex: 800,
      display: 'flex',
      flexDirection: 'column',
      background: 'rgba(8,14,26,0.95)',
      backdropFilter: 'blur(12px)',
      WebkitBackdropFilter: 'blur(12px)',
      borderLeft: side === 'right' ? '1px solid rgba(120,160,255,0.18)' : undefined,
      borderRight: side === 'left' ? '1px solid rgba(120,160,255,0.18)' : undefined,
      boxShadow: side === 'right' ? '-4px 0 24px rgba(0,0,0,0.45)' : '4px 0 24px rgba(0,0,0,0.45)',
      animation: side === 'right' ? 'slideInRight 200ms ease-out' : 'slideInLeft 200ms ease-out',
    }}>
      {/* 样式注入 */}
      <style>{`
        @keyframes slideInRight {
          from { transform: translateX(100%); opacity: 0; }
          to   { transform: translateX(0);    opacity: 1; }
        }
        @keyframes slideInLeft {
          from { transform: translateX(-100%); opacity: 0; }
          to   { transform: translateX(0);     opacity: 1; }
        }
      `}</style>

      {/* ── 顶部：折叠按钮 + 关闭按钮 ── */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '8px 10px',
        borderBottom: '1px solid rgba(120,160,255,0.12)',
      }}>
        {/* 折叠按钮（点击收起面板） */}
        <button
          onClick={() => setCollapsed(true)}
          title="收起面板（hover 面板或点击箭头展开）"
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 28, height: 28, borderRadius: '50%',
            background: 'rgba(255,255,255,0.08)', color: '#9fb2d6',
            border: '1px solid rgba(120,160,255,0.2)', cursor: 'pointer',
            fontSize: 14, lineHeight: 1,
            transition: 'all 120ms ease',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(59,130,246,0.25)'; e.currentTarget.style.color = '#fff'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = '#9fb2d6'; }}
        >
          {side === 'right' ? '▶' : '◀'}
        </button>
        <button
          onClick={onClose}
          title={t.annotationEditor.closeModelList}
          style={{
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: 28, height: 28, borderRadius: '50%',
            background: 'rgba(255,255,255,0.08)', color: '#9fb2d6',
            border: '1px solid rgba(120,160,255,0.2)', cursor: 'pointer',
            fontSize: 16, lineHeight: 1,
            transition: 'all 120ms ease',
          }}
          onMouseEnter={e => { e.currentTarget.style.background = 'rgba(239,68,68,0.25)'; e.currentTarget.style.color = '#fca5a5'; }}
          onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = '#9fb2d6'; }}
        >
          ✕
        </button>
      </div>

      {/* ── 模型列表（两列卡片网格，map 效果）── */}
      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', padding: '8px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignContent: 'start' }}>
        {loading ? (
          <div style={{ gridColumn: '1 / -1', padding: 20, textAlign: 'center', color: '#7f92b8', fontSize: 12 }}>{t.annotationEditor.sidebarLoading}</div>
        ) : models.length === 0 ? (
          <div style={{ gridColumn: '1 / -1', padding: 20, textAlign: 'center', color: '#7f92b8', fontSize: 12 }}>{t.annotationEditor.sidebarNoModels}</div>
        ) : (
          models.map(model => (
            <button
              key={model.id}
              onClick={() => onModelChange(model)}
              title={model.name}
              style={{
                display: 'flex', flexDirection: 'column', gap: 6,
                borderRadius: 12, padding: 8, cursor: 'pointer', textAlign: 'left',
                minWidth: 0,
                background: activeModelId === model.id
                  ? 'linear-gradient(135deg, rgba(59,130,246,0.28), rgba(168,85,247,0.22))'
                  : 'rgba(255,255,255,0.045)',
                border: activeModelId === model.id
                  ? '1.5px solid rgba(99,102,241,0.65)'
                  : '1px solid rgba(120,160,255,0.14)',
                color: '#E0DCDD', fontSize: 12, fontWeight: activeModelId === model.id ? 600 : 400,
                transition: 'all 140ms ease', outline: 'none',
              }}
              onMouseEnter={e => {
                if (activeModelId !== model.id) {
                  e.currentTarget.style.background = 'rgba(255,255,255,0.08)';
                  e.currentTarget.style.borderColor = 'rgba(120,160,255,0.28)';
                }
              }}
              onMouseLeave={e => {
                if (activeModelId !== model.id) {
                  e.currentTarget.style.background = 'rgba(255,255,255,0.045)';
                  e.currentTarget.style.borderColor = 'rgba(120,160,255,0.14)';
                }
              }}
            >
              {/* 缩略图卡片（有 URL 才加载，避免请求不存在的占位图产生 404） */}
              {model.thumbnail_url ? (
                <img
                  src={model.thumbnail_url}
                  alt=""
                  style={{
                    width: '100%', aspectRatio: '16/10', borderRadius: 8,
                    objectFit: 'cover', display: 'block',
                    border: '1px solid rgba(120,160,255,0.15)',
                    background: 'rgba(120,160,255,0.08)',
                  }}
                  onError={e => {
                    const el = e.target as HTMLImageElement;
                    el.style.display = 'none';
                    el.insertAdjacentHTML('afterend', '<div style="width:100%;aspect-ratio:16/10;border-radius:8px;background:rgba(120,160,255,0.12);display:flex;align-items:center;justify-content:center;font-size:22px">📦</div>');
                  }}
                />
              ) : (
                <div style={{ width: '100%', aspectRatio: '16/10', borderRadius: 8, background: 'rgba(120,160,255,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22 }}>📦</div>
              )}
              {/* 名称 */}
              <span style={{
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                fontSize: 12, lineHeight: 1.2,
              }}>
                {model.name}
              </span>
            </button>
          ))
        )}
      </div>

      {/* ── 底部状态栏（与 supersplat 一致）── */}
      <div style={{
        padding: '6px 10px',
        borderTop: '1px solid rgba(120,160,255,0.12)',
        fontSize: 11, color: '#7f92b8', textAlign: 'right',
        whiteSpace: 'nowrap',
      }}>
        3DGS&nbsp;&nbsp;FPS:&nbsp;<span id="sidebar-fps">--</span>
      </div>
    </div>
  );
}

export default ModelSwitcherSidebar;
