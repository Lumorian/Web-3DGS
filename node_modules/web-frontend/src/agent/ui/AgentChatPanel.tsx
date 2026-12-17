/**
 * AgentChatPanel —— L4 自然语言交互框（宿主无关 UI，可移植 ACS §16.5）
 * ------------------------------------------------------------------
 * 两种使用模式：
 *  1.【可移植模式·推荐】传入 createAgentSystem 返回的 system：
 *       const system = await createAgentSystem({ host, plugins, provider });
 *       <AgentChatPanel system={system} />
 *     驱动宿主无关：system 里已含插件命令/宿主网关，UI 不依赖任何业务。
 *  2.【兼容模式】传入 handlers + 内部自动组装底座（旧 demo 用法）。
 *
 * 用户自然语言 → ReActAgent → 命令总线（插件命令）→ 回显结果。
 */
import { useCallback, useRef, useState } from 'react';
import { createAgentBase, DeepSeekProvider } from '../index';
import type { CommandHandler } from '../command-bus/types';
import type { AgentHooks } from '../agent/ReActAgent';
import type { AgentSystem } from '../system';

export interface ChatTurn {
  role: 'user' | 'assistant' | 'tool';
  text: string;
  toolName?: string;
}

export interface AgentChatPanelProps {
  /** 可移植模式（推荐）：createAgentSystem 返回的完整系统 */
  system?: AgentSystem;
  /** 兼容模式：命令处理器集合（未传 system 时自动组装底座） */
  handlers?: CommandHandler[];
  /** 面板标题 */
  title?: string;
  /** 占位示例 */
  placeholder?: string;
}

type RunAgent = { run(text: string, ctx: unknown, maxSteps?: number, hooks?: AgentHooks): Promise<string> };

export function AgentChatPanel({
  system,
  handlers = [],
  title = '🤖 AI 智能体',
  placeholder = '用自然语言告诉它要做什么，例如：列出当前目录',
}: AgentChatPanelProps) {
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const baseRef = useRef<{ agent: RunAgent } | null>(null);

  const ensureBase = useCallback(() => {
    if (!baseRef.current) {
      // 可移植模式优先；否则兼容模式自动组装
      baseRef.current = system
        ? (system as { agent: RunAgent })
        : createAgentBase({ handlers, provider: new DeepSeekProvider() });
    }
    return baseRef.current!;
  }, [system, handlers]);

  const pushTurn = useCallback((t: ChatTurn) => {
    setTurns((prev) => [...prev, t]);
  }, []);

  const send = useCallback(async () => {
    const text = input.trim();
    if (!text || running) return;
    setInput('');
    pushTurn({ role: 'user', text });
    setRunning(true);

    const base = ensureBase();
    const hooks: AgentHooks = {
      onTool: (call) =>
        pushTurn({ role: 'tool', text: `调用 ${call.name}`, toolName: call.name }),
      onResult: (res) =>
        pushTurn({
          role: 'tool',
          text: res.ok ? `✓ ${callPreview(res)}` : `✗ ${res.error || '执行失败'}`,
        }),
    };

    try {
      const finalText = await base.agent.run(text, { actor: 'ai' }, 8, hooks as any);
      pushTurn({ role: 'assistant', text: finalText });
    } catch (e: any) {
      pushTurn({ role: 'assistant', text: `⚠️ 调用失败：${e?.message || e}` });
    } finally {
      setRunning(false);
    }
  }, [input, running, ensureBase, pushTurn]);

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100%',
      background: 'rgba(15,20,35,0.95)', color: '#e2e8f0',
      fontFamily: 'system-ui, sans-serif', fontSize: '13px',
    }}>
      <div style={{
        padding: '10px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)',
        fontWeight: 600, fontSize: '14px',
      }}>
        {title}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        {turns.length === 0 && (
          <div style={{ color: 'rgba(255,255,255,0.4)', fontSize: '12px' }}>
            试着对我说点什么。指令会经「大脑(DeepSeek) → 命令总线 → 插件能力」执行。
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} style={{
            alignSelf: t.role === 'user' ? 'flex-end' : 'flex-start',
            maxWidth: '88%',
            padding: '8px 12px', borderRadius: '12px',
            background: t.role === 'user'
              ? 'rgba(102,126,234,0.25)'
              : t.role === 'tool'
                ? 'rgba(34,197,94,0.12)'
                : 'rgba(255,255,255,0.06)',
            border: t.role === 'tool' ? '1px solid rgba(34,197,94,0.25)' : 'none',
            whiteSpace: 'pre-wrap', lineHeight: 1.5,
          }}>
            {t.role === 'tool' && <span style={{ opacity: 0.7, fontSize: '11px' }}>⚙ </span>}
            {t.text}
          </div>
        ))}
        {running && (
          <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: '12px' }}>🤔 思考 / 执行中…</div>
        )}
      </div>

      <div style={{ display: 'flex', gap: '8px', padding: '10px 12px', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <input
          value={input}
          placeholder={placeholder}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
          style={{
            flex: 1, padding: '8px 12px', borderRadius: '18px', border: '1px solid rgba(255,255,255,0.15)',
            background: 'rgba(0,0,0,0.3)', color: '#fff', outline: 'none', fontSize: '13px',
          }}
        />
        <button
          onClick={send}
          disabled={running}
          style={{
            padding: '8px 18px', borderRadius: '18px', border: 'none', cursor: running ? 'default' : 'pointer',
            background: running ? 'rgba(102,126,234,0.4)' : 'rgba(102,126,234,0.9)', color: '#fff', fontSize: '13px',
          }}
        >
          发送
        </button>
      </div>
    </div>
  );
}

function callPreview(res: { data?: unknown }): string {
  try {
    const s = JSON.stringify(res.data);
    return s.length > 80 ? s.slice(0, 80) + '…' : s;
  } catch {
    return '';
  }
}
