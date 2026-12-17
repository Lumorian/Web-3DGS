/**
 * StatusBar - 标注编辑器底部状态栏（F5 独立布局块）
 *
 * ★ 纯展示组件：所有数据经 props 传入，不依赖宿主状态/翻译钩子。
 *   改状态栏布局/样式 = 只动本文件，不影响页面逻辑。
 *
 * @date 2026-08-24（S1 · 布局拆分）
 */
import React from 'react';

export interface StatusBarProps {
  isZh?: boolean;
  /** 当前工具显示名（页面已算好传值） */
  toolLabel?: string;
  annotationCount: number;
  selectedCount: number;
  modelName?: string;
  /** 是否编辑模式 */
  editing?: boolean;
  /** 编辑中状态文案 */
  editingStatusText?: string;
  readOnlyText?: string;
}

export const StatusBar: React.FC<StatusBarProps> = ({
  isZh = true,
  toolLabel,
  annotationCount,
  selectedCount,
  modelName,
  editing = false,
  editingStatusText,
  readOnlyText,
}) => (
  <footer className="ae-statusbar">
    <span>
      {isZh ? '工具' : 'Tool'}
      {toolLabel ? `: ${toolLabel}` : ''}
    </span>
    <span className="ae-statusbar-sep" />
    <span>{isZh ? '标注' : 'Annotations'}: {annotationCount}</span>
    {selectedCount > 0 && (
      <>
        <span className="ae-statusbar-sep" />
        <span>{isZh ? '已选' : 'Selected'}: {selectedCount}</span>
      </>
    )}
    <span className="ae-statusbar-spacer" />
    {modelName ? <span>{modelName}</span> : null}
    <span className="ae-statusbar-sep" />
    <span>{editing ? `✏️ ${editingStatusText}` : `👁 ${readOnlyText}`}</span>
    <style>{STATUS_CSS}</style>
  </footer>
);

const STATUS_CSS = `
.ae-statusbar{display:flex;align-items:center;gap:10px;padding:7px 14px;background:var(--panel,#171a24);border-top:1px solid var(--border,rgba(255,255,255,.08));font-size:11px;color:var(--text-dim,#8a90a3)}
.ae-statusbar-sep{width:1px;height:14px;background:var(--border,rgba(255,255,255,.08))}
.ae-statusbar-spacer{flex:1}
`;
