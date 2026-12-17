/**
 * AnnotationPanel - 标注编辑面板（可附加到任意父页面）
 *
 * 类似 ModelSwitcherSidebar 的设计：完全自包含的 fixed 定位，
 * 不依赖父级布局。可叠加在任意页面（详情页、模态框、菜单界面）上。
 *
 * 借鉴开源社区最佳实践：
 * - **Figma 评论侧栏**：右侧浮动面板 + 实时列表
 * - **Notion 侧栏**：focus/blur 平滑过渡
 * - **Miro 评论气泡**：点击项滚动定位到画布对应区域
 *
 * 用法：
 * ```tsx
 * <AnnotationPanel
 *   visible={editing}
 *   annotations={list}
 *   onChange={setList}
 *   onSave={async () => save()}
 *   side="right"
 * />
 * ```
 *
 * @version 1.0.0
 */
import React, { useState } from 'react';
import type { ModelAnnotation } from '../3d/annotations/types/ModelAnnotationTypes';

export interface AnnotationPanelProps {
  /** 是否显示 */
  visible?: boolean;
  /** 标注列表（受控） */
  annotations: ModelAnnotation[];
  /** 列表变化回调 */
  onChange: (next: ModelAnnotation[]) => void;
  /** 保存回调（由父组件实现持久化逻辑） */
  onSave?: () => void | Promise<void>;
  /** 取消回调 */
  onCancel?: () => void;
  /** 编辑模式（显示表单）；非编辑模式只显示只读列表 */
  editing?: boolean;
  /** 位置 */
  side?: 'left' | 'right';
  /** 宽度（px） */
  width?: number;
  /** 当前选中的标注 ID（外部受控） */
  selectedId?: string | null;
  /** 选中回调（点击 Pin 时触发） */
  onSelect?: (id: string) => void;
  /** 点击"定位"按钮回调（聚焦到 3D 视图） */
  onFocus?: (id: string) => void;
  /** 语言 */
  language?: 'zh-CN' | 'en-US';
}

