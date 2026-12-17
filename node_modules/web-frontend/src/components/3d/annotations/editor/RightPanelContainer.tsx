/**
 * RightPanelContainer - 右侧「Tab 面板容器」
 *
 * ★ 从 panelRegistry 取 slot='right' 的已启用面板，渲染为 Tabs。
 * ★ 新增/替换/停用面板只需改 registerPanel，布局容器零改动。
 * ★ 第 16 轮：SettingsDrawer 移入本容器内渲染（absolute 定位只占右侧面板区域）
 */
import React, { createElement, useEffect, useState } from 'react';
import { usePanelRegistry, type PanelSlot } from '../panelRegistry';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';
import { SettingsDrawer } from './SettingsDrawer';

export const RightPanelContainer: React.FC<{ slot: PanelSlot }> = ({ slot }) => {
  const registry = usePanelRegistry();
  const [panels, setPanels] = useState(() => registry.getPanelsBySlot(slot));
  useEffect(() => {
    return registry.subscribePanels(() => setPanels(registry.getPanelsBySlot(slot)));
  }, [registry, slot]);
  const [activeId, setActiveId] = useState<string>(() => panels[0]?.id);
  // ★ 跨面板跳转：其它面板（如高级页「编辑内容」）请求切换到指定 tab
  const rightTabRequest = useEditorStore((s) => s.rightTabRequest);
  useEffect(() => {
    if (rightTabRequest && panels.some((p) => p.id === rightTabRequest)) setActiveId(rightTabRequest);
  }, [rightTabRequest, panels]);
  // ★ UI 收拢：移除"◀收起/▶展开"按钮后，右侧面板常驻；如需临时关闭某 Tab，在设置抽屉的"面板"开关里操作。
  const { showSettings, setShowSettings } = useEditorStore(useShallow((s) => ({
    showSettings: s.showSettings, setShowSettings: s.setShowSettings,
  })));

  useEffect(() => {
    if (panels.length && !panels.some((p) => p.id === activeId)) {
      setActiveId(panels[0].id);
    }
  }, [panels, activeId]);

  if (panels.length === 0) {
    return <div className="aeed-right-panel aeed-empty">No right panels</div>;
  }

  const active = panels.find((p) => p.id === activeId) ?? panels[0];

  return (
    <div className="aeed-right-panel" style={{ position: 'relative' }}>
      <div className="aeed-right-tabs" role="tablist">
        {panels.map((p) => (
          <button
            key={p.id}
            className={p.id === activeId ? 'active' : ''}
            onClick={() => setActiveId(p.id)}
            title={p.title}
            role="tab"
            aria-selected={p.id === activeId}
            id={`tab-${p.id}`}
            aria-controls={`panel-${p.id}`}
          >
            {p.icon && <span className="aeed-tab-icon">{p.icon}</span>}
            <span className="aeed-tab-label">{p.title}</span>
          </button>
        ))}
      </div>
      <div
        className="aeed-right-body"
        role="tabpanel"
        id={`panel-${active.id}`}
        aria-labelledby={`tab-${active.id}`}
      >
        {createElement(active.component)}
      </div>
      {/* ★ 设置抽屉：渲染在右侧面板容器内（position:relative 父级），absolute 只占面板区域 */}
      <SettingsDrawer open={showSettings} onClose={() => setShowSettings(false)} />
    </div>
  );
};
