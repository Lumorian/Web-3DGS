import React, { useEffect, useMemo, useState } from 'react';
import { Layout, Menu, Spin, Button, theme } from 'antd';
import type { ItemType, MenuItemType } from 'antd/es/menu/interface';
import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ReloadOutlined,
  ClearOutlined,
} from '@ant-design/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAdminMenu } from '../../core/menu/useAdminMenu';
import { resolveIcon } from '../../core/menu/registry';
import { useAdminTheme } from '../../core/theme/AdminThemeProvider';
import type { AdminSiderProps } from '../types/layout.types';

const { Sider } = Layout;

const SIDER_WIDTH = 240;
const SIDER_COLLAPSED_WIDTH = 80;
const LOGO_HEIGHT = 64;

/**
 * 后台左侧边栏
 * 顶部 Logo 与折叠按钮统一内边，其余装饰全部去掉
 */
export const AdminSider: React.FC<AdminSiderProps> = ({
  collapsed,
  toggleCollapsed,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { menuItems, loading, error, refetch } = useAdminMenu();
  const { token } = theme.useToken();
  const { mode } = useAdminTheme();

  const selectedKeys = useMemo(() => {
    const { pathname } = location;
    // 递归扁平化所有菜单项（含子菜单），用于精确匹配当前路径
    const flatten = (items: typeof menuItems): typeof menuItems =>
      items?.flatMap((item) => {
        if (!item) return [];
        if ((item as any).children?.length) {
          return [item, ...flatten((item as any).children)];
        }
        return [item];
      }) || [];
    const flattened = flatten(menuItems);

    // 优先精确匹配当前路径
    const exact = flattened.find(item => item?.key === pathname);
    if (exact) return [exact.key];

    // 否则按最长前缀匹配，避免把 /admin/opensplat/generation 误判到 /admin（仪表盘）
    const candidates = flattened
      .filter(Boolean)
      .filter(item => String(item.key) !== '/admin' && pathname.startsWith(String(item.key)))
      .sort((a, b) => String(b.key).length - String(a.key).length);
    return candidates.length > 0 ? [candidates[0].key] : [pathname];
  }, [location, menuItems]);

  // 与 AccountSettingsPage 同步站点标题 / Logo
  const [siteTitle, setSiteTitle] = useState(
    () => localStorage.getItem('siteTitle') || 'Web 3D'
  );
  const [logoUrl, setLogoUrl] = useState(
    () => localStorage.getItem('logoUrl') || '/logo.png'
  );
  const [logoError, setLogoError] = useState(false);

  useEffect(() => {
    const updateFromStorage = () => {
      setSiteTitle(localStorage.getItem('siteTitle') || 'Web 3D');
      setLogoUrl(localStorage.getItem('logoUrl') || '/logo.png');
      setLogoError(false);
    };
    updateFromStorage();
    window.addEventListener('tenant-config-updated', updateFromStorage);
    return () => window.removeEventListener('tenant-config-updated', updateFromStorage);
  }, []);

  // 兼容相对路径 Logo：若未以 http 或 / 开头，补上前导 /
  const resolvedLogoUrl = useMemo(() => {
    if (!logoUrl) return '/logo.png';
    if (/^(https?:)?\/\//i.test(logoUrl)) return logoUrl;
    if (logoUrl.startsWith('/')) return logoUrl;
    return `/${logoUrl}`;
  }, [logoUrl]);

  return (
    <Sider
      trigger={null}
      collapsible
      collapsed={collapsed}
      width={SIDER_WIDTH}
      collapsedWidth={SIDER_COLLAPSED_WIDTH}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        bottom: 0,
        zIndex: 99,
        overflow: 'auto',
        background: token.colorBgContainer,
        boxShadow: token.boxShadowSecondary,
      }}
    >
      {/* Logo + 折叠按钮：统一顶部内边 */}
      <div
        style={{
          height: LOGO_HEIGHT,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 16px',
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            cursor: 'pointer',
            overflow: 'hidden',
            flex: 1,
          }}
          onClick={() => navigate('/admin/dashboard')}
          title={siteTitle}
        >
          {/* 收起或展开均显示 Logo；加载失败时显示文字首字母兜底 */}
          {!logoError ? (
            <img
              src={resolvedLogoUrl}
              alt={siteTitle}
              style={{ width: 28, height: 28, display: 'block', objectFit: 'contain', flexShrink: 0 }}
              onError={() => setLogoError(true)}
            />
          ) : (
            <div
              style={{
                width: 28,
                height: 28,
                borderRadius: 6,
                background: token.colorPrimary,
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 14,
                fontWeight: 700,
                flexShrink: 0,
              }}
            >
              {siteTitle.charAt(0).toUpperCase()}
            </div>
          )}
          {/* 展开状态同时显示站点标题 */}
          {!collapsed && (
            <span
              style={{
                fontSize: 18,
                fontWeight: 700,
                color: token.colorPrimary,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {siteTitle}
            </span>
          )}
        </div>

        <Button
          type="text"
          size="small"
          icon={<ReloadOutlined />}
          onClick={() => refetch()}
          aria-label="刷新菜单"
          title="刷新菜单"
          style={{ color: token.colorTextSecondary, marginRight: 4 }}
        />
        <Button
          type="text"
          size="small"
          icon={<ClearOutlined />}
          onClick={() => {
            // ★ 2026-08-19 终极排查：清空 localStorage（含 web3d_api_base）+ 重载
            //   当用户之前误填过旧后端 IP（不是 localhost:8000）时，
            //   axios 会请求到那个旧后端，那里的菜单只有 8 根 → 侧边栏只显示 8 根
            try { localStorage.clear(); } catch { /* ignore */ }
            window.location.reload();
          }}
          aria-label="清缓存重载"
          title="清缓存重载（解决 8根/10根 不一致）"
          style={{ color: token.colorTextSecondary, marginRight: 4 }}
        />
        <Button
          type="text"
          size="small"
          icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          onClick={toggleCollapsed}
          aria-label={collapsed ? '展开菜单' : '收起菜单'}
          title={collapsed ? '展开菜单' : '收起菜单'}
          style={{ color: token.colorTextSecondary }}
        />
      </div>

      {/* 菜单区域：仅保留统一顶部内边，无其他装饰 */}
      <div style={{ paddingTop: 12 }}>
        {loading ? (
          <div style={{ padding: 24, textAlign: 'center' }}>
            <Spin size="small" />
          </div>
        ) : error ? (
          <div
            style={{
              padding: '12px 16px',
              color: token.colorError,
              fontSize: 12,
            }}
          >
            菜单加载失败
          </div>
        ) : (
          <Menu
            theme={mode === 'dark' ? 'dark' : 'light'}
            mode="inline"
            selectedKeys={selectedKeys}
            items={menuItems as ItemType<MenuItemType>[]}
            onClick={({ key }) => {
              if (key) navigate(String(key));
            }}
          />
        )}
      </div>
    </Sider>
  );
};

// 保留原 resolveIcon 的兼容导出，便于旧代码引用
export { resolveIcon };
