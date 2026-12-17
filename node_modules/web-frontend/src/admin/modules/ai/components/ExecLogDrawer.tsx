/**
 * ExecLogDrawer —— 执行日志抽屉（参考界面：详情卡 + 状态 + 回退）
 * ------------------------------------------------------------------
 * 数据来自 useAgent.logs（Agent hooks 实时收集，最多 100 条）。
 * 「回退此操作」在 UI-2（AuditStore/undo 接入）后启用，当前占位禁用。
 */
import React from 'react';
import { Drawer, Empty, Tag } from 'antd';
import { ApiOutlined, CodeOutlined, ToolOutlined, UndoOutlined } from '@ant-design/icons';
import type { ExecLogItem } from '../types';

const P = '#4F46E5';
const RED = '#dc2626';

const CATEGORY_ICON: Record<ExecLogItem['category'], React.ReactNode> = {
  CLI: <CodeOutlined />,
  API: <ApiOutlined />,
  SDK: <ToolOutlined />,
  命令: <ToolOutlined />,
};

export interface ExecLogDrawerProps {
  open: boolean;
  onClose: () => void;
  logs: ExecLogItem[];
}

function fmtDuration(ms?: number): string {
  if (!ms) return '—';
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

export const ExecLogDrawer: React.FC<ExecLogDrawerProps> = ({ open, onClose, logs }) => (
  <Drawer
    title={
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: P }}>▤</span> 执行日志详情
      </span>
    }
    width={700}
    open={open}
    onClose={onClose}
    footer={<span style={{ color: '#64748b', fontSize: 12 }}>系统执行记录保留最近 100 条</span>}
  >
    {logs.length === 0 && <Empty description="暂无执行日志，请先发送指令。" />}

    {logs.map((log) => (
      <div key={log.id} style={{ background: '#fff', borderRadius: 8, padding: '12px 16px', marginBottom: 12, border: '1px solid #e2e8f0' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
          <span style={{ fontWeight: 600, fontSize: 14, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: P }}>{CATEGORY_ICON[log.category]}</span> {log.category} · {log.name}
            <span style={{ fontSize: 12, color: '#64748b', background: '#f1f5f9', padding: '2px 8px', borderRadius: 12, fontWeight: 400 }}>{log.intent}</span>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tag color={log.status === 'success' ? 'success' : log.status === 'failed' ? 'error' : 'warning'} style={{ margin: 0 }}>
              {log.status === 'success' ? '成功' : log.status === 'failed' ? '失败' : '阻断'}
            </Tag>
            <span
              style={{ color: RED, fontSize: 12, border: '1px solid #fecaca', background: '#fef2f2', padding: '2px 10px', borderRadius: 4, cursor: log.rollbackable ? 'pointer' : 'not-allowed', opacity: log.rollbackable ? 1 : 0.5 }}
              title={log.rollbackable ? '撤销该操作' : '当前阶段暂不支持回退（UI-2 接入 undo）'}
            >
              <UndoOutlined /> 回退此操作
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', fontSize: 12, color: '#64748b', borderTop: '1px solid #f1f5f9', paddingTop: 6, marginTop: 2 }}>
          <span>开始 {new Date(log.startedAt).toLocaleTimeString()}</span>
          <span style={{ color: '#e2e8f0' }}>|</span>
          <span>耗时 {fmtDuration(log.durationMs)}</span>
          <span style={{ color: '#e2e8f0' }}>|</span>
          <span>状态 {log.status}</span>
        </div>
        {log.response && (
          <div style={{ background: '#f8fafc', borderRadius: 4, padding: '4px 10px', fontFamily: 'monospace', fontSize: 12, color: '#334155', border: '1px solid #e2e8f0', overflowX: 'auto', whiteSpace: 'nowrap', marginTop: 4 }}>
            {log.response}
          </div>
        )}
      </div>
    ))}
  </Drawer>
);
