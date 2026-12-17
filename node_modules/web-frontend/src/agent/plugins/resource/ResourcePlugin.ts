/**
 * ResourcePlugin —— 资源工具域插件（对应 §6.3 / Phase 1 骨架）
 * ------------------------------------------------------------------
 * 注册 resource.exec / resource.apiCall / resource.sdkCall 三条命令：
 * AI 调 CLI / API / SDK 的统一入口，全部经 Host.callGateway 走宿主后端网关
 * （防密钥泄露 + 域名白名单 + 沙箱执行）。
 *
 * 当前状态：命令注册 + Schema 就绪（骨架）；真实执行待后端 resource.py
 * 落地（Phase 1），本插件无需改动。
 */
import type { AgentPlugin } from '../../plugin/types';
import type { CommandHandler, CommandContext } from '../../command-bus/types';
import type { Host } from '../../host/types';

/** 从 dispatch 注入的 ctx 中取宿主能力 */
function hostOf(ctx: CommandContext): Host | undefined {
  return (ctx as CommandContext & { host?: Host }).host;
}

/** Shell 命令（只读/普通操作；高危组合如 rm -rf 由 Phase 2 GuardEngine deny） */
const execCmd: CommandHandler = {
  type: 'resource.exec',
  description: '在宿主沙箱执行一条 Shell 命令（只读/普通操作）',
  risk: 'write',
  inputSchema: {
    type: 'object',
    required: ['cmd'],
    properties: {
      cmd: { type: 'string', description: '要执行的命令，如 ls -la' },
    },
  },
  execute: async (payload, ctx) => {
    const host = hostOf(ctx);
    if (!host) return { ok: false, error: '宿主未注入 host 上下文', risk: 'write' };
    const res = await host.callGateway<unknown>('/resource/exec', {
      cmd: payload.cmd,
      dryRun: !!ctx.dryRun,
    });
    return { ok: true, data: res };
  },
};

/** HTTP API 调用（经后端代理；DELETE 等 destructive 由 Phase 2 GuardEngine 拦截确认） */
const apiCall: CommandHandler = {
  type: 'resource.apiCall',
  description: '调用宿主白名单内的 HTTP API（经后端代理，密钥不落前端）',
  risk: 'write',
  inputSchema: {
    type: 'object',
    required: ['method', 'url'],
    properties: {
      method: { type: 'string', enum: ['GET', 'POST', 'PUT', 'DELETE'], description: 'HTTP 方法' },
      url: { type: 'string', description: 'API 路径（相对宿主网关，如 /models）' },
      body: { type: 'object', description: '请求体（可选）' },
    },
  },
  execute: async (payload, ctx) => {
    const host = hostOf(ctx);
    if (!host) return { ok: false, error: '宿主未注入 host 上下文', risk: 'write' };
    const res = await host.callGateway<unknown>('/resource/api', {
      method: payload.method,
      url: payload.url,
      body: payload.body ?? null,
    });
    return { ok: true, data: res };
  },
};

/** SDK 调用（查本地注册表；未知 sdk → 拒绝） */
const sdkCall: CommandHandler = {
  type: 'resource.sdkCall',
  description: '调用宿主已注册的 SDK（白名单注册表，未知 SDK 拒绝）',
  risk: 'read',
  inputSchema: {
    type: 'object',
    required: ['sdk', 'method'],
    properties: {
      sdk: { type: 'string', description: 'SDK 名，如 tensorflow / three' },
      method: { type: 'string', description: 'SDK 方法名' },
      args: { type: 'object', description: '方法参数（可选）' },
    },
  },
  execute: async (payload, ctx) => {
    const host = hostOf(ctx);
    if (!host) return { ok: false, error: '宿主未注入 host 上下文', risk: 'read' };
    const res = await host.callGateway<unknown>('/resource/sdk', {
      sdk: payload.sdk,
      method: payload.method,
      args: payload.args ?? {},
    });
    return { ok: true, data: res };
  },
};

/** 资源工具域插件（插件化形态示范：新增能力 = 新增 Plugin 文件） */
export const resourcePlugin: AgentPlugin = {
  id: 'resource-tools',
  name: '资源工具域（CLI/API/SDK）',
  version: '0.1.0',
  description: 'AI 自动调 CLI / API / SDK 资源库执行动作（§6.3），全部经宿主后端网关沙箱执行',
  commands: [execCmd, apiCall, sdkCall],
  activate: async () => {
    // Phase 1：可在此预热网关连通性 / 拉取 SDK 注册表（当前骨架留空）
  },
};
