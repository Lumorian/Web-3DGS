/**
 * restPlugin - 真实 REST 数据源
 *
 * ★ 2026-08-24（S1 可移植层）：地址统一走 `getAnnotationApiAdapter().fetchBinding`（默认 buildApiUrl；
 *   独立项目可替换 adapter，插件零改动）。
 * ★ 支持 AbortSignal：组件卸载 / 切换选中即中断（本项目 P0 fetch 纪律）。
 *
 * @date 2026-08-23
 */
import { getAnnotationApiAdapter } from '../../api/annotationAdapter';
import type { AnnotationBinding } from '../../types/ModelAnnotationTypes';
import type { DatasourcePlugin, ResolveContext } from '../types';

export const restPlugin: DatasourcePlugin = {
  source: 'rest',
  supportsPolling: true,
  async resolve(binding: AnnotationBinding, _ctx: ResolveContext, signal?: AbortSignal) {
    if (!binding.endpoint) throw new Error('rest binding 缺少 endpoint');
    return getAnnotationApiAdapter().fetchBinding(binding.endpoint, { signal });
  },
};
