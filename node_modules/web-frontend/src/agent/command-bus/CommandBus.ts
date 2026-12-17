/**
 * CommandBus —— AI Agent 底座的"执行层"核心。
 *
 * 设计要点（对应规范 v0.2 原则 1/6/7）：
 *  - 唯一入口：UI 按钮 / AI / 脚本 / MCP 都是平等调用方，统一走 dispatch
 *  - AI 绝不模拟点击，只发命令
 *  - 自带 undo/redo（命令提供 inverse）、审计日志、中间件（Schema 校验/护栏）
 *  - editor-agnostic：不依赖任何具体编辑器，靠 handler 注入能力
 */
import type {
  CommandContext,
  CommandEvent,
  CommandHandler,
  CommandListener,
  CommandResult,
} from './types';

/** 极简 JSON Schema 校验（Phase 1 用；Phase 3 升级 ajv） */
function validateSchema(schema: Record<string, unknown>, payload: any): { ok: boolean; error?: string } {
  const required = (schema.required as string[]) || [];
  const props = (schema.properties as Record<string, any>) || {};
  for (const key of required) {
    if (payload == null || payload[key] === undefined) {
      return { ok: false, error: `缺少必填字段: ${key}` };
    }
  }
  for (const key of Object.keys(payload || {})) {
    if (!props[key]) return { ok: false, error: `未知字段: ${key}` };
  }
  return { ok: true };
}

export class CommandBus {
  private handlers = new Map<string, CommandHandler>();
  private listeners = new Set<CommandListener>();
  private undoStack: Array<() => Promise<void>> = [];
  private redoStack: Array<() => Promise<void>> = [];
  private auditLog: CommandEvent[] = [];

  register(handler: CommandHandler): void {
    this.handlers.set(handler.type, handler);
  }

  listHandlers(): CommandHandler[] {
    return [...this.handlers.values()];
  }

  getHandler(type: string): CommandHandler | undefined {
    return this.handlers.get(type);
  }

  subscribe(listener: CommandListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async dispatch(
    type: string,
    payload: any,
    ctx: CommandContext = {},
  ): Promise<CommandResult> {
    const handler = this.handlers.get(type);
    if (!handler) {
      return { ok: false, error: `未知命令: ${type}`, risk: 'read' };
    }

    // 1) Schema 校验（防幻觉/参数错误）
    const v = validateSchema(handler.inputSchema, payload);
    if (!v.ok) return { ok: false, error: v.error, risk: handler.risk };

    // 2) 危险操作护栏
    if (handler.risk === 'destructive' && !ctx.confirmed && !ctx.dryRun) {
      return { ok: false, error: 'DESTRUCTIVE_REQUIRES_CONFIRM', risk: handler.risk };
    }

    // 3) 执行（兜底：handler 抛异常也返回失败结果，不冒泡）
    let result: CommandResult;
    try {
      result = await handler.execute(payload, ctx);
    } catch (e: any) {
      result = { ok: false, error: `命令执行异常: ${e?.message || e}`, risk: handler.risk };
    }
    const event: CommandEvent = {
      type,
      payload,
      result,
      timestamp: Date.now(),
      actor: ctx.actor || 'system',
      risk: handler.risk,
    };
    this.auditLog.push(event);
    this.listeners.forEach((l) => l(event));

    // 4) undo 栈
    if (result.ok && handler.inverse) {
      const inverse = handler.inverse;
      this.undoStack.push(async () => {
        await inverse(payload, ctx);
      });
      this.redoStack = [];
    }

    return result;
  }

  async undo(): Promise<void> {
    const fn = this.undoStack.pop();
    if (fn) {
      await fn();
      this.redoStack.push(fn);
    }
  }

  async redo(): Promise<void> {
    const fn = this.redoStack.pop();
    if (fn) {
      await fn();
      this.undoStack.push(fn);
    }
  }

  getLog(): CommandEvent[] {
    return this.auditLog;
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }
}
