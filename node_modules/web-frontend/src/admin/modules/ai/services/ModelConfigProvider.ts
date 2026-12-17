/**
 * ModelConfigProvider —— 自建模型 Provider（UI-3 模型切换核心）
 * ------------------------------------------------------------------
 * 实现 LLMProvider 接口，调用后端加密模型配置端点：
 *   POST /api/v1/llm/models/{id}/chat          （非流式）
 *   POST /api/v1/llm/models/{id}/chat/stream    （流式 SSE）
 * 后端解密 Key → 复用 LLMClient → OpenAI 兼容返回（content/tool_calls/finish_reason）
 * 前端永不接触 Key（与 §8 防泄露铁律一致）
 */
import type { LLMChatOptions, LLMChatResult, LLMMessage, LLMProvider } from '@/agent/llm/types';
import type { ToolDefinition } from '@/agent/command-bus/types';

/** OpenAI Chat Completions 原始 tool_call 形状 */
interface RawToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

export class ModelConfigProvider implements LLMProvider {
  readonly id = 'model-config';

  private configId: string;

  constructor(configId: string) {
    this.configId = configId;
  }

  /**
   * 用箭头函数绑定调用方为 window（ESM 下裸 fetch 引用在
   * `this.fetchImpl(...)` 写法里 receiver 是 Provider 实例，
   * 会被 V8 抛 "Failed to execute 'fetch' on 'Window': Illegal invocation"）。
   */
  private _fetch: typeof fetch = (url, init) => globalThis.fetch(url, init);

  async chat(messages: LLMMessage[], options: LLMChatOptions = {}): Promise<LLMChatResult> {
    const tools = options.tools?.map((t: ToolDefinition) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));

    const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') || '' : '';
    const isStream = typeof options.onToken === 'function';
    const url = isStream
      ? `/api/v1/llm/models/${this.configId}/chat/stream`
      : `/api/v1/llm/models/${this.configId}/chat`;

    const res = await this._fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      // ★ P0 修复（v0.2.20）：内部简化形 tool_calls 转 OpenAI 标准形，
      //   否则 LLM 厂商 Pydantic 校验炸（与 DeepSeekProvider 同因）
      body: JSON.stringify({
        messages: messages.map(toOpenAIMessage),
        tools,
        temperature: options.temperature,
      }),
      signal: options.signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`模型调用失败 ${res.status}: ${text.slice(0, 200)}`);
    }

    if (isStream) {
      const { content, tool_calls } = await this._readStream(res, options.onToken);
      return {
        message: {
          role: 'assistant',
          content,
          tool_calls: tool_calls.map((tc) => ({
            id: tc.id || `${tc.function?.name}-${Math.random()}`,
            name: tc.function?.name || '',
            arguments: safeParse(tc.function?.arguments),
          })),
        },
        raw: { streamed: true, content },
      };
    }

    const json = await res.json();
    const tool_calls: LLMChatResult['message']['tool_calls'] = (json.tool_calls || []).map(
      (tc: RawToolCall) => ({
        id: tc.id || `${tc.function?.name}-${Math.random()}`,
        name: tc.function?.name || '',
        arguments: safeParse(tc.function?.arguments),
      }),
    );

    return {
      message: { role: 'assistant', content: json.content || '', tool_calls },
      raw: json,
    };
  }

  /** 解析 SSE 流（data: {...} 行），逐 delta 回调 onToken，返回 {完整内容, 重建的 tool_calls} */
  private async _readStream(res: Response, onToken?: (d: string) => void): Promise<{ content: string; tool_calls: RawToolCall[] }> {
    const reader = res.body?.getReader();
    if (!reader) return { content: '', tool_calls: [] };
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    const toolCalls: RawToolCall[] = [];
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          if (Array.isArray(json.tool_calls)) {
            toolCalls.push(...(json.tool_calls as RawToolCall[]));
            continue;
          }
          const delta = json.content ?? json.choices?.[0]?.delta?.content ?? '';
          if (delta && onToken) onToken(delta);
          full += delta;
        } catch {
          /* 忽略非 JSON 心跳行 */
        }
      }
    }
    return { content: full, tool_calls: toolCalls };
  }
}

function safeParse(s?: string): Record<string, unknown> {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

/**
 * 内部 LLMMessage（简化形）→ OpenAI Chat Completions 标准形
 * 与 DeepSeekProvider 同套转换（v0.2.20 P0 修复）：
 *   - assistant.tool_calls: {id, type:'function', function:{name, arguments:JSON 字符串}}
 *   - role='tool' 必须带 tool_call_id
 */
function toOpenAIMessage(m: LLMMessage): Record<string, unknown> {
  if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
    return {
      role: 'assistant',
      content: m.content || '',
      tool_calls: m.tool_calls.map((tc) => ({
        id: tc.id,
        type: 'function',
        function: {
          name: tc.name,
          arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments ?? {}),
        },
      })),
    };
  }
  if (m.role === 'tool') {
    return {
      role: 'tool',
      content: m.content,
      tool_call_id: m.tool_call_id || '',
    };
  }
  return { role: m.role, content: m.content };
}
