/**
 * TopNav —— 顶部导航（折叠按钮 + 标题 + 模型切换 + 执行日志 + 连接状态）
 * ------------------------------------------------------------------
 * 纯展示组件：连接状态 / 模型列表由父级注入；模型标签可点击切换（UI-3）
 */
import React from 'react';
import { Button, Dropdown, Tag, Tooltip } from 'antd';
import { ApartmentOutlined, MenuFoldOutlined, MenuUnfoldOutlined, RobotOutlined } from '@ant-design/icons';
import type { ModelConfig } from '../types';

const P = '#4F46E5';

export interface TopNavProps {
  collapsed: boolean;
  onToggle: () => void;
  onOpenLogs: () => void;
  /** 连接状态（探活 /api/v1/llm/deepseek） */
  connected: boolean;
  checking: boolean;
  /** 模型列表（系统默认 + 自建） */
  models?: ModelConfig[];
  selectedModelId?: string;
  onSelectModel?: (id: string) => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  collapsed, onToggle, onOpenLogs, connected, checking,
  models = [], selectedModelId = '', onSelectModel,
}) => {
  const currentModel = selectedModelId
    ? models.find((m) => m.id === selectedModelId)?.name ?? '自定义模型'
    : '系统默认';

  const modelMenu = {
    items: [
      { key: '', label: '系统默认', icon: <RobotOutlined /> },
      ...models.map((m) => ({ key: m.id, label: `${m.name}（${m.model_id}）` })),
    ],
    onClick: ({ key }: { key: string }) => onSelectModel?.(key),
  };

  return (
    <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 24px', borderBottom: '1px solid #f1f5f9', flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <Button type="text" icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />} onClick={onToggle} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500, fontSize: 16 }}>
          <RobotOutlined style={{ color: P }} /> AI 智能助手
        </div>
        {onSelectModel ? (
          <Dropdown menu={modelMenu} trigger={['click']}>
            <Tag color="purple" style={{ marginLeft: 4, cursor: 'pointer' }}>🧠 {currentModel} ▾</Tag>
          </Dropdown>
        ) : (
          <Tag color="purple" style={{ marginLeft: 4 }}>{currentModel}</Tag>
        )}
      </div>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <Button icon={<ApartmentOutlined />} onClick={onOpenLogs} style={{ borderColor: '#c7d2fe', color: P, background: '#eef2ff' }}>
          执行日志
        </Button>
        <Tooltip title={connected ? 'LLM 代理已连接' : 'LLM 代理未连接/未配置'}>
          <Tag
            icon={checking ? <span style={{ fontSize: 10 }}>⏳</span> : undefined}
            color={checking ? 'default' : connected ? 'success' : 'error'}
            style={{ borderRadius: 16, padding: '3px 12px', cursor: 'default' }}
          >
            {checking ? '检测中' : connected ? '已连接' : '未连接'}
          </Tag>
        </Tooltip>
      </div>
    </header>
  );
};
