/**
 * ReActAgent —— 调度层核心（大脑 → 工具调用 → 观察 → 再思考）
 * 纯 TS 最小实现，不绑框架；Phase 5 可升级 LangGraph。
 *
 * 流程：把用户 NL 与工具清单发给 LLM → 若返回 tool_calls 则逐条 dispatch →
 * 把执行结果回灌给 LLM → 循环直到 LLM 不再调工具（返回自然语言）或达步数上限。
 */
import type { CommandBus } from '../command-bus/CommandBus';
import type { CommandContext, CommandResult } from '../command-bus/types';
import { CommandRegistry } from '../registry/CommandRegistry';
import type { LLMMessage, LLMProvider, ToolCall } from '../llm/types';

const SYSTEM_PROMPT = `你是一个可视化编辑器智能体。你只能通过调用工具（命令）来操作编辑器，不要编造不存在的工具。
每次只输出需要执行的工具调用；当任务完成时用自然语言回复总结。`;

export interface AgentHooks {
  onThink?: (msg: LLMMessage) => void;
  onTool?: (call: ToolCall) => void;
  onResult?: (res: CommandResult) => void;
  /** 流式 token 增量（商业级体验：逐字输出） */
  onToken?: (delta: string) => void;
}

export class ReActAgent {
  private provider: LLMProvider;
  private bus: CommandBus;
  private hooks: AgentHooks;
  private systemPrompt?: string;

  constructor(
    provider: LLMProvider,
    bus: CommandBus,
    hooks: AgentHooks = {},
    /** 可选：覆盖默认系统提示词（可移植 ACS §16：宿主/上下文可定制，UI-4 上下文选择器用） */
    systemPrompt?: string,
  ) {
    this.provider = provider;
    this.bus = bus;
    this.hooks = hooks;
    this.systemPrompt = systemPrompt;
  }

  async run(
    userInput: string,
    ctx: CommandContext = {},
    maxSteps = 8,
    hooks?: AgentHooks,
    signal?: AbortSignal,
  ): Promise<string> {
    const registry = new CommandRegistry(this.bus);
    const tools = registry.allTools();
    const h = hooks || this.hooks;
    const messages: LLMMessage[] = [
      { role: 'system', content: this.systemPrompt ?? SYSTEM_PROMPT },
      { role: 'user', content: userInput },
    ];

    for (let step = 0; step < maxSteps; step++) {
      const { message } = await this.provider.chat(messages, { tools, onToken: h.onToken, signal });
      messages.push(message);
      h.onThink?.(message);

      // 没有工具调用 → 任务完成，返回自然语言
      if (!message.tool_calls || message.tool_calls.length === 0) {
        return message.content || '已完成。';
      }

// 逐条执行工具调用（调度 → 执行桥）
        for (const tc of message.tool_calls) {
          h.onTool?.(tc);
          const result = await this.bus.dispatch(tc.name, tc.arguments, { ...ctx, actor: 'ai' });
          h.onResult?.(result);
          // ★ P0 修复（v0.2.20）：OpenAI 协议要求 role='tool' 消息必须带 tool_call_id
          //   关联到 assistant 的 tool_call.id；之前漏掉导致百炼兼容模式第二轮 Pydantic
          //   校验报 "tool_calls.0.function Field required"，整轮 tool 循环炸裂，
          //   表面看是「CLI · resource.exec 失败」，实际是 LLM 回灌被拒。
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: JSON.stringify({ tool: tc.name, ok: result.ok, data: result.data, error: result.error }),
          });
        }
    }
    return '已达到最大步数上限，任务可能未完成。';
  }
}
