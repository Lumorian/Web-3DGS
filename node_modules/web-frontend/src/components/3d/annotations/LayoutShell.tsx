/**
 * LayoutShell - 标注编辑器「布局插槽」容器（F5，配合 panelRegistry）
 *
 * ★ 设计：布局骨架只定义 5 个插槽（topbar/left/center/right/statusbar），
 *   插槽不绑定组件——运行时从 PanelRegistry 取面板渲染。
 *   - 无注册面板时回退渲染 children（渐进接入：旧界面零改动也能用）
 *   - 注册面板后插槽内容被面板接管（registerPanel 即替换）
 *
 * ★ 渐进策略（S1）：先提供骨架与 PanelSlot，主组件逐步把内联布局块
 *   替换为 `<PanelSlot slot="right">` 等；完全迁移后布局块全部由注册表驱动。
 *
 * @date 2026-08-24（S1 · 布局插件化）
 */
import React, { createElement } from 'react';
import { getPanelsBySlot, type PanelSlot as PanelSlotType } from './panelRegistry';

/** 插槽渲染：取该 slot 已启用面板；无面板时回退 children（兼容旧布局） */
export const PanelSlot: React.FC<{ slot: PanelSlotType; children?: React.ReactNode }> = ({
  slot,
  children,
}) => {
  const panels = getPanelsBySlot(slot);
  if (panels.length === 0) return <>{children}</>;
  return (
    <>
      {panels.map((p) => (
        <React.Fragment key={p.id}>{createElement(p.component)}</React.Fragment>
      ))}
    </>
  );
};

/** 布局容器：声明 5 个插槽区（可组合为任意布局结构） */
export interface LayoutShellProps {
  topbar?: React.ReactNode;
  left?: React.ReactNode;
  center?: React.ReactNode;
  right?: React.ReactNode;
  statusbar?: React.ReactNode;
}

/**
 * LayoutShell - 标准三栏布局骨架。
 * 传入的 children 会被放入 center 插槽；各区域可用 `<PanelSlot slot="...">` 或自定义节点。
 */
export const LayoutShell: React.FC<LayoutShellProps> = ({
  topbar,
  left,
  center,
  right,
  statusbar,
}) => (
  <div className="ae-layout">
    {topbar !== undefined && <header className="ae-layout-topbar">{topbar}</header>}
    <div className="ae-layout-main">
      {left !== undefined && <div className="ae-layout-left">{left}</div>}
      <div className="ae-layout-center">{center}</div>
      {right !== undefined && <div className="ae-layout-right">{right}</div>}
    </div>
    {statusbar !== undefined && <footer className="ae-layout-statusbar">{statusbar}</footer>}
    <style>{LAYOUT_CSS}</style>
  </div>
);

const LAYOUT_CSS = `
.ae-layout{display:flex;flex-direction:column;height:100%;min-height:100vh;background:var(--bg,#0d0f15);color:var(--text,#e6e9f2)}
.ae-layout-topbar{flex-shrink:0}
.ae-layout-main{flex:1;display:flex;overflow:hidden}
/* ★ 左右列设为 flex：让内部面板(.aeed-right/.aeed-toolbar)作为 flex 子项撑满整列高度，模型列表/标注列表才能滚满 */
.ae-layout-left{flex-shrink:0;display:flex}
.ae-layout-center{flex:1;position:relative;overflow:hidden}
.ae-layout-right{flex-shrink:0;display:flex}
.ae-layout-statusbar{flex-shrink:0}
`;
