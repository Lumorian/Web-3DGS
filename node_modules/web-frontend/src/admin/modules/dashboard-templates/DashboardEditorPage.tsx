/**
 * 看板模板可视化编辑器（MVP 闭环）
 * Dashboard Template Editor — 轻量绝对定位编辑器
 *
 * 能力（对应需求：插件化 / 组件化 / 拖拽随意布局 / 内容填充 / 前端预览 / 快捷编辑入口）：
 *  - 以模板 manifest/theme/layout 三件套为资产，渲染为绝对定位可编辑区块
 *  - 拖拽移动、右下角缩放、双击标题改文字、右侧属性面板填充内容/配色
 *  - 一键「预览」还原最终大屏效果（隐藏编辑框）
 *  - 编辑结果存 localStorage，可导出 JSON
 *
 * 注：本编辑器专为大屏绝对定位设计，未复用 Spark 流式搭建器（其拖拽为排序式，不匹配"随意布局"）。
 */
import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  type DashboardAsset,
  type DashboardBlock,
  loadDashboardAsset,
  loadDashboardEdits,
  saveDashboardEdits,
} from './templateAssets';
import ChartBlock from './components/ChartBlock';

type Mode = 'edit' | 'preview';

// 从路径解析模板 id：/admin/dashboard-templates/edit/<id>
function useTemplateId(): string {
  const seg = window.location.pathname.split('/').filter(Boolean);
  return seg[seg.length - 1] || '';
}

/**
 * 区块渲染（编辑/预览共用，edit 模式下可加选中框）
 */
const BlockView: React.FC<{
  block: DashboardBlock;
  theme: DashboardAsset['theme'];
  selected: boolean;
  mode: Mode;
  onSelect: (id: string) => void;
  onStartDrag: (e: React.MouseEvent, id: string) => void;
  onStartResize: (e: React.MouseEvent, id: string) => void;
  onTitleChange: (id: string, title: string) => void;
}> = ({ block, theme, selected, mode, onSelect, onStartDrag, onStartResize, onTitleChange }) => {
  const isEdit = mode === 'edit';
  const common: React.CSSProperties = {
    position: 'absolute',
    left: block.x,
    top: block.y,
    width: block.w,
    height: block.h,
    boxSizing: 'border-box',
    background: block.bg ?? theme.panelBg,
    border: block.border ?? theme.panelBorder,
    borderRadius: 6,
    color: theme.textColor,
    fontFamily: theme.fontFamily,
    overflow: 'hidden',
    cursor: isEdit ? 'move' : 'default',
    outline: selected && isEdit ? `2px solid ${theme.accent}` : 'none',
  };

  const titleBar: React.CSSProperties = {
    fontSize: 16,
    fontWeight: 600,
    color: theme.titleColor,
    padding: '8px 12px',
    borderBottom: `1px solid rgba(64,158,255,0.18)`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  };

  const renderInner = () => {
    switch (block.type) {
      case 'header':
        return (
          <div
            style={{
              width: '100%',
              height: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 30,
              fontWeight: 700,
              letterSpacing: 4,
              color: theme.titleColor,
              background: 'linear-gradient(180deg, rgba(64,158,255,0.18), transparent)',
            }}
          >
            {editableTitle(block.title ?? '', isEdit, (v) => onTitleChange(block.id, v))}
          </div>
        );
      case 'number':
        return (
          <div style={{ padding: 12 }}>
            <div style={{ fontSize: 14, color: theme.subTextColor }}>{block.title}</div>
            <div style={{ marginTop: 10, fontSize: 34, fontWeight: 700, color: theme.numberColor }}>
              {block.value ?? '0'}
              <span style={{ fontSize: 16, marginLeft: 6, color: theme.subTextColor }}>{block.unit}</span>
            </div>
          </div>
        );
      case 'list':
        return (
          <div style={{ padding: 10 }}>
            <div style={titleBar}>{block.title}</div>
            <ul style={{ margin: '8px 0 0 18px', padding: 0, fontSize: 14, lineHeight: 2, color: theme.textColor }}>
              {(block.lines ?? []).map((ln, i) => (
                <li key={i}>{ln}</li>
              ))}
            </ul>
          </div>
        );
      case 'map':
      case 'chart':
      default:
        return (
          <div style={{ padding: 10, height: '100%' }}>
            <div style={titleBar}>{block.title}</div>
            <div style={{ marginTop: 8, height: 'calc(100% - 40px)' }}>
              <ChartBlock block={block} theme={theme} mode={mode} />
            </div>
          </div>
        );
    }
  };

  return (
    <div
      style={common}
      onMouseDown={(e) => {
        if (!isEdit) return;
        onSelect(block.id);
        onStartDrag(e, block.id);
      }}
    >
      {renderInner()}
      {isEdit && selected && (
        <div
          onMouseDown={(e) => onStartResize(e, block.id)}
          title="拖拽缩放"
          style={{
            position: 'absolute',
            right: 2,
            bottom: 2,
            width: 14,
            height: 14,
            cursor: 'nwse-resize',
            background: theme.accent,
            borderRadius: 2,
          }}
        />
      )}
    </div>
  );
};

