/**
 * panelRegistry - 面板注册表（布局插件化核心，F6）
 *
 * ★ 设计：所有面板（工具/列表/属性/数据看板/状态栏）注册到此，布局容器按 slot 动态渲染。
 *   新增/替换/停用/排序面板 = 改 registerPanel / setPanelEnabled / reorderPanel，布局零改动。
 *
 * ★ 实例隔离（本次重构）：
 *   - createPanelRegistry() 工厂可创建独立实例（支持 HMR/测试/多编辑器实例互不污染）。
 *   - 全局 defaultRegistry 保留，旧全局函数（registerPanel 等）转发到它，向后兼容零破坏。
 *   - 通过 PanelRegistryProvider 注入实例，usePanelRegistry() 取实例，消费点真正订阅实例变更。
 */
import React, { createContext, useContext } from 'react';

export type PanelSlot = 'left' | 'right' | 'topbar' | 'statusbar' | 'center';

export interface PanelDef {
  id: string;
  slot: PanelSlot;
  title: string;
  component: React.FC;
  order: number;
  enabled: boolean;
  icon?: string; // emoji 装饰
  closable?: boolean;
}

/** 注册表实例接口（可多实例隔离） */
export interface PanelRegistry {
  registerPanel(p: Partial<PanelDef> & { id: string; slot: PanelSlot; component: React.FC }): void;
  setPanelEnabled(id: string, enabled: boolean): void;
  reorderPanel(id: string, afterId: string | null): void;
  getPanelsBySlot(slot: PanelSlot): PanelDef[];
  getAllPanelsBySlot(slot: PanelSlot): PanelDef[];
  subscribePanels(cb: () => void): () => void;
}

/** 工厂：创建独立注册表实例（实例隔离，避免全局单例污染） */
export function createPanelRegistry(): PanelRegistry {
  const panels: PanelDef[] = [];
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());

  return {
    registerPanel(p) {
      const idx = panels.findIndex((x) => x.id === p.id);
      const def: PanelDef = {
        title: p.title ?? p.id,
        order: p.order ?? panels.length,
        enabled: p.enabled ?? true,
        icon: p.icon,
        closable: p.closable,
        ...p,
      } as PanelDef;
      if (idx >= 0) panels[idx] = def;
      else panels.push(def);
      emit();
    },
    setPanelEnabled(id, enabled) {
      const p = panels.find((x) => x.id === id);
      if (!p) return;
      p.enabled = enabled;
      emit();
    },
    reorderPanel(id, afterId) {
      const idx = panels.findIndex((x) => x.id === id);
      if (idx < 0) return;
      const [p] = panels.splice(idx, 1);
      if (afterId == null) panels.unshift(p);
      else {
        const refIdx = panels.findIndex((x) => x.id === afterId);
        panels.splice(refIdx + 1, 0, p);
      }
      emit();
    },
    getPanelsBySlot(slot) {
      // ★ 按注册/重排的数组顺序返回（reorderPanel 维护顺序），不再按 order 字段重排
      return panels.filter((p) => p.slot === slot && p.enabled);
    },
    getAllPanelsBySlot(slot) {
      return panels.filter((p) => p.slot === slot);
    },
    subscribePanels(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
  };
}

/** 默认全局实例（单实例场景 + 向后兼容） */
export const defaultRegistry = createPanelRegistry();

// ---- 向后兼容：全局函数转发到 defaultRegistry（旧消费点零改动） ----
export function registerPanel(p: Parameters<PanelRegistry['registerPanel']>[0]): void {
  defaultRegistry.registerPanel(p);
}
export function setPanelEnabled(id: string, enabled: boolean): void {
  defaultRegistry.setPanelEnabled(id, enabled);
}
export function reorderPanel(id: string, afterId: string | null): void {
  defaultRegistry.reorderPanel(id, afterId);
}
export function getPanelsBySlot(slot: PanelSlot): PanelDef[] {
  return defaultRegistry.getPanelsBySlot(slot);
}
export function getAllPanelsBySlot(slot: PanelSlot): PanelDef[] {
  return defaultRegistry.getAllPanelsBySlot(slot);
}
export function subscribePanels(cb: () => void): () => void {
  return defaultRegistry.subscribePanels(cb);
}

// ---- React context：实例注入，使注册表可隔离 ----
export const PanelRegistryContext = createContext<PanelRegistry>(defaultRegistry);

export const PanelRegistryProvider: React.FC<{ children: React.ReactNode; registry?: PanelRegistry }> = ({
  children,
  registry,
}) => React.createElement(PanelRegistryContext.Provider, { value: registry ?? defaultRegistry }, children);

export const usePanelRegistry = (): PanelRegistry => useContext(PanelRegistryContext);
