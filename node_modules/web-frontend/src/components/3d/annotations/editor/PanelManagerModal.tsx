/**
 * PanelManagerModal - 「面板管理」弹窗
 *
 * ★ 启用/停用/排序 right slot 面板（可在运行时切换布局，无需改代码）。
 * ★ 通过 panelRegistry 的 setPanelEnabled / reorderPanel 操作，RightPanelContainer 自动刷新。
 */
import React, { useEffect, useState } from 'react';
import { usePanelRegistry, type PanelSlot } from '../panelRegistry';
import { useEditorStore } from './editorStore';

export const PanelManagerModal: React.FC<{ slot: PanelSlot; onClose: () => void }> = ({ slot, onClose }) => {
  const isZh = useEditorStore((s) => s.isZh);
  const registry = usePanelRegistry();
  const [panels, setPanels] = useState(() => registry.getAllPanelsBySlot(slot));

  // ★ 真正订阅 registry 实例，告别 force hack（修 P3 useMemo/刷新缺陷）
  useEffect(() => {
    return registry.subscribePanels(() => setPanels(registry.getAllPanelsBySlot(slot)));
  }, [registry, slot]);

  const toggle = (id: string, enabled: boolean) => {
    registry.setPanelEnabled(id, !enabled);
  };
  const moveUp = (id: string) => {
    const idx = panels.findIndex((p) => p.id === id);
    if (idx > 0) {
      registry.reorderPanel(id, panels[idx - 1].id);
    }
  };
  const moveDown = (id: string) => {
    const idx = panels.findIndex((p) => p.id === id);
    if (idx >= 0 && idx < panels.length - 1) {
      registry.reorderPanel(id, panels[idx + 1].id);
    }
  };

  return (
    <div className="aeed-modal-mask" onClick={onClose}>
      <div className="aeed-modal aeed-panel-manager" onClick={(e) => e.stopPropagation()}>
        <div className="aeed-modal-head">
          <span>{isZh ? '面板管理' : 'Panel Manager'}</span>
          <button className="aeed-btn-s" onClick={onClose}>✕</button>
        </div>
        <div className="aeed-modal-body">
          {panels.length === 0 && <div className="aeed-empty">{isZh ? '无面板' : 'No panels'}</div>}
          {panels.map((p) => (
            <div key={p.id} className={`aeed-pm-row ${p.enabled ? '' : 'disabled'}`}>
              <button className="aeed-pm-toggle" onClick={() => toggle(p.id, p.enabled)}>
                {p.enabled ? '🟢' : '⚪'}
              </button>
              <span className="aeed-pm-title">{p.icon ? `${p.icon} ` : ''}{p.title}</span>
              <div className="aeed-pm-actions">
                <button className="aeed-btn-s" onClick={() => moveUp(p.id)} disabled={panels.findIndex((x) => x.id === p.id) === 0}>↑</button>
                <button className="aeed-btn-s" onClick={() => moveDown(p.id)} disabled={panels.findIndex((x) => x.id === p.id) === panels.length - 1}>↓</button>
              </div>
            </div>
          ))}
        </div>
        <div className="aeed-modal-foot">
          <span className="aeed-hint">{isZh ? '启用/停用或排序右侧面板，布局自动刷新' : 'Toggle or reorder right panels; layout refreshes'}</span>
        </div>
      </div>
    </div>
  );
};
