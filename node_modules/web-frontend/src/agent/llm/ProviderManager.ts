/**
 * ProviderManager —— 多模型热切换（原则 3：大脑可换）
 * 所有 Provider 实现统一 LLMProvider 接口，运行时按配置切换，
 * 不绑架具体厂商。
 */
import type { LLMProvider } from './types';

export class ProviderManager {
  private providers = new Map<string, LLMProvider>();
  private activeId = '';

  register(provider: LLMProvider): void {
    this.providers.set(provider.id, provider);
    if (!this.activeId) this.activeId = provider.id;
  }

  setActive(id: string): void {
    if (!this.providers.has(id)) throw new Error(`未注册的 Provider: ${id}`);
    this.activeId = id;
  }

  getActive(): LLMProvider {
    const p = this.providers.get(this.activeId);
    if (!p) throw new Error('无可用 Provider');
    return p;
  }

  list(): string[] {
    return [...this.providers.keys()];
  }
}
