/**
 * CommandRegistry —— 把命令清单转成 MCP 兼容的 tool 定义（调度层 ↔ 执行层桥）
 * LLM 拿到这些 tool 说明书，才能知道"有哪些命令可调、参数怎么填"。
 */
import type { CommandBus } from '../command-bus/CommandBus';
import type { CommandHandler, ToolDefinition } from '../command-bus/types';

export class CommandRegistry {
  private bus: CommandBus;

  constructor(bus: CommandBus) {
    this.bus = bus;
  }

  /** 单条命令 → MCP tool 定义 */
  toToolDef(handler: CommandHandler): ToolDefinition {
    return {
      name: handler.type,
      description: handler.description,
      inputSchema: handler.inputSchema,
    };
  }

  /** 全部已注册命令 → tool 列表（喂给 LLM） */
  allTools(): ToolDefinition[] {
    return this.bus.listHandlers().map((h) => this.toToolDef(h));
  }
}
