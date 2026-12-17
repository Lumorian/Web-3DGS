/**
 * P0 回归测试（v0.2.20）：OpenAI tool_calls 标准形转换
 * ------------------------------------------------------------------
 * 复现真实事故链路：
 *   Round1 用户问 → mock LLM 返回 tool_call(resource.exec)
 *   Round2 回灌 assistant.tool_calls + tool 消息 → 断言发出的 body 是
 *          OpenAI 标准形（id + type:'function' + function:{name, arguments:JSON字符串}）
 *          + role='tool' 携带 tool_call_id —— 否则百炼兼容模式 Pydantic 400。
 */
import { describe, it, expect, vi } from 'vitest';
import { DeepSeekProvider } from '../llm/DeepSeekProvider';

function mockLLMResponse(body: any) {
  return {
    ok: true,
    json: async () => body,
  } as Response;
}

describe('DeepSeekProvider OpenAI 标准形转换（v0.2.20 P0）', () => {
  it('第二轮回灌：assistant.tool_calls 为标准形 + tool 消息带 tool_call_id', async () => {
    const calls: { url: string; body: any }[] = [];
    const mockFetch = vi.fn(async (url: string, init: any) => {
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      // 第一轮：LLM 决定调 resource.exec（以「尚无 tool 消息」识别第一轮）
      if (!body.messages.some((m: any) => m.role === 'tool')) {
        return mockLLMResponse({
          choices: [{
            message: {
              role: 'assistant', content: '',
              tool_calls: [{
                id: 'call_abc123', type: 'function',
                function: { name: 'resource.exec', arguments: '{"cmd": "ls -la"}' },
              }],
            }, finish_reason: 'tool_calls',
          }],
        });
      }
      // 第二轮：工具结果回灌后，LLM 给自然语言总结
      return mockLLMResponse({
        choices: [{ message: { role: 'assistant', content: '已列出目录', tool_calls: [] }, finish_reason: 'stop' }],
      });
    });

    const provider = new DeepSeekProvider({ baseUrl: 'http://test', fetchImpl: mockFetch as any });

    // 第一轮：用户提问
    const r1 = await provider.chat(
      [{ role: 'user', content: '看一下目录' }],
      {
        tools: [{
          name: 'resource.exec',
          description: '只读命令',
          inputSchema: { type: 'object', properties: { cmd: { type: 'string' } }, required: ['cmd'] },
        }],
      },
    );
    expect(r1.message.tool_calls?.length).toBe(1);

    // 第二轮：把 assistant tool_calls（内部简化形）+ tool 结果回灌
    const tc = r1.message.tool_calls![0];
    const r2 = await provider.chat(
      [
        { role: 'user', content: '看一下目录' },
        {
          role: 'assistant', content: '',
          tool_calls: [{ id: tc.id, name: tc.name, arguments: tc.arguments }],
        },
        { role: 'tool', tool_call_id: tc.id, content: '{"ok":true,"data":"src/"}' },
      ],
      { tools: [] },
    );
    expect(r2.message.content).toContain('已列出目录');

    // 断言第二轮发出 body 是标准形
    const round2 = calls.find((c) => c.body.messages.some((m: any) => m.role === 'tool'));
    expect(round2).toBeTruthy();
    const asst = round2!.body.messages.find((m: any) => m.role === 'assistant' && m.tool_calls);
    expect(asst.tool_calls[0]).toEqual({
      id: tc.id,
      type: 'function',
      function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
    });
    const toolMsg = round2!.body.messages.find((m: any) => m.role === 'tool');
    expect(toolMsg.tool_call_id).toBe(tc.id);
  });
});
