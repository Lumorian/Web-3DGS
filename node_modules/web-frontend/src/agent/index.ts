/**
 * agent 模块统一入口。
 * 导出三层核心构件，供编辑器适配器（Phase 2）与 MCP Server（Phase 3）组合使用。
 */
export { CommandBus } from './command-bus/CommandBus';
export * from './command-bus/types';
export { ProviderManager } from './llm/ProviderManager';
export { DeepSeekProvider } from './llm/DeepSeekProvider';
export * from './llm/types';
export { CommandRegistry } from './registry/CommandRegistry';
export { ReActAgent } from './agent/ReActAgent';
export type { AgentHooks } from './agent/ReActAgent';

// ===== 可移植 Agent 控制系统（ACS §16）新增导出 =====
export { createAgentSystem } from './system';
export type { AgentSystem, AgentSystemOptions } from './system';
export type { AgentPlugin, PluginContext } from './plugin/types';
export { PluginManager } from './plugin/PluginManager';
export type { Host } from './host/types';
export { Web3dHost, web3dHost } from './host/web3d/Web3dHost';
export { resourcePlugin } from './plugins/resource';
export { annotationEditorPlugin } from './plugins/annotation-editor';

import { CommandBus } from './command-bus/CommandBus';
import { ProviderManager } from './llm/ProviderManager';
import { CommandRegistry } from './registry/CommandRegistry';
import { ReActAgent } from './agent/ReActAgent';
import type { CommandContext, CommandHandler } from './command-bus/types';
import type { LLMProvider } from './llm/types';

/**
 * 组装一个最小可用的 Agent 底座（Phase 1 验证用）。
 * 注册命令 → 注册 Provider → 返回可直接 run 的 Agent。
 */
export function createAgentBase(opts: {
  handlers: CommandHandler[];
  provider: LLMProvider;
}) {
  const bus = new CommandBus();
  opts.handlers.forEach((h) => bus.register(h));
  const providers = new ProviderManager();
  providers.register(opts.provider);
  const agent = new ReActAgent(providers.getActive(), bus);
  return {
    bus,
    providers,
    registry: new CommandRegistry(bus),
    agent,
    /** 直接派发命令（UI / 脚本 / MCP 共用入口） */
    dispatch: (type: string, payload: any, ctx: CommandContext = {}) => bus.dispatch(type, payload, ctx),
  };
}
