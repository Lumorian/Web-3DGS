import React from 'react';
import { theme } from 'antd';

export interface FullscreenContentProps {
  children: React.ReactNode;
  collapsed: boolean;
}

/**
 * 全屏内容容器
 * 用于引擎页、TwinViewer、数字联动编辑器等需要铺满可视区域的场景。
 * 注意：必须用 div 而非 antd Layout.Content，避免 Layout 默认 padding/margin 干扰。
 * zIndex 必须高于 AdminHeader/AdminSider（antd Layout 默认 10）。
 */
export const FullscreenContent: React.FC<FullscreenContentProps> = ({
  children,
  collapsed,
}) => {
  const { token } = theme.useToken();
  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        left: collapsed ? 80 : 240,
        right: 0,
        bottom: 0,
        zIndex: 100,
        margin: 0,
        padding: 0,
        overflow: 'hidden',
        transition: 'left 0.2s',
        background: token.colorBgLayout,
      }}
    >
      {children}
    </div>
  );
};
