/**
 * ChatArea —— 聊天区（欢迎页 / 消息气泡列表）
 * ------------------------------------------------------------------
 * 参考界面：欢迎页（logo+标题+描述）或消息列表（user 右侧紫、ai 左侧灰）。
 * 助手消息用 Markdown 渲染；每条助手气泡带 复制 / 重试（/停止生成）操作。
 */
import React from 'react';
import { CommentOutlined, CopyOutlined, ReloadOutlined, PauseOutlined } from '@ant-design/icons';
import type { ChatTurn } from '../types';
import { MarkdownMessage } from './MarkdownMessage';

const P = '#4F46E5';

export interface ChatAreaProps {
  turns: ChatTurn[];
  running: boolean;
  /** 停止当前生成 */
  onStop: () => void;
  /** 用最近一次用户消息重试 */
  onRetry: () => void;
}

function fmtTime(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}

export const ChatArea: React.FC<ChatAreaProps> = ({ turns, running, onStop, onRetry }) => {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' });
  }, [turns, running]);

  if (turns.length === 0) {
    return (
      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ width: 64, height: 64, borderRadius: 32, background: '#eef2ff', color: P, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28, marginBottom: 16 }}>
          <CommentOutlined />
        </div>
        <h1 style={{ fontSize: 28, fontWeight: 600, marginBottom: 8, background: 'linear-gradient(135deg,#4F46E5,#7c3aed)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          智能助手
        </h1>
        <p style={{ color: '#64748b', fontSize: 15 }}>我是您的专属 AI 助手，可以帮您回答问题、调用系统工具和执行任务。</p>
      </div>
    );
  }

  return (
    <div ref={ref} style={{ flex: 1, overflowY: 'auto', padding: '20px 40px' }}>
      <div style={{ maxWidth: 720, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
        {turns.map((t, i) => (
          <div key={t.id ?? i} style={{ display: 'flex', flexDirection: 'column', alignItems: t.role === 'user' ? 'flex-end' : 'flex-start', gap: 4 }}>
            <div
              style={{
                maxWidth: '85%',
                padding: '10px 14px',
                borderRadius: 12,
                fontSize: 14,
                lineHeight: 1.6,
                background: t.role === 'user' ? P : t.role === 'tool' ? '#f0fdf4' : '#fff',
                color: t.role === 'user' ? '#fff' : '#334155',
                border: t.role === 'assistant' ? '1px solid #e2e8f0' : t.role === 'tool' ? '1px solid #bbf7d0' : 'none',
                borderBottomRightRadius: t.role === 'user' ? 4 : 12,
                borderBottomLeftRadius: t.role === 'user' ? 12 : 4,
                whiteSpace: 'pre-wrap',
              }}
            >
              {t.role === 'tool' && <span style={{ opacity: 0.6, fontSize: 11 }}>⚙ </span>}
              {t.role === 'assistant' ? <MarkdownMessage content={t.text} /> : t.text}
            </div>

            {/* 助手气泡操作条：复制 / 重试 / 停止 */}
            {t.role === 'assistant' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingLeft: 2 }}>
                <span style={{ fontSize: 12, color: '#94a3b8' }}>{fmtTime(t.createdAt)}</span>
                <button
                  onClick={() => navigator.clipboard?.writeText(t.text)}
                  style={actionBtn}
                  title="复制"
                >
                  <CopyOutlined /> 复制
                </button>
                {t.pending && running ? (
                  <button onClick={onStop} style={{ ...actionBtn, color: '#ef4444' }} title="停止生成">
                    <PauseOutlined /> 停止
                  </button>
                ) : (
                  <button onClick={onRetry} style={actionBtn} title="重试">
                    <ReloadOutlined /> 重试
                  </button>
                )}
                {t.error && <span style={{ fontSize: 12, color: '#ef4444' }}>执行失败</span>}
              </div>
            )}
          </div>
        ))}
        {running && !turns.some((t) => t.pending) && (
          <div style={{ color: '#94a3b8', fontSize: 12 }}>🤔 思考 / 执行中…</div>
        )}
      </div>
    </div>
  );
};

const actionBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 4,
  fontSize: 12,
  color: '#64748b',
  background: 'transparent',
  border: 'none',
  cursor: 'pointer',
  padding: '2px 4px',
};