export const AnnotationPanel: React.FC<AnnotationPanelProps> = ({
  visible = true,
  annotations,
  onChange,
  onSave,
  onCancel,
  editing = false,
  side = 'right',
  width = 320,
  selectedId,
  onSelect,
  onFocus,
  language = 'zh-CN',
}) => {
  const [internalEditingIdx, setInternalEditingIdx] = useState<number | null>(null);
  const isZh = language === 'zh-CN';

  if (!visible) return null;

  const handleAdd = () => {
    const newAnn: ModelAnnotation = {
      id: `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: isZh ? '新标注' : 'New',
      description: '',
      position: [0, 0, 0],
      color: '#ff4757',
    };
    onChange([...annotations, newAnn]);
    setInternalEditingIdx(annotations.length);
  };

  const handleDelete = (idx: number) => {
    onChange(annotations.filter((_, i) => i !== idx));
    if (internalEditingIdx === idx) setInternalEditingIdx(null);
  };

  const handleUpdate = (idx: number, patch: Partial<ModelAnnotation>) => {
    onChange(annotations.map((a, i) => i === idx ? { ...a, ...patch } : a));
  };

  const editingIdx: number | null = selectedId
    ? (() => {
        const idx = annotations.findIndex(a => a.id === selectedId);
        return idx >= 0 ? idx : null;
      })()
    : internalEditingIdx;

  const editingAnn: ModelAnnotation | null = editingIdx !== null ? annotations[editingIdx] : null;

  return (
    <div
      style={{
        position: 'fixed',
        top: 80,
        [side]: 16,
        bottom: 20,
        width,
        background: 'rgba(15,17,26,0.95)',
        backdropFilter: 'blur(12px)',
        border: '1px solid rgba(255,255,255,0.1)',
        borderRadius: 12,
        padding: 16,
        zIndex: 50,
        color: '#fff',
        display: 'flex',
        flexDirection: 'column',
        boxShadow: '0 8px 32px rgba(0,0,0,0.4)',
        animation: 'ann-panel-in 0.25s ease-out',
      }}
    >
      <style>{`
        @keyframes ann-panel-in {
          from { opacity: 0; transform: translateX(${side === 'right' ? '20px' : '-20px'}); }
          to { opacity: 1; transform: translateX(0); }
        }
      `}</style>

      {/* 头部 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <span style={{ fontSize: 14, fontWeight: 700 }}>
          📋 {isZh ? '标注列表' : 'Annotations'}
          <span style={{ marginLeft: 6, padding: '1px 6px', background: '#3b82f6', borderRadius: 8, fontSize: 10 }}>
            {annotations.length}
          </span>
        </span>
        {editing && (
          <button onClick={handleAdd} style={btnSmall}>
            + {isZh ? '新增' : 'Add'}
          </button>
        )}
      </div>

      {/* 列表 */}
      <div style={{ flex: 1, overflowY: 'auto', marginBottom: 12 }}>
        {annotations.length === 0 ? (
          <div style={{ padding: 16, textAlign: 'center', fontSize: 12, color: '#7f92b8' }}>
            {isZh ? '暂无标注' : 'No annotations'}
          </div>
        ) : (
          annotations.map((a, i) => (
            <div
              key={a.id}
              onClick={() => { onSelect?.(a.id); setInternalEditingIdx(i); }}
              style={{
                padding: '8px 10px',
                marginBottom: 6,
                borderRadius: 6,
                cursor: 'pointer',
                background: i === editingIdx ? 'rgba(102,126,234,0.18)' : 'rgba(255,255,255,0.04)',
                border: i === editingIdx ? '1px solid rgba(102,126,234,0.4)' : '1px solid transparent',
                transition: 'all 0.15s',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                  <span style={{
                    width: 8, height: 8, borderRadius: '50%',
                    background: a.color || '#ff4757', flexShrink: 0,
                  }} />
                  <span style={{
                    fontSize: 13, fontWeight: 600,
                    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                  }}>
                    {i + 1}. {a.title || (isZh ? '未命名' : 'Untitled')}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  {onFocus && (
                    <button
                      onClick={(e) => { e.stopPropagation(); onFocus(a.id); }}
                      style={btnIcon}
                      title={isZh ? '定位' : 'Focus'}
                    >◎</button>
                  )}
                  {editing && (
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDelete(i); }}
                      style={{ ...btnIcon, color: '#fca5a5' }}
                      title={isZh ? '删除' : 'Delete'}
                    >×</button>
                  )}
                </div>
              </div>
              <div style={{ fontSize: 11, color: '#7f92b8', marginTop: 2, marginLeft: 14 }}>
                [{a.position[0].toFixed(2)}, {a.position[1].toFixed(2)}, {a.position[2].toFixed(2)}]
              </div>
            </div>
          ))
        )}
      </div>

      {/* 编辑表单（编辑模式 + 选中项） */}
      {editing && editingAnn && editingIdx !== null && editingIdx !== -1 && (
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 12 }}>
          <div style={{ fontSize: 12, color: '#94a3b8', marginBottom: 8 }}>
            {isZh ? `编辑 #${editingIdx + 1}` : `Edit #${editingIdx + 1}`}
          </div>
          <label style={labelStyle}>{isZh ? '标题' : 'Title'}</label>
          <input
            value={editingAnn.title}
            onChange={(e) => handleUpdate(editingIdx as number, { title: e.target.value })}
            style={inputStyle}
          />
          <label style={labelStyle}>{isZh ? '描述' : 'Description'}</label>
          <textarea
            value={editingAnn.description}
            onChange={(e) => handleUpdate(editingIdx as number, { description: e.target.value })}
            rows={3}
            style={{ ...inputStyle, resize: 'vertical' }}
          />
          <label style={labelStyle}>{isZh ? '位置 [x, y, z]' : 'Position'}</label>
          <div style={{ display: 'flex', gap: 4 }}>
            {[0, 1, 2].map(axis => (
              <input
                key={axis}
                type="number"
                step="0.1"
                value={editingAnn.position[axis]}
                onChange={(e) => {
                  const newPos: [number, number, number] = [
                    editingAnn.position[0],
                    editingAnn.position[1],
                    editingAnn.position[2],
                  ];
                  newPos[axis] = parseFloat(e.target.value) || 0;
                  handleUpdate(editingIdx as number, { position: newPos });
                }}
                style={{ ...inputStyle, flex: 1 }}
              />
            ))}
          </div>
          <label style={labelStyle}>{isZh ? '颜色' : 'Color'}</label>
          <input
            type="color"
            value={editingAnn.color || '#ff4757'}
            onChange={(e) => handleUpdate(editingIdx as number, { color: e.target.value })}
            style={{ ...inputStyle, padding: 2, height: 32 }}
          />
        </div>
      )}

      {/* 底部操作 */}
      {editing && (onSave || onCancel) && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          {onCancel && (
            <button onClick={onCancel} style={{ ...btnSmall, flex: 1 }}>
              {isZh ? '取消' : 'Cancel'}
            </button>
          )}
          {onSave && (
            <button onClick={onSave} style={{ ...btnSmall, flex: 1, background: 'rgba(34,197,94,0.2)', borderColor: 'rgba(34,197,94,0.5)', color: '#86efac' }}>
              💾 {isZh ? '保存' : 'Save'}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const btnSmall: React.CSSProperties = {
  padding: '5px 10px',
  borderRadius: 6,
  border: '1px solid rgba(96,165,250,0.4)',
  background: 'rgba(96,165,250,0.15)',
  color: '#93c5fd',
  cursor: 'pointer',
  fontSize: 12,
  fontWeight: 500,
};

const btnIcon: React.CSSProperties = {
  width: 22, height: 22, borderRadius: 4,
  border: 'none', background: 'rgba(255,255,255,0.08)',
  color: '#fff', fontSize: 13, cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
};

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 11, color: '#94a3b8',
  marginTop: 8, marginBottom: 4,
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '6px 8px',
  borderRadius: 6,
  border: '1px solid rgba(255,255,255,0.15)',
  background: 'rgba(255,255,255,0.06)',
  color: '#fff',
  fontSize: 12,
  fontFamily: 'inherit',
  boxSizing: 'border-box',
};

export default AnnotationPanel;