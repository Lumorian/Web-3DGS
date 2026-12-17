/**
 * demoCommands —— 底座验证命令（演示用，AI 助手可真实对话）
 * ------------------------------------------------------------------
 * 说明：UI-1 阶段先用 echo/addAnnotation/clearAnnotations 验证
 * 「NL → 命令总线 → 执行」真实链路；UI-2 接入 resource 插件（CLI/API/SDK）后
 * 替换为真实命令，本文件标记为 demo 用途，页面逻辑零改动。
 */
import type { CommandHandler } from '@/agent/command-bus/types';

export const ASSISTANT_HANDLERS: CommandHandler[] = [
  {
    type: 'echo',
    risk: 'read',
    description: '回显文本，验证 NL→命令链路',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    execute: async (p) => ({ ok: true, data: { text: p.text } }),
  },
  {
    type: 'addAnnotation',
    risk: 'write',
    description: '向当前 3D 模型添加一个标注点（标题/描述/位置）',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '标注标题' },
        description: { type: 'string', description: '标注说明' },
        position: { type: 'array', items: { type: 'number' }, description: '[x,y,z] 三维坐标' },
      },
      required: ['title'],
    },
    execute: async (p) => ({ ok: true, data: { id: 'ai-' + Date.now(), ...p } }),
  },
  {
    type: 'clearAnnotations',
    risk: 'destructive',
    description: '清空当前模型所有标注（危险操作，需二次确认）',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_p, ctx) => {
      if (!ctx.confirmed) return { ok: false, error: '危险操作需二次确认', risk: 'destructive' };
      return { ok: true, data: { cleared: true } };
    },
  },
];
