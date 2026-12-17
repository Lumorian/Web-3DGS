/**
 * ProgressPanel —— 当前执行进度面板（参考界面：CLI/API/SDK 实时状态）
 * ------------------------------------------------------------------
 * 数据由 useAgent 通过 Agent hooks 实时收集（onTool → running，onResult → success/failed）
 */
import React from 'react';
import {
  ApiOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CodeOutlined,
  LoadingOutlined,
  ToolOutlined,
} from '@ant-design/icons';
import type { ProgressItem } from '../types';

const P = '#4F46E5';
const GREEN = '#22c55e';
const RED = '#dc2626';

const CATEGORY_ICON: Record<ProgressItem['category'], React.ReactNode> = {
  CLI: <CodeOutlined />,
  API: <ApiOutlined />,
  SDK: <ToolOutlined />,
  命令: <ToolOutlined />,
};

export interface ProgressPanelProps {
  items: ProgressItem[];
}

export const ProgressPanel: React.FC<ProgressPanelProps> = ({ items }) => (
  <div style={{ width: '100%', maxWidth: 720, margin: '0 auto 12px', background: '#fff', border: '1px solid #f1f5f9', borderRadius: 12, padding: 16, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: 8, marginBottom: 12 }}>
      <span style={{ fontSize: 13, fontWeight: 500, color: '#334155', display: 'flex', alignItems: 'center', gap: 6 }}>
        <span style={{ color: P }}>▤</span> 当前执行进度
      </span>
      <span style={{ fontSize: 12, color: '#94a3b8' }}>详情请查看右上角「执行日志」</span>
    </div>

    {items.length === 0 && <div style={{ color: '#94a3b8', fontSize: 13, padding: '8px 0' }}>暂无执行任务</div>}

    {items.map((it, i) => (
      <div key={`${it.key}-${i}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', borderBottom: i < items.length - 1 ? '1px solid #f1f5f9' : 'none' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ color: it.status === 'running' ? P : GREEN, fontSize: 15 }}>{CATEGORY_ICON[it.category]}</span>
          <span style={{ fontSize: 14, color: '#334155' }}>
            {it.category} · {it.name}
          </span>
          {it.intent && <span style={{ fontSize: 12, color: '#64748b', background: '#f1f5f9', padding: '2px 8px', borderRadius: 12 }}>{it.intent}</span>}
        </div>
        <span style={{ fontSize: 13, fontWeight: 500, color: it.status === 'success' ? GREEN : it.status === 'failed' ? RED : P, display: 'flex', alignItems: 'center', gap: 4 }}>
          {it.status === 'success' && <CheckCircleFilled />}
          {it.status === 'failed' && <CloseCircleFilled />}
          {it.status === 'running' && <LoadingOutlined />}
          {it.status === 'success' ? '成功' : it.status === 'failed' ? '失败' : '执行中'}
        </span>
      </div>
    ))}
  </div>
);
