/**
 * DeepSeekProvider —— 真实接入 DeepSeek Chat Completions（含 function calling）
 * 通过后端代理调用（见规范 §8 LLM 代理），浏览器不持 Key。
 *
 * 混元 / Qwen 实现同一 LLMProvider 接口即可热切换（Phase 4 补）。
 */
import type { LLMChatOptions, LLMChatResult, LLMMessage, LLMProvider } from './types';
import type { ToolDefinition } from '../command-bus/types';

/** OpenAI Chat Completions 原始 tool_call 形状（避免 any 滥用，P1 修复） */
interface RawToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

export interface DeepSeekProviderConfig {
  baseUrl?: string;
  model?: string;
  apiKey?: string; // 仅服务端注入；前端走代理时可为空
  /** 测试注入：自定义 fetch 实现（默认 globalThis.fetch） */
  fetchImpl?: typeof fetch;
}

export class DeepSeekProvider implements LLMProvider {
  readonly id = 'deepseek';
  private baseUrl: string;
  private model: string;
  private apiKey?: string;
  /** 可注入 fetch（单元测试用）；默认真实 fetch 并绑定 window 调用方 */
  private _fetch: typeof fetch;

  constructor(cfg: DeepSeekProviderConfig = {}) {
    // 后端真实路由：/api/v1/llm/deepseek（agent 网关）；v1 必须保留（Vite proxy 不重写）
    this.baseUrl = cfg.baseUrl || '/api/v1/llm/deepseek';
    // 官方 DeepSeek 模型（参考 https://api-docs.deepseek.com/zh-cn/）：
    // - deepseek-v4-pro：深度推理，效果最强
    // - deepseek-v4-flash：轻量快速，工具循环首选
    this.model = cfg.model || 'deepseek-v4-flash';
    this.apiKey = cfg.apiKey;
    // ★ P0 修复（v0.2.20）：接受 fetchImpl 注入（原测试传了 fetchImpl 但不生效，
    //   导致 vitest 真去 DNS 解析 'http://test' 报 ENOTFOUND，测试一直红）
    this._fetch = cfg.fetchImpl || ((url, init) => globalThis.fetch(url, init));
  }

  private _headers(): Record<string, string> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    } else {
      // 走后端代理时，从 localStorage 拿 access_token（避免 401）
      const token = typeof localStorage !== 'undefined' ? localStorage.getItem('access_token') || '' : '';
      if (token) headers['Authorization'] = `Bearer ${token}`;
    }
    return headers;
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

  async chat(messages: LLMMessage[], options: LLMChatOptions = {}): Promise<LLMChatResult> {
    const tools = options.tools?.map((t: ToolDefinition) => ({
      type: 'function',
      function: { name: t.name, description: t.description, parameters: t.inputSchema },
    }));

    // ★ P0 修复（v0.2.20）：内部 LLMMessage 用简化形 {id, name, arguments(dict)}；
    //   OpenAI / 百炼兼容模式要求 assistant.tool_calls 必须为标准形
    //   {id, type:'function', function:{name, arguments: JSON 字符串}}。
    //   arguments 必须是 JSON 字符串而非 dict，否则 Pydantic 校验报
    //   「tool_calls.0.function Field required [type=missing]」整轮回灌失败；
    //   role='tool' 消息需透传 tool_call_id（ReActAgent 注入），否则第二轮同样炸。
    const body: Record<string, unknown> = {
      model: this.model,
      messages: messages.map(toOpenAIMessage),
      ...(tools ? { tools, tool_choice: 'auto' } : {}),
    };

    const headers = this._headers();
    const isStream = typeof options.onToken === 'function';

    // 流式：走 /stream 端点（后端 SSE）；非流式：走普通 /chat
    const url = isStream ? `${this.baseUrl}/stream` : this.baseUrl;
    const res = await this._fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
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
    const choice = json.choices?.[0];
    const msg = choice?.message || {};

    const tool_calls: LLMChatResult['message']['tool_calls'] = (msg.tool_calls || []).map(
      (tc: RawToolCall) => ({
        id: tc.id || `${tc.function?.name}-${Math.random()}`,
        name: tc.function?.name || '',
        arguments: safeParse(tc.function?.arguments),
      }),
    );

    return {
      message: { role: 'assistant', content: msg.content || '', tool_calls },
      raw: json,
    };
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
 * 将内部 LLMMessage（简化形）转换为 OpenAI Chat Completions 标准形：
 *   - assistant.tool_calls: {id,type:'function',function:{name,arguments: JSON 字符串}}
 *   - role='tool' 必须带 tool_call_id（ReActAgent 已注入，透传）
 *   - 其它消息保持 role+content
 * ★ P0 修复（v0.2.20）：缺失此转换时，百炼兼容模式 Pydantic 报
 *   「tool_calls.0.function Field required」整轮 tool 循环炸裂。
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
          // arguments 必须是 JSON 字符串（内部简化形是 dict），避免 dict 形式被 Pydantic 当成缺字段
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
