/**
 * mockPlugin - 前端造数数据源（按字段路径反向构造嵌套对象，走统一路径解析）
 *
 * 设计要点：mock 不是「按 slot 给随机值」，而是按 binding.fields 的路径
 * 生成嵌套对象（如 env.temperature → {env:{temperature:x}}），再交给统一
 * resolveJsonPath 解析——与 rest 走同一套映射逻辑，切真实数据零成本。
 * 时间分桶：每 5s 换一批数，制造「动态」观感。
 *
 * @date 2026-08-23
 */
import type { AnnotationBinding } from '../../types/ModelAnnotationTypes';
import type { DatasourcePlugin, ResolveContext } from '../types';

function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur = target as Record<string, unknown>;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) {
      cur[k] = value;
    } else {
      cur[k] = (cur[k] as Record<string, unknown>) || {};
      cur = cur[k] as Record<string, unknown>;
    }
  });
}

export const mockPlugin: DatasourcePlugin = {
  source: 'mock',
  supportsPolling: true,
  async resolve(binding: AnnotationBinding, ctx: ResolveContext) {
    const out: Record<string, unknown> = {};
    const bucket = Math.floor(ctx.tick / 5000); // 每 5s 换一批数，制造「动态」观感
    Object.values(binding.fields ?? {}).forEach((path, idx) => {
      const seed = (bucket * 31 + path.length * 7 + idx) % 100;
      const v = Math.round((seed + Math.random() * 10) * 10) / 10;
      setByPath(out, path, v);
    });
    return out;
  },
};
