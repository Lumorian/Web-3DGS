/**
 * Phase 1 冒烟测试：验证"大脑→调度→执行"三层串联 + undo。
 * 不依赖网络/真模型，用 MockProvider 模拟 LLM 输出 tool_call。
 */
import { describe, it, expect } from 'vitest';
import { CommandBus } from '../command-bus/CommandBus';
import type { CommandContext, CommandHandler, CommandResult } from '../command-bus/types';
import { ProviderManager } from '../llm/ProviderManager';
import { CommandRegistry } from '../registry/CommandRegistry';
import { ReActAgent } from '../agent/ReActAgent';
import type { LLMChatOptions, LLMChatResult, LLMMessage, LLMProvider, ToolCall } from '../llm/types';

/** 模拟 LLM：首次返回 tool_call，第二次（收到 tool 结果后）返回自然语言总结 */
class MockProvider implements LLMProvider {
  id = 'mock';
  async chat(messages: LLMMessage[], _opts: LLMChatOptions = {}): Promise<LLMChatResult> {
    const last = messages[messages.length - 1];
    if (last.role === 'user') {
      const call: ToolCall = {
        id: 'c1',
        name: 'demo.echo',
        arguments: { text: 'hello-from-llm' },
      };
      return { message: { role: 'assistant', content: '', tool_calls: [call] } };
    }
    return { message: { role: 'assistant', content: '已执行 demo.echo。' } };
  }
}

function makeEchoHandler(store: { value: string }): CommandHandler {
  return {
    type: 'demo.echo',
    risk: 'write',
    description: '回声命令（测试用）',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    execute: (payload: any, _ctx: CommandContext): CommandResult => {
      store.value = payload.text;
      return { ok: true, data: { echo: payload.text } };
    },
    inverse: () => {
      store.value = '';
    },
  };
}

describe('Phase 1 · 三层骨架冒烟', () => {
  it('(a) 直接 dispatch 经命令总线执行并写入', async () => {
    const store = { value: '' };
    const bus = new CommandBus();
    bus.register(makeEchoHandler(store));
    const r = await bus.dispatch('demo.echo', { text: 'hi' }, { actor: 'user' });
    expect(r.ok).toBe(true);
    expect(store.value).toBe('hi');
    expect(bus.canUndo()).toBe(true);
  });

  it('(b) 模拟 LLM tool_call 经 ReActAgent → 命令总线执行（三层串联）', async () => {
    const store = { value: '' };
    const bus = new CommandBus();
    bus.register(makeEchoHandler(store));
    const pm = new ProviderManager();
    pm.register(new MockProvider());
    const agent = new ReActAgent(pm.getActive(), bus);
    const reply = await agent.run('请调用 demo.echo');
    expect(store.value).toBe('hello-from-llm');
    expect(reply).toContain('已执行');
  });

  it('(c) undo 回退命令效果 + 未知命令被拒', async () => {
    const store = { value: '' };
    const bus = new CommandBus();
    bus.register(makeEchoHandler(store));
    await bus.dispatch('demo.echo', { text: 'x' });
    expect(store.value).toBe('x');
    await bus.undo();
    expect(store.value).toBe('');
    const bad = await bus.dispatch('no.such.cmd', {});
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain('未知命令');
  });

  it('(d) 命令清单可生成 MCP 兼容 tool 定义', () => {
    const bus = new CommandBus();
    bus.register(makeEchoHandler({ value: '' }));
    const tools = new CommandRegistry(bus).allTools();
    expect(tools[0]).toMatchObject({ name: 'demo.echo', description: '回声命令（测试用）' });
    expect(tools[0].inputSchema).toHaveProperty('properties');
  });
});
