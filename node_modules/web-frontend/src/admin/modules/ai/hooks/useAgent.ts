/**
 * useAgent —— Agent 执行 hook（组件化：页面不感知底座组装细节）
 * ------------------------------------------------------------------
 * 模式（§16 可移植 ACS）：
 *   createAgentSystem({ host: web3dHost, plugins: [resourcePlugin], provider })
 *   → AI 经命令总线调用 resource.exec / apiCall / sdkCall → Host 网关 → 后端沙箱执行
 * 模型（UI-3）：
 *   - 不传 modelConfigId → DeepSeekProvider（系统默认，Key 留服务端）
 *   - 传 modelConfigId → ModelConfigProvider（自建模型，后端加密 Key，走 /llm/models/{id}/chat）
 * 上下文（UI-4）：context 键（system/data/code）→ 定制 system prompt（contextPrompts）
 * 暴露：running / ready / progress / logs / run / clearLogs
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createAgentSystem, DeepSeekProvider, resourcePlugin, web3dHost } from '@/agent';
import type { AgentSystem } from '@/agent/system';
import { ModelConfigProvider } from '../services/ModelConfigProvider';
import { promptForContext } from '../services/contextPrompts';
import type { ExecLogItem, ProgressItem } from '../types';

export interface UseAgentResult {
  running: boolean;
  ready: boolean;
  progress: ProgressItem[];
  logs: ExecLogItem[];
  run: (text: string, opts?: { onToken?: (delta: string) => void }) => Promise<string>;
  /** 中断当前执行（AbortController，商业级「停止生成」） */
  stop: () => void;
  clearLogs: () => void;
}

/** 根据工具名猜测类型标签 */
function guessCategory(name: string): ExecLogItem['category'] {
  if (name.includes('exec')) return 'CLI';
  if (name.includes('api')) return 'API';
  if (name.includes('sdk')) return 'SDK';
  return '命令';
}

const LOG_PREVIEW_LEN = 120;

export function useAgent(modelConfigId?: string, context?: string): UseAgentResult {
  const [system, setSystem] = useState<AgentSystem | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressItem[]>([]);
  const [logs, setLogs] = useState<ExecLogItem[]>([]);
  // 当前执行的 AbortController（停止用）
  const abortRef = useRef<AbortController | null>(null);
  // 最近一次工具调用的名称（P1 修复：不再用 lastKey.split('-') 反解）
  const lastCallNameRef = useRef<string>('command');

  // 初始化可移植系统（模型/上下文切换时重建；卸载后不再 setState）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const provider = modelConfigId ? new ModelConfigProvider(modelConfigId) : new DeepSeekProvider();
        const s = await createAgentSystem({
          host: web3dHost,
          plugins: [resourcePlugin],
          provider,
          systemPrompt: promptForContext(context ?? 'system'),
        });
        if (alive) setSystem(s);
      } catch {
        /* 初始化失败：ready=false，UI 提示 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [modelConfigId, context]);

  const run = useCallback(
    async (text: string, opts?: { onToken?: (delta: string) => void }): Promise<string> => {
      if (!system) return '系统初始化中，请稍候…';
      // 每个 run 一个独立 AbortController（P0：effect 必须 return 清理 abort，防「面板关了还在跑」）
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setProgress([]);
      try {
        const finalText = await system.agent.run(
          text,
          { actor: 'ai' },
          8,
          {
            onToken: opts?.onToken,
            onTool: (call) => {
              lastCallNameRef.current = call.name;
              const key = `p-${Date.now()}-${call.name}`;
              setProgress((prev) => [
                ...prev,
                { key, category: guessCategory(call.name), name: call.name, status: 'running', startedAt: Date.now() },
              ]);
            },
            onResult: (res) => {
              const name = lastCallNameRef.current;
              // 更新进度：最后一项 → 成功/失败
              setProgress((prev) => {
                if (!prev.length) return prev;
                const next = [...prev];
                next[next.length - 1] = { ...next[next.length - 1], status: res.ok ? 'success' : 'failed' };
                return next;
              });
              // 追加执行日志
              setLogs((prev) => {
                const item: ExecLogItem = {
                  id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  category: guessCategory(name),
                  name,
                  intent: '意图识别',
                  status: res.ok ? 'success' : 'failed',
                  startedAt: Date.now(),
                  durationMs: 0,
                  request: '',
                  response: res.ok ? preview(JSON.stringify(res.data)) : res.error || '执行失败',
                  rollbackable: !!res.ok,
                };
                return [item, ...prev].slice(0, 100);
              });
            },
          },
          controller.signal,
        );
        return finalText;
      } finally {
        setRunning(false);
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [system],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setRunning(false);
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  return { running, ready: !!system, progress, logs, run, stop, clearLogs };
}

function preview(s: string): string {
  if (!s) return '';
  return s.length > LOG_PREVIEW_LEN ? `${s.slice(0, LOG_PREVIEW_LEN)}…` : s;
}
