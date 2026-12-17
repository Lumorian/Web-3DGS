/**
 * panelRegistry 单元测试（单测起步 · 覆盖注册表实例隔离重构）
 *
 * 验证：注册 / 按 slot 过滤 / 启用停用 / 排序 / 订阅 / 实例隔离。
 */
import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { createPanelRegistry, defaultRegistry, type PanelRegistry } from './panelRegistry';

const mk = (id: string, slot: any = 'right') => ({
  id,
  slot,
  title: id,
  component: (() => null) as React.FC,
  order: 0,
});

describe('panelRegistry', () => {
  let reg: PanelRegistry;
  beforeEach(() => {
    reg = createPanelRegistry();
  });

  it('registers and lists enabled panels by slot', () => {
    reg.registerPanel(mk('a'));
    reg.registerPanel(mk('b'));
    expect(reg.getPanelsBySlot('right').map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('setPanelEnabled hides from getPanelsBySlot but keeps in getAll', () => {
    reg.registerPanel(mk('a'));
    reg.setPanelEnabled('a', false);
    expect(reg.getPanelsBySlot('right').map((p) => p.id)).toEqual([]);
    expect(reg.getAllPanelsBySlot('right').map((p) => p.id)).toEqual(['a']);
  });

  it('reorderPanel truly changes render order', () => {
    reg.registerPanel(mk('a'));
    reg.registerPanel(mk('b'));
    reg.reorderPanel('b', null); // move b to front
    expect(reg.getPanelsBySlot('right').map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('subscribe fires on change and unsubscribe stops', () => {
    let n = 0;
    const unsub = reg.subscribePanels(() => {
      n += 1;
    });
    reg.registerPanel(mk('a'));
    expect(n).toBe(1);
    unsub();
    reg.registerPanel(mk('b'));
    expect(n).toBe(1);
  });

  it('instances are isolated (defaultRegistry untouched)', () => {
    reg.registerPanel(mk('x'));
    expect(defaultRegistry.getPanelsBySlot('right').map((p) => p.id)).toEqual([]);
  });
});
