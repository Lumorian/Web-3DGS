/**
 * 命令总线核心类型（editor-agnostic）
 * 这是整个 AI Agent 底座的"执行层"契约，不依赖任何具体编辑器。
 */

export type CommandRisk = 'read' | 'write' | 'destructive';

export type CommandActor = 'user' | 'ai' | 'system' | 'mcp';

export interface CommandContext {
  userId?: string;
  scope?: string[]; // 权限范围，如 ['annotation:write']
  dryRun?: boolean; // 仅校验不执行
  confirmed?: boolean; // destructive 操作需显式确认
  actor?: CommandActor;
}

export interface CommandResult<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
  risk?: CommandRisk;
}

export interface CommandEvent {
  type: string;
  payload: unknown;
  result: CommandResult;
  timestamp: number;
  actor: CommandActor;
  risk: CommandRisk;
}

/**
 * 一个原子命令的handler。
 * - inputSchema: JSON Schema（用于 LLM Tool 说明书 + 校验）
 * - execute: 真正执行（改编辑器状态）
 * - inverse: 逆操作（用于 undo）；若不提供则该命令不可撤销
 */
export interface CommandHandler {
  type: string;
  risk: CommandRisk;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (payload: any, ctx: CommandContext) => Promise<CommandResult> | CommandResult;
  inverse?: (payload: any, ctx: CommandContext) => Promise<void> | void;
}

export type CommandListener = (ev: CommandEvent) => void;

/** MCP 兼容的 tool 定义（LLM 说明书） */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