function editableTitle(value: string, isEdit: boolean, onChange: (v: string) => void) {
  if (!isEdit) return <>{value}</>;
  return (
    <input
      defaultValue={value}
      onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      style={{
        background: 'transparent',
        border: 'none',
        borderBottom: '1px dashed rgba(143,211,255,0.5)',
        color: 'inherit',
        fontSize: 'inherit',
        fontWeight: 'inherit',
        textAlign: 'center',
        width: '80%',
        outline: 'none',
      }}
    />
  );
}

const DashboardEditorPage: React.FC = () => {
  const navigate = useNavigate();
  const templateId = useTemplateId();
  const [asset, setAsset] = useState<DashboardAsset | null>(null);
  const [blocks, setBlocks] = useState<DashboardBlock[]>([]);
  const [mode, setMode] = useState<Mode>('edit');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scale, setScale] = useState(0.5);
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{ id: string; startX: number; startY: number; ox: number; oy: number } | null>(null);
  const resizeState = useRef<{ id: string; startX: number; startY: number; ow: number; oh: number } | null>(null);

  // 加载资产（优先 localStorage 覆盖）
  useEffect(() => {
    let alive = true;
    loadDashboardAsset(templateId)
      .then((a) => {
        if (!alive) return;
        const saved = loadDashboardEdits(templateId);
        setAsset(a);
        setBlocks(saved && saved.length ? saved : a.blocks.map((b) => ({ ...b })));
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      alive = false;
    };
  }, [templateId]);

  // 响应式缩放：容器宽度 / 画布宽度（上限 1）
  useLayoutEffect(() => {
    const calc = () => {
      const el = canvasRef.current?.parentElement;
      if (!el || !asset) return;
      const w = el.clientWidth - 32;
      setScale(Math.min(1, w / asset.manifest.canvas.width));
    };
    calc();
    window.addEventListener('resize', calc);
    return () => window.removeEventListener('resize', calc);
  }, [asset]);

  // 全局拖拽 / 缩放监听
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (dragState.current) {
        const d = dragState.current;
        const nx = Math.max(0, d.ox + (e.clientX - d.startX) / scale);
        const ny = Math.max(0, d.oy + (e.clientY - d.startY) / scale);
        setBlocks((bs) => bs.map((b) => (b.id === d.id ? { ...b, x: nx, y: ny } : b)));
      } else if (resizeState.current) {
        const r = resizeState.current;
        const nw = Math.max(40, r.ow + (e.clientX - r.startX) / scale);
        const nh = Math.max(40, r.oh + (e.clientY - r.startY) / scale);
        setBlocks((bs) => bs.map((b) => (b.id === r.id ? { ...b, w: nw, h: nh } : b)));
      }
    };
    const onUp = () => {
      dragState.current = null;
      resizeState.current = null;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [scale]);

  const startDrag = useCallback(
    (e: React.MouseEvent, id: string) => {
      const b = blocks.find((x) => x.id === id);
      if (!b) return;
      dragState.current = { id, startX: e.clientX, startY: e.clientY, ox: b.x, oy: b.y };
    },
    [blocks],
  );

  const startResize = useCallback(
    (e: React.MouseEvent, id: string) => {
      e.stopPropagation();
      const b = blocks.find((x) => x.id === id);
      if (!b) return;
      resizeState.current = { id, startX: e.clientX, startY: e.clientY, ow: b.w, oh: b.h };
    },
    [blocks],
  );

  const updateBlock = useCallback((id: string, patch: Partial<DashboardBlock>) => {
    setBlocks((bs) => bs.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }, []);

  const deleteBlock = useCallback((id: string) => {
    setBlocks((bs) => bs.filter((b) => b.id !== id));
    setSelectedId(null);
  }, []);

  const reorder = useCallback((id: string, dir: 1 | -1) => {
    setBlocks((bs) => {
      const i = bs.findIndex((b) => b.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= bs.length) return bs;
      const copy = [...bs];
      [copy[i], copy[j]] = [copy[j], copy[i]];
      return copy;
    });
  }, []);

  const handleSave = () => saveDashboardEdits(templateId, blocks);
  const handleReset = () => {
    if (!asset) return;
    setBlocks(asset.blocks.map((b) => ({ ...b })));
    saveDashboardEdits(templateId, asset.blocks.map((b) => ({ ...b })));
  };
  const handleExport = () => {
    const blob = new Blob([JSON.stringify({ blocks }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${templateId}-layout.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (error) {
    return <div style={{ padding: 32, color: '#ff7875' }}>加载失败：{error}</div>;
  }
  if (!asset) {
    return <div style={{ padding: 32, color: 'rgba(255,255,255,0.5)' }}>加载模板资产中…</div>;
  }

  const selected = blocks.find((b) => b.id === selectedId) || null;
  const canvasW = asset.manifest.canvas.width;
  const canvasH = asset.manifest.canvas.height;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#0a1a30', color: '#d6ecff', fontFamily: asset.theme.fontFamily }}>
      {/* 顶部工具栏 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderBottom: '1px solid rgba(64,158,255,0.25)', background: '#0c2240' }}>
        <button onClick={() => navigate('/admin/dashboard-templates')} style={btnStyle}>← 返回</button>
        <strong style={{ fontSize: 16 }}>{asset.manifest.name}</strong>
        <span style={{ color: 'rgba(214,236,255,0.5)', fontSize: 12 }}>编辑模式（拖拽移动 · 右下角缩放 · 双击标题改文字）</span>
        <div style={{ flex: 1 }} />
        <button onClick={() => setMode(mode === 'edit' ? 'preview' : 'edit')} style={{ ...btnStyle, background: mode === 'edit' ? '#1d4ed8' : '#0e7490' }}>
          {mode === 'edit' ? '👁 预览' : '✎ 编辑'}
        </button>
        {mode === 'edit' && (
          <>
            <button onClick={handleSave} style={btnStyle}>💾 保存</button>
            <button onClick={handleReset} style={btnStyle}>↺ 重置</button>
            <button onClick={handleExport} style={btnStyle}>⬇ 导出</button>
          </>
        )}
      </div>

      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        {/* 画布区 */}
        <div style={{ flex: 1, overflow: 'auto', padding: 16, background: asset.theme.canvasBg }}>
          <div
            ref={canvasRef}
            style={{
              width: canvasW * scale,
              height: canvasH * scale,
              position: 'relative',
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
              background: asset.theme.canvasBg,
              border: '1px solid rgba(64,158,255,0.3)',
            }}
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setSelectedId(null);
            }}
          >
            {blocks.map((b) => (
              <BlockView
                key={b.id}
                block={b}
                theme={asset.theme}
                selected={b.id === selectedId}
                mode={mode}
                onSelect={setSelectedId}
                onStartDrag={startDrag}
                onStartResize={startResize}
                onTitleChange={(id, t) => updateBlock(id, { title: t })}
              />
            ))}
          </div>
        </div>

        {/* 右侧属性面板（仅编辑模式） */}
        {mode === 'edit' && (
          <div style={{ width: 280, borderLeft: '1px solid rgba(64,158,255,0.25)', background: '#0c2240', padding: 16, overflow: 'auto' }}>
            {!selected && <div style={{ color: 'rgba(214,236,255,0.5)', fontSize: 13 }}>选中一个区块以编辑属性</div>}
            {selected && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ fontWeight: 600, color: asset.theme.titleColor }}>区块属性 · {selected.type}</div>
                <label style={labelStyle}>标题</label>
                <input style={inputStyle} value={selected.title ?? ''} onChange={(e) => updateBlock(selected.id, { title: e.target.value })} />

                {(selected.type === 'chart' || selected.type === 'map') && (
                  <>
                    <label style={labelStyle}>图表类型</label>
                    <select
                      style={inputStyle}
                      value={selected.chartType ?? 'bar'}
                      onChange={(e) => updateBlock(selected.id, { chartType: e.target.value as any })}
                    >
                      <option value="line">折线图</option>
                      <option value="bar">柱状图</option>
                      <option value="pie">饼图</option>
                      <option value="radar">雷达图</option>
                      <option value="gauge">仪表盘</option>
                      <option value="map">地图（需 GeoJSON）</option>
                    </select>
                  </>
                )}

                {selected.type === 'number' && (
                  <>
                    <label style={labelStyle}>数值</label>
                    <input style={inputStyle} value={selected.value ?? ''} onChange={(e) => updateBlock(selected.id, { value: e.target.value })} />
                    <label style={labelStyle}>单位</label>
                    <input style={inputStyle} value={selected.unit ?? ''} onChange={(e) => updateBlock(selected.id, { unit: e.target.value })} />
                  </>
                )}

                {selected.type === 'list' && (
                  <>
                    <label style={labelStyle}>列表项（每行一项）</label>
                    <textarea
                      style={{ ...inputStyle, height: 120 }}
                      value={(selected.lines ?? []).join('\n')}
                      onChange={(e) => updateBlock(selected.id, { lines: e.target.value.split('\n') })}
                    />
                  </>
                )}

                <label style={labelStyle}>强调色（边框/选中）</label>
                <input type="color" value={asset.theme.accent} onChange={(e) => updateBlock(selected.id, { border: `1px solid ${e.target.value}` })} />

                <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                  <button style={btnStyle} onClick={() => reorder(selected.id, -1)}>⬆ 上移</button>
                  <button style={btnStyle} onClick={() => reorder(selected.id, 1)}>⬇ 下移</button>
                </div>
                <button style={{ ...btnStyle, background: '#a8071a' }} onClick={() => deleteBlock(selected.id)}>🗑 删除区块</button>

                <div style={{ marginTop: 12, fontSize: 12, color: 'rgba(214,236,255,0.5)' }}>
                  位置 x:{Math.round(selected.x)} y:{Math.round(selected.y)} · 尺寸 {Math.round(selected.w)}×{Math.round(selected.h)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

const btnStyle: React.CSSProperties = {
  background: '#13294d',
  color: '#d6ecff',
  border: '1px solid rgba(64,158,255,0.4)',
  borderRadius: 4,
  padding: '6px 12px',
  cursor: 'pointer',
  fontSize: 13,
};
const labelStyle: React.CSSProperties = { fontSize: 12, color: 'rgba(214,236,255,0.7)' };
const inputStyle: React.CSSProperties = {
  background: '#0a1a30',
  color: '#d6ecff',
  border: '1px solid rgba(64,158,255,0.35)',
  borderRadius: 4,
  padding: '6px 8px',
  fontSize: 13,
  outline: 'none',
};

export default DashboardEditorPage;
