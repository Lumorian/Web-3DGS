/**
 * InputArea —— 底部输入区（上下文选择器 + 附件 + 输入 + 发送）
 * ------------------------------------------------------------------
 * 设计图：上下文下拉（系统默认/数据分析库/代码生成库/文档问答库）+ 快捷键提示
 * 上下文选项统一引用 CONTEXT_OPTIONS（contextPrompts.ts，避免重复定义）
 */
import React from 'react';
import { Button, Dropdown, Input, Tooltip } from 'antd';
import { PaperClipOutlined, SendOutlined, PauseOutlined } from '@ant-design/icons';
import { CONTEXT_OPTIONS } from '../services/contextPrompts';

const P = '#4F46E5';

export interface InputAreaProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  context: string;
  onContextChange: (key: string) => void;
}

export const InputArea: React.FC<InputAreaProps> = ({ value, onChange, onSend, onStop, running, context, onContextChange }) => {
  const active = CONTEXT_OPTIONS.find((c) => c.key === context)?.label ?? '系统默认';
  const menu = {
    items: CONTEXT_OPTIONS.map((c) => ({ key: c.key, label: c.label })),
    onClick: ({ key }: { key: string }) => onContextChange(key),
  };

  return (
    <div style={{ padding: '0 40px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ width: '100%', maxWidth: 720, background: '#fff', border: `1px solid ${value ? P : '#e2e8f0'}`, borderRadius: 16, padding: '12px 16px', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.05)', transition: 'all .2s' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Dropdown menu={menu} trigger={['click']}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px 6px 8px', borderRadius: 6, background: '#f1f5f9', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              ▦ {active} <span style={{ fontSize: 10 }}>▼</span>
            </span>
          </Dropdown>

          <Input.TextArea
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onPressEnter={(e) => {
              if (!e.shiftKey) {
                e.preventDefault();
                if (value.trim() && !running) onSend();
              }
            }}
            placeholder="例如：帮我切换到大屏 2026 年报表..."
            autoSize={{ minRows: 1, maxRows: 5 }}
            variant="borderless"
            style={{ flex: 1, fontSize: 14, padding: '8px 0' }}
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Tooltip title="附件（即将支持）">
              <Button type="text" icon={<PaperClipOutlined />} disabled />
            </Tooltip>
            {running ? (
              <Button
                type="primary"
                shape="circle"
                icon={<PauseOutlined />}
                onClick={onStop}
                style={{ background: '#ef4444', borderColor: '#ef4444' }}
              />
            ) : (
              <Button
                type="primary"
                shape="circle"
                icon={<SendOutlined />}
                disabled={!value.trim()}
                onClick={onSend}
                style={{ background: P, borderColor: P }}
              />
            )}
          </div>
        </div>
      </div>
      <div style={{ marginTop: 8, fontSize: 12, color: '#94a3b8' }}>
        按 <b>Enter</b> 发送消息，<b>Shift + Enter</b> 换行
      </div>
    </div>
  );
};
