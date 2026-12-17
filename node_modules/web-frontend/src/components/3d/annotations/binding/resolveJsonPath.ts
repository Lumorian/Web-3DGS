/**
 * resolveJsonPath - 统一字段路径解析
 *
 * 解析 'env.temperature' / 'sensors.0.value' 这类点路径，返回末节点值；缺失返回 undefined。
 * mock 与 rest 共用同一套映射逻辑（mock 按路径构造嵌套对象，rest 返回真实嵌套 JSON）。
 *
 * @date 2026-08-23
 */
export function resolveJsonPath(obj: unknown, path: string): unknown {
  if (obj == null || !path) return undefined;
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (cur == null) return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}
