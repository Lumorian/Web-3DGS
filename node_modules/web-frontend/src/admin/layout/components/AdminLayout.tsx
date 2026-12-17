import React from 'react';
import { Layout, theme } from 'antd';
import { useLocation } from 'react-router-dom';
import { AdminSider } from './AdminSider';
import { AdminHeader } from './AdminHeader';
import { FullscreenContent } from './FullscreenContent';
import { useMenuCollapse } from '../hooks/useMenuCollapse';

const { Content } = Layout;

export interface AdminLayoutProps {
  children: React.ReactNode;
}

/**
 * 需要全屏 iframe 铺满的路由白名单
 * 进入这些页面时：隐藏顶部 Header、Content 无 padding 且固定铺满
 */
const FULLSCREEN_IFRAME_ROUTES: string[] = [
  '/admin/engine-binding',
  '/admin/engine-management',
];

/**
 * 判断当前路由是否需要全屏展示
 */
function isFullscreenRoute(pathname: string): boolean {
  return FULLSCREEN_IFRAME_ROUTES.some((route) => pathname.startsWith(route));
}

/**
 * Admin 后台统一布局
 *
 * 结构拆分：
 * - AdminSider：左侧菜单 + 显式边缘折叠按钮
 * - AdminHeader：顶部导航 + 折叠按钮
 * - FullscreenContent：全屏引擎页容器
 * - Content：常规内容容器
 */
export const AdminLayout: React.FC<AdminLayoutProps> = ({ children }) => {
  const { token } = theme.useToken();
  const location = useLocation();
  const { collapsed, setCollapsed, toggleCollapsed } = useMenuCollapse();

  const fullscreen = isFullscreenRoute(location.pathname);
  const siderWidth = collapsed ? 80 : 240;

  return (
    <Layout style={{ minHeight: '100vh', background: token.colorBgLayout }}>
      <AdminSider
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        toggleCollapsed={toggleCollapsed}
      />

      {fullscreen ? (
        <FullscreenContent collapsed={collapsed}>
          {children}
        </FullscreenContent>
      ) : (
        <>
          <AdminHeader
            collapsed={collapsed}
            toggleCollapsed={toggleCollapsed}
            setCollapsed={setCollapsed}
          />
          <Content
            style={{
              marginLeft: siderWidth,
              marginTop: 64,
              padding: 24,
              minHeight: 'calc(100vh - 64px)',
              overflow: 'auto',
              transition: 'margin-left 0.2s',
            }}
          >
            {children}
          </Content>
        </>
      )}
    </Layout>
  );
};
