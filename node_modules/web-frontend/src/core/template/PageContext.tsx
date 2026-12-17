/**
 * PageContext 提供器（阶段 7）
 * 让模板模式下的 slot 组件能消费 context.templateEngine（模板级渲染引擎）。
 * 独立路由页面（非模板模式）未包裹 Provider 时，usePageContext() 安全返回 null。
 */
import React, { createContext, useContext } from 'react';
import type { PageContext } from '../../types/template';

const Ctx = createContext<PageContext | null>(null);

export const PageContextProvider: React.FC<{ value: PageContext; children: React.ReactNode }> = ({ value, children }) => (
  <Ctx.Provider value={value}>{children}</Ctx.Provider>
);

/** 读取页面上下文；模板模式下返回含 templateEngine 的完整上下文，独立页面返回 null */
export function usePageContext(): PageContext | null {
  return useContext(Ctx);
}
