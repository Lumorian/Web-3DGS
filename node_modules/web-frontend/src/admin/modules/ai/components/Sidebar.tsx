/**
 * Sidebar —— 可折叠左侧栏（设计图：会话历史 + 用户菜单：个人中心/设置/退出登录）
 * ------------------------------------------------------------------
 * 组件化：纯展示 + 回调，不感知数据来源（sessions 由 useChats 注入）
 * 对齐设计图（docs/mage-UI/deepseek_html_20260819_ec82d8.html）：
 *   左下角齿轮 → Dropdown【个人中心 / 设置 / 退出登录】；设置 → 配置中心抽屉
 */
import React from 'react';
import { Avatar, Button, Dropdown, Input, Tooltip } from 'antd';
import {
  DeleteOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
  RobotOutlined,
  SearchOutlined,
  SettingOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { ChatSession } from '../types';

const P = '#4F46E5';
const BORDER = '1px solid #e2e8f0';

export interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  sessions: ChatSession[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onDelete: (id: string) => void;
  /** 设置 → 配置中心抽屉 */
  onOpenSettings: () => void;
  /** 个人中心 */
  onOpenProfile: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  collapsed, onToggle, sessions, activeId, onSelect, onNewChat, onDelete, onOpenSettings, onOpenProfile, onLogout,
}) => {
  const [kw, setKw] = React.useState('');
  const filtered = kw ? sessions.filter((s) => s.title.includes(kw)) : sessions;

  if (collapsed) {
    return (
      <div style={{ width: 48, borderRight: BORDER, background: '#f8fafc', padding: '12px 8px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
        <RobotOutlined style={{ fontSize: 20, color: P }} />
        <Tooltip title="展开侧栏" placement="right"><Button type="text" icon={<MenuUnfoldOutlined />} onClick={onToggle} /></Tooltip>
      </div>
    );
  }

  const userMenu = {
    items: [
      { key: 'profile', icon: <UserOutlined />, label: '个人中心' },
      { key: 'settings', icon: <SettingOutlined />, label: '设置' },
      { type: 'divider' as const },
      { key: 'logout', icon: <LogoutOutlined />, label: '退出登录' },
    ],
    onClick: ({ key }: { key: string }) => {
      if (key === 'profile') onOpenProfile();
      else if (key === 'settings') onOpenSettings();
      else if (key === 'logout') onLogout();
    },
  };

  return (
    <aside style={{ width: 260, flexShrink: 0, borderRight: BORDER, background: '#f8fafc', display: 'flex', flexDirection: 'column', padding: 20, transition: 'all .3s' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 24 }}>
        <RobotOutlined style={{ fontSize: 24, color: P }} />
        <span style={{ fontWeight: 600, fontSize: 16, color: '#0f172a' }}>FA 智能助手</span>
        <Button type="text" size="small" icon={<MenuFoldOutlined />} onClick={onToggle} style={{ marginLeft: 'auto' }} />
      </div>

      <Button type="primary" icon={<PlusOutlined />} block style={{ marginBottom: 20, background: P, borderColor: P }} onClick={onNewChat}>
        开启新对话
      </Button>

      <Input
        prefix={<SearchOutlined style={{ color: '#94a3b8' }} />}
        placeholder="搜索会话历史..."
        allowClear
        value={kw}
        onChange={(e) => setKw(e.target.value)}
        style={{ marginBottom: 16 }}
      />

      <div style={{ flex: 1, overflowY: 'auto', marginBottom: 20 }}>
        {filtered.length === 0 && (
          <div style={{ color: '#94a3b8', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>暂无会话</div>
        )}
        {filtered.map((s) => (
          <div
            key={s.id}
            onClick={() => onSelect(s.id)}
            style={{
              padding: '8px 12px', borderRadius: 6, cursor: 'pointer', marginBottom: 4, fontSize: 14,
              color: s.id === activeId ? P : '#475569', fontWeight: s.id === activeId ? 500 : 400,
              background: s.id === activeId ? '#e0e7ff' : 'transparent', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
              transition: 'all .2s',
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.title}</span>
            <DeleteOutlined
              style={{ opacity: 0.3, color: '#94a3b8' }}
              onClick={(e) => { e.stopPropagation(); onDelete(s.id); }}
              onMouseEnter={(e) => (e.currentTarget.style.opacity = '1')}
              onMouseLeave={(e) => (e.currentTarget.style.opacity = '0.3')}
            />
          </div>
        ))}
      </div>

      <div style={{ borderTop: BORDER, paddingTop: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
        <Avatar size={36} style={{ background: '#cbd5e1', color: '#fff', fontWeight: 700 }} icon={<UserOutlined />} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 500, color: '#0f172a' }}>超级管理员</div>
          <div style={{ fontSize: 12, color: '#22c55e', display: 'flex', alignItems: 'center', gap: 4 }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: '#22c55e', display: 'inline-block' }} /> 在线
          </div>
        </div>
        <Dropdown menu={userMenu} placement="topRight" trigger={['click']}>
          <Button type="text" icon={<SettingOutlined />} />
        </Dropdown>
      </div>
    </aside>
  );
};
