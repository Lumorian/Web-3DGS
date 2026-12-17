/**
 * Web3D Admin - 管理后台应用
 *
 * 路由统一规范（2026-08）：
 *  - 所有后台路由统一 /admin/*，菜单 route 字段 = 前端路径 = 注册表 key（单一真相源）
 *  - 组件注册在 core/menu/registry.ts 的 componentRegistry，菜单数据用 component_key 引用
 *  - 不再有 routeComponents 第二份硬编码，也不再用 location.pathname.replace('/admin','')
 *
 * 注意：Refine Provider 已在 index.tsx 的 AdminEntry 中定义
 * 这里直接使用 AdminLayout 和页面组件
 */

import React, { Suspense } from 'react';
import { useLocation } from 'react-router-dom';
import { Spin } from 'antd';
import { AdminLayout } from './layout';
import { componentRegistry } from './core/menu/registry';
import { ErrorBoundary } from './core/ErrorBoundary';

// 动态路由兜底（路由参数，如 /admin/models/show/:id）
const DYNAMIC_ROUTE_PATTERNS: Array<{ regex: RegExp; key: string }> = [
  { regex: /^\/admin\/models\/show\/.+$/, key: '/admin/models/show/:id' },
  { regex: /^\/admin\/dashboard-templates\/edit\/.+$/, key: '/admin/dashboard-templates/edit/:id' },
];

function resolveComponent(pathname: string) {
  // 1. 精确匹配注册表
  if (componentRegistry[pathname]) return componentRegistry[pathname];
  // 2. 动态路由正则兜底
  for (const p of DYNAMIC_ROUTE_PATTERNS) {
    if (p.regex.test(pathname) && componentRegistry[p.key]) {
      return componentRegistry[p.key];
    }
  }
  return null;
}

export const AdminApp: React.FC = () => {
  const location = useLocation();
  const pathname = location.pathname || '/admin';

  // 从注册表解析当前组件（单一真相源）
  const CurrentComponent = resolveComponent(pathname);

  // 兜底：未知路由 → 仪表盘
  const Comp = CurrentComponent || componentRegistry['/admin'];

  return (
    <AdminLayout>
      <ErrorBoundary label={pathname}>
        <Suspense
          fallback={
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
              <Spin size="large" />
            </div>
          }
        >
          <Comp />
        </Suspense>
      </ErrorBoundary>
    </AdminLayout>
  );
};

export default AdminApp;
