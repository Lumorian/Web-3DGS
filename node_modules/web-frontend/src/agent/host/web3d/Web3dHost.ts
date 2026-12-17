/**
 * Web3dHost —— web3D 后台适配器（可移植 ACS §16.4 首个宿主实现）
 * ------------------------------------------------------------------
 * 接入 web3D 后台：统一网关 = 后端 /api/v1（LLM 代理 /api/v1/llm/deepseek，
 * Key 留服务端；资源执行 /api/v1/resource/* 待 Phase 1 落地）。
 * 未来接入其他系统后台 = 复制本文件为 XxxHost，改 callGateway 指向即可。
 */
import type { Host } from '../types';

const API_PREFIX = '/api/v1';

export class Web3dHost implements Host {
  id = 'web3d-admin';
  mountPoint = '/admin/ai/assistant';

  async callGateway<T = unknown>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${API_PREFIX}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`网关错误 ${res.status}: ${text.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  getContext(): Record<string, unknown> {
    return {
      host: 'web3d',
      route: typeof window !== 'undefined' ? window.location.pathname : '',
      ts: Date.now(),
    };
  }
}

/** 单例（后台 SPA 一次加载） */
export const web3dHost = new Web3dHost();
