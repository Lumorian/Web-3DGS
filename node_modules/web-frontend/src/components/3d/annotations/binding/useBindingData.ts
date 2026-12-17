/**
 * useBindingData - 选中标注即订阅数据源，轮询刷新（动态看板核心）
 *
 * ★ fetch 纪律（本项目 P0）：每轮新建 AbortController / 中止上一轮进行中的请求 /
 *   组件卸载即中断——杜绝「面板关了还在跑 + 竞态回写」。
 * ★ 后续接 ws：Hook 内部换成订阅即可，页面零改动。
 *
 * @date 2026-08-23
 */
import { useEffect, useState } from 'react';
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';
import type { BindingRow } from './types';
import { resolveBinding } from './resolveBinding';

export function useBindingData(
  binding: AnnotationBinding | undefined,
  intervalMs = 5000,
): { rows: BindingRow[]; loading: boolean } {
  const [rows, setRows] = useState<BindingRow[]>([]);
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
        const r = await resolveBinding(binding, Date.now(), ac.signal);
        if (alive) {
          setRows(r);
          setLoading(false);
        }
      } catch (err) {
        // AbortError 静默；其余错误已由 resolveBinding 内降级兜底，理论不达此处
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
