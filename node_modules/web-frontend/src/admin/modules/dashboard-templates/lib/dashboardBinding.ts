/**
 * dashboardBinding - 看板数据绑定插件层（数字孪生动态数据核心）
 *
 * ★ 与标注编辑器 binding/（components/3d/annotations/binding）同构，但独立于
 *   annotation 内核——避免 admin 模块反向耦合 3D 标注组件。契约一致、可移植。
 *
 * ★ 插件化：新增一种数据源 = registerDashboardDatasource(plugin)，调用方零改动。
 *   内置 mock（造数）/ rest（fetch 真实端点）；ws 为占位（后续按 DatasourcePlugin 契约实现）。
 *
 * ★ fetch 纪律（本项目 P0）：轮询时每轮新建 AbortController / 中止上一轮进行中的请求 /
 *   组件卸载即中断——杜绝「面板关了还在跑 + 竞态回写」。
 *
 * @date 2026-08-25（看板插件化 · 数据层）
 */
import { useEffect, useState } from 'react';
import type { DashboardBinding } from '../templateAssets';

/** 解析结果一行：label 来自 binding.fields 的 key，value 为已格式化值 */
export interface DashboardBindingRow {
  label: string;
  value: string;
  raw: unknown;
}

/** 数据源 resolve 上下文（tick 供 mock/ws 制造动态变化） */
export interface ResolveContext {
  tick: number;
  live: boolean;
}

/** 数据源插件契约 */
export interface DashboardDatasource {
  /** 对应 DashboardBinding.source */
  source: DashboardBinding['source'];
  /** 是否支持轮询（决定 useDashboardBindingData 是否起定时器） */
  supportsPolling?: boolean;
  /**
   * 拉取原始数据，返回结构任意（由 resolveDashboardBinding 统一走字段路径解析）。
   * - mock：按 binding.fields 的路径生成嵌套随机对象
   * - rest：对 binding.endpoint 发起 fetch（支持 AbortSignal）
   * - ws（后续）：订阅后返回最近一帧
   */
  resolve(binding: DashboardBinding, ctx: ResolveContext, signal?: AbortSignal): Promise<unknown>;
}

/* ============ 数据源插件注册表（单例） ============ */

const registry = new Map<string, DashboardDatasource>();

export function registerDashboardDatasource(p: DashboardDatasource): void {
  registry.set(p.source, p);
}

export function getDashboardDatasource(source: string): DashboardDatasource | undefined {
  return registry.get(source);
}

/* ============ 字段路径解析（与 annotation resolveJsonPath 同一语义） ============ */

export function resolveJsonPath(obj: unknown, path: string): unknown {
  if (!obj || typeof obj !== 'object' || !path) return undefined;
  const keys = path.split('.').filter(Boolean);
  let cur: unknown = obj;
  for (const k of keys) {
    if (cur && typeof cur === 'object' && k in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[k];
    } else {
      // 数组索引支持（如 alarms.0.count）
      if (/^\d+$/.test(k) && Array.isArray(cur)) {
        cur = (cur as unknown[])[Number(k)];
      } else {
        return undefined;
      }
    }
  }
  return cur;
}

/* ============ 内置数据源插件 ============ */

/** mock 造数：按 binding.fields 的路径反向构造嵌套对象，再走统一路径解析 */
const mockDatasource: DashboardDatasource = {
  source: 'mock',
  supportsPolling: true,
  async resolve(binding: DashboardBinding, ctx: ResolveContext): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    const bucket = Math.floor(ctx.tick / 5000); // 每 5s 换一批数，制造「动态」观感
    Object.entries(binding.fields ?? {}).forEach(([slot, path], idx) => {
      const seed = (bucket * 31 + path.length * 7 + idx) % 100;
      const v = Math.round((seed + (slot.length % 19) * 4.7 + Math.random() * 8) * 10) / 10;
      setByPath(out, path, v);
    });
    return out;
  },
};

/** 用字段路径写嵌套对象（resolve 内的辅助） */
function setByPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.').filter(Boolean);
  let cur = target;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) {
      cur[k] = value;
    } else {
      cur[k] = (cur[k] as Record<string, unknown>) || {};
      cur = cur[k] as Record<string, unknown>;
    }
  });
}

/** rest 数据源：真实端点拉数 */
const restDatasource: DashboardDatasource = {
  source: 'rest',
  supportsPolling: true,
  async resolve(binding: DashboardBinding, _ctx: ResolveContext, signal?: AbortSignal): Promise<unknown> {
    if (!binding.endpoint) throw new Error('rest binding 缺少 endpoint');
    const resp = await fetch(binding.endpoint, {
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!resp.ok) throw new Error(`rest ${resp.status}`);
    return resp.json();
  },
};

// 内置数据源注册
registerDashboardDatasource(mockDatasource);
registerDashboardDatasource(restDatasource);
// 后续：registerDashboardDatasource(wsDatasource)

/* ============ 绑定解析编排：plugin.resolve → 字段路径映射 ============ */

export async function resolveDashboardBinding(
  binding: DashboardBinding | undefined,
  tick: number,
  signal?: AbortSignal,
): Promise<DashboardBindingRow[]> {
  if (!binding) return [];
  const plugin = getDashboardDatasource(binding.source) ?? mockDatasource;
  let raw: unknown;
  try {
    raw = await plugin.resolve(binding, { tick, live: true }, signal);
  } catch {
    // ★ 降级纪律：rest/ws 抛错时回退 mock，保证看板永不白屏
    raw = await mockDatasource.resolve(binding, { tick, live: true });
  }
  const fields = binding.fields ?? {};
  return Object.entries(fields).map(([slot, path]) => {
    const v = resolveJsonPath(raw, path);
    return {
      label: slot,
      value: v == null ? '—' : typeof v === 'number' ? String(Math.round(v * 10) / 10) : String(v),
      raw: v,
    };
  });
}

/* ============ 轮询 Hook：绑定存在即订阅刷新（动态看板核心） ============ */

/**
 * 选中/渲染某个带 binding 的看板区块时调用，按 intervalMs 轮询刷新。
 * 无 binding 时返回空；命中 AbortController 纪律，防竞态与泄漏。
 */
export function useDashboardBindingData(
  binding: DashboardBinding | undefined,
  intervalMs = 5000,
): { rows: DashboardBindingRow[]; loading: boolean } {
  const [rows, setRows] = useState<DashboardBindingRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!binding) {
      setRows([]);
      return;
    }
    let alive = true;
    let ac: AbortController | null = null;

    const tick = async () => {
      ac?.abort(); // 中止上一轮进行中的请求（防竞态）
      ac = new AbortController();
      setLoading(true);
      try {
        const r = await resolveDashboardBinding(binding, Date.now(), ac.signal);
        if (alive) {
          setRows(r);
          setLoading(false);
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError' && alive) setLoading(false);
      }
    };

    tick();
    const timer = setInterval(tick, intervalMs);
    return () => {
      alive = false;
      clearInterval(timer);
      ac?.abort(); // 卸载即中断
    };
  }, [binding, intervalMs]);

  return { rows, loading };
}
