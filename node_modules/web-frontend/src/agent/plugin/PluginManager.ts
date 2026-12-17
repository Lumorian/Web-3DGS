/**
 * PluginManager —— 插件加载器（可移植 ACS §16.3）
 * ------------------------------------------------------------------
 * 职责：注册插件 → 自动把 commands 注册进命令总线 → 调 activate → 汇总插件清单。
 * 宿主无关：bus / providers / host 均由 createAgentSystem 注入。
 */
import type { CommandBus } from '../command-bus/CommandBus';
import type { ProviderManager } from '../llm/ProviderManager';
import type { Host } from '../host/types';
import type { AgentPlugin, PluginContext } from './types';

export class PluginManager {
  private plugins = new Map<string, AgentPlugin>();
  private ctx: PluginContext;

  constructor(opts: { bus: CommandBus; providers: ProviderManager; host: Host }) {
    this.ctx = {
      bus: opts.bus,
      providers: opts.providers,
      host: opts.host,
      registerCommand: (h) => opts.bus.register(h),
    };
  }

  /** 注册并激活一个插件 */
  async load(plugin: AgentPlugin): Promise<void> {
    if (this.plugins.has(plugin.id)) throw new Error(`插件重复注册: ${plugin.id}`);
    this.plugins.set(plugin.id, plugin);
    // 1) 自动注册插件提供的原子命令（继承命令总线护栏：destructive 强制确认）
    (plugin.commands || []).forEach((h) => this.ctx.bus.register(h));
    // 2) 激活钩子（可动态注册命令/服务/监听）
    if (plugin.activate) await plugin.activate(this.ctx);
  }

  /** 卸载插件（触发 deactivate 钩子） */
  async unload(id: string): Promise<void> {
    const p = this.plugins.get(id);
    if (!p) return;
    if (p.deactivate) await p.deactivate();
    this.plugins.delete(id);
  }

  list(): AgentPlugin[] {
    return [...this.plugins.values()];
  }

  get(id: string): AgentPlugin | undefined {
    return this.plugins.get(id);
  }
}
