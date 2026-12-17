/**
 * Plugin 插件化机制 —— 能力封装标准（可移植 ACS §16.3）
 * ------------------------------------------------------------------
 * 任何能力（资源库 CLI/API/SDK、3D 标注编辑器、大屏、CRM...）都是一个 Plugin：
 *  - commands：插件提供的原子命令（由 PluginManager 自动注册进命令总线）
 *  - activate：激活钩子（可注册服务/监听/动态命令）
 *
 * 宿主无关铁律：core 与 plugins 绝不 import host 具体实现，只经 Host 接口注入。
 */
import type { CommandBus } from '../command-bus/CommandBus';
import type { CommandHandler } from '../command-bus/types';
import type { ProviderManager } from '../llm/ProviderManager';
import type { Host } from '../host/types';

/** 插件激活时的运行上下文（core 注入，插件只能经它拿能力） */
export interface PluginContext {
  bus: CommandBus;
  providers: ProviderManager;
  host: Host;
  /** 动态注册一条命令到命令总线（与 commands 数组等价） */
  registerCommand(h: CommandHandler): void;
}

/** 能力插件标准形态 */
export interface AgentPlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  /** 插件提供的原子命令（自动注册） */
  commands?: CommandHandler[];
  /** 激活钩子：注册服务/监听/动态命令 */
  activate?(ctx: PluginContext): void | Promise<void>;
  /** 停用钩子（可选） */
  deactivate?(): void | Promise<void>;
}
