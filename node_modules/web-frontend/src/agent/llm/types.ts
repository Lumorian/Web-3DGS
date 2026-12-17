/**
 * LLM Provider 抽象（大脑层，可换 DeepSeek/混元/Qwen）
 * 统一不同厂商的 function-calling 与消息格式差异。
 */
import type { ToolDefinition } from '../command-bus/types';

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Assistant 消息携带的 tool 调度（内部简化形 {id,name,arguments}；Provider 出口转 OpenAI 标准形） */
  tool_calls?: ToolCall[];
  /** Tool 消息关联的 tool_call.id（OpenAI 协议要求；Provider 出口透传） */
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LLMChatOptions {
  tools?: ToolDefinition[];
  signal?: AbortSignal;
  /** 采样温度（0~2，越低越确定）；下游 Provider 透传给模型网关 */
  temperature?: number;
  /** 流式输出：传入即启用流式，每收到一个 token 增量回调（商业级体验必需） */
  onToken?: (delta: string) => void;
}

export interface LLMChatResult {
  message: LLMMessage;
  raw?: unknown;
}

export interface LLMProvider {
  id: string;
  /** 一次对话补全；若模型决定调工具，message.tool_calls 非空 */
  chat(messages: LLMMessage[], options?: LLMChatOptions): Promise<LLMChatResult>;
}
