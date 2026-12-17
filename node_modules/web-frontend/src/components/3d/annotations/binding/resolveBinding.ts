/**
 * resolveBinding - 绑定解析编排：plugin.resolve → applyFields（统一路径解析）
 *
 * ★ 降级纪律：rest/ws 抛错时自动回退 mock，保证 HUD 永不白屏。
 * ★ 防御：binding.fields 缺失（历史脏数据）不崩。
 *
 * @date 2026-08-23
 */
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';
import type { BindingRow } from './types';
import { getDatasource } from './datasourceRegistry';
import { resolveJsonPath } from './resolveJsonPath';
import { mockPlugin } from './plugins/mockPlugin';

export async function resolveBinding(
  binding: AnnotationBinding,
  tick: number,
  signal?: AbortSignal,
): Promise<BindingRow[]> {
  const plugin = getDatasource(binding.source) ?? mockPlugin;
  let raw: unknown;
  try {
    raw = await plugin.resolve(binding, { tick, live: true }, signal);
  } catch {
    raw = await mockPlugin.resolve(binding, { tick, live: true }); // 降级：页面永不白屏
  }
  const fields = binding.fields ?? {}; // ★ 防御：binding 存在但 fields 缺失不崩
  return Object.entries(fields).map(([slot, path]) => {
    const v = resolveJsonPath(raw, path);
    return {
      label: slot,
      value: v == null ? '—' : typeof v === 'number' ? String(Math.round(v * 10) / 10) : String(v),
      raw: v,
    };
  });
}
