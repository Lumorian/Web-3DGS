/**
 * createAgentSystem —— 可移植工厂（可移植 ACS §16.6）
 * ------------------------------------------------------------------
 * 一句话创建完整可运行系统：宿主 + 插件 + 模型。
 * 移植到任意后台 = 换 Host 实现 + 换插件集，core 零改动。
 *
 * 返回：
 *  - bus / providers / registry / pluginMgr / agent / host
 *  - dispatch(type, payload, ctx)：统一派发入口，自动注入 host 上下文
 *  - tools()：全部插件命令 → MCP 兼容 tool 定义（喂给 LLM）
 */
import { CommandBus } from './command-bus/CommandBus';
import { ProviderManager } from './llm/ProviderManager';
import { CommandRegistry } from './registry/CommandRegistry';
import { ReActAgent } from './agent/ReActAgent';
import { PluginManager } from './plugin/PluginManager';
import type { AgentPlugin } from './plugin/types';
import type { Host } from './host/types';
import type { LLMProvider } from './llm/types';
import type { CommandContext } from './command-bus/types';

export interface AgentSystemOptions {
  host: Host;
  /** 能力插件集（resource / annotation-editor / 自定义...） */
  plugins?: AgentPlugin[];
  /** 模型 Provider（主 DeepSeek，备通义/混元） */
  provider: LLMProvider;
  /** 可选：覆盖默认系统提示词（UI-4 上下文选择器：数据分析库/代码生成库） */
  systemPrompt?: string;
}

export async function createAgentSystem(opts: AgentSystemOptions) {
  const bus = new CommandBus();
  const providers = new ProviderManager();
  providers.register(opts.provider);
  const registry = new CommandRegistry(bus);
  const pluginMgr = new PluginManager({ bus, providers, host: opts.host });

  // 加载插件：自动注册 commands + 激活钩子
  for (const p of opts.plugins || []) {
    await pluginMgr.load(p);
  }

  const agent = new ReActAgent(providers.getActive(), bus, {}, opts.systemPrompt);

  return {
    bus,
    providers,
    registry,
    pluginMgr,
    agent,
    host: opts.host,
    /** 统一派发入口：自动注入 host 上下文（插件 handler 可取宿主能力） */
    dispatch: (type: string, payload: any, ctx: CommandContext = {}) =>
      bus.dispatch(type, payload, { ...ctx, host: opts.host } as CommandContext & { host: Host }),
    /** 插件提供的全部 tool 定义（喂给 LLM 的"说明书"） */
    tools: () => registry.allTools(),
  };
}

export type AgentSystem = Awaited<ReturnType<typeof createAgentSystem>>;
