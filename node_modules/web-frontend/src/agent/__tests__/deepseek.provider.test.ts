/**
 * 验证：使用【真实】DeepSeekProvider（非 mock）走完 NL→工具调用→命令总线 全链路。
 * 用 mock fetch 模拟 DeepSeek 返回 OpenAI 格式的 tool_call，证明前端 Provider 的
 * 请求构造 + 响应解析（tool_calls / arguments 字符串 JSON）正确。
 */
import { describe, it, expect, vi } from 'vitest';
import { createAgentBase, DeepSeekProvider } from '../index';
import type { CommandHandler } from '../command-bus/types';

describe('DeepSeekProvider 真实形状端到端', () => {
  it('NL 触发 echo 命令并经命令总线执行，返回最终结果', async () => {
    const executed: any[] = [];
    const handlers: CommandHandler[] = [
      {
        type: 'echo',
        risk: 'read',
        description: '回显文本',
        inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
        execute: async (p) => { executed.push(p); return { ok: true, data: { text: p.text } }; },
      },
    ];

    // mock fetch：模拟 DeepSeek 返回一次 tool_call(echo)，第二次返回自然语言总结
    const mockFetch = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      const hasToolMsg = body.messages.some((m: any) => m.role === 'tool');
      if (!hasToolMsg) {
        // 第一轮：模型决定调用 echo
        return {
          ok: true,
          json: async () => ({
            choices: [{
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [{
                  id: 'call_1', type: 'function',
                  function: { name: 'echo', arguments: JSON.stringify({ text: 'hello' }) },
                }],
              },
              finish_reason: 'tool_calls',
            }],
          }),
        } as any;
      }
      // 第二轮：工具结果回灌后，模型给出自然语言总结
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: '已回显：hello' }, finish_reason: 'stop' }],
        }),
      } as any;
    });

    const base = createAgentBase({ handlers, provider: new DeepSeekProvider({ baseUrl: 'http://test', fetchImpl: mockFetch as any }) });
    const finalText = await base.agent.run('请回显 hello', { actor: 'ai' }, 8);

    expect(executed.length).toBe(1);
    expect(executed[0].text).toBe('hello');
    expect(finalText).toContain('hello');
    // 验证 Provider 确实向 /api/llm/deepseek 发了带 tools 的请求
    const firstCall = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(firstCall.tools.some((t: any) => t.function.name === 'echo')).toBe(true);
  });
});
