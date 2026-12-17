/**
 * Web3D Admin - 主入口文件
 *
 * 路由统一规范（2026-08）：
 *  - 所有后台路由统一 /admin/*，菜单 route 字段 = 前端路径 = 注册表 key（单一真相源）
 *  - 组件注册在 core/menu/registry.ts 的 componentRegistry，菜单数据用 component_key 引用
 *  - 不再有 routeComponents 第二份硬编码，也不再用 location.pathname.replace('/admin','')
 *
 * 注意：外层 App.tsx 已经定义了路由，这里直接根据路径渲染组件
 */

import React from 'react';
import { App as AntdApp } from 'antd';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Refine } from '@refinedev/core';
import { AdminApp } from './App';
import LoginPage from './modules/auth/LoginPage';
import { authProvider } from './core/providers/authProvider';
import { dataProvider } from './core/providers/dataProvider';
import { i18nProvider } from './core/providers/i18nProvider';
import { AdminThemeProvider } from './core/theme/AdminThemeProvider';
import { AdminI18nProvider } from './core/i18n/index';
import { I18nProvider as RootI18nProvider, useLanguage, getLanguage } from '../i18n';
import { setGlobalMessage } from '@/shared/message';

/** 内部组件：在 App 上下文内初始化全局 message 实例（消除静态 message 弃用警告） */
const AppMessageInitializer: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { message } = AntdApp.useApp();
  setGlobalMessage(message);
  return <>{children}</>;
};

// 创建 React Query 客户端
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000, // 5分钟
    },
  },
});

// 受保护的路由组件
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const token = localStorage.getItem('access_token');
  const userInfo = localStorage.getItem('user_info');
  console.log('[ProtectedRoute]', { token: token ? token.slice(0, 20) + '...' : 'null', hasUserInfo: !!userInfo });

  if (!token) {
    console.warn('[ProtectedRoute] No token found, redirecting to login');
    window.location.href = '/admin/login';
    return null;
  }

  return <>{children}</>;
};

/**
 * 内部渲染体：读取根 i18n 语言，注入 Admin 主题与 Admin 文案
 */
const AdminEntryInner: React.FC = () => {
  const { language } = useLanguage();
  const pathname = window.location.pathname;
  const isLogin = pathname === '/admin/login' || pathname === '/admin/login/';

  return (
    <AdminThemeProvider language={language}>
      <AdminI18nProvider language={language}>
        <QueryClientProvider client={queryClient}>
          <AntdApp>
            <AppMessageInitializer>
              <Refine
                dataProvider={dataProvider}
                authProvider={authProvider}
                i18nProvider={i18nProvider}
                options={{
                  syncWithLocation: false,
                  warnWhenUnsavedChanges: false,
                }}
                notificationProvider={undefined}
              >
                {isLogin ? <LoginPage /> : (
                  <ProtectedRoute>
                    <AdminApp />
                  </ProtectedRoute>
                )}
              </Refine>
            </AppMessageInitializer>
          </AntdApp>
        </QueryClientProvider>
      </AdminI18nProvider>
    </AdminThemeProvider>
  );
};

export const AdminEntry: React.FC = () => {
  return (
    <RootI18nProvider defaultLanguage={getLanguage()}>
      <AdminEntryInner />
    </RootI18nProvider>
  );
};

export default AdminEntry;
