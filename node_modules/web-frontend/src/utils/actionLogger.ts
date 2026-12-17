/**
 * 通用前端操作行为日志系统（ActionLogger）
 * ------------------------------------------------------------------
 * 定位：跨模块可复用的调试基础设施。任何页面/功能模块接入后，用户
 * 的鼠标/键盘/滚轮/按钮等操作会自动记录为结构化日志，写入内存环形
 * 缓冲 + console，并支持一键导出 debug.log。后续其他功能模块想复用，
 * 只需 import 本模块并调用 initActionLogger() / logAction() 即可。
 *
 * 用法（三选一即可，可同时用）：
 *   1. initActionLogger({ enabled: true })          // 全局自动监听用户原始操作
 *   2. logAction('tool:select', { tool: 'pin' })    // 业务主动记录关键动作
 *   3. useActionLogger({ enabled: true })           // React hook（自动 init/cleanup）
 *
 * 输出：
 *   - console.debug('[action] 2026-08-24 14:30:05.123 [type] detail')
 *   - getActionLogs()          返回最近 N 条（默认 500）
 *   - exportActionLogs()       下载 debug.log 文件
 *   - isActionLogging()        当前是否开启
 *
 * 日志字段（统一结构，便于后续分析/回放）：
 *   { ts, type, name, detail?, path?, target?, duration? }
 *     ts      ISO 时间戳
 *     type    event:pointer | event:key | event:wheel | action:business | system
 *     name    动作名（如 click / drag / keydown / place-annotation）
 *     detail  结构化附加信息
 *     path    触发元素路径（div.editor > button#save）
 *     target  触发元素标签+类名
 *     duration 动作耗时（ms，仅 drag 等）
 */
import { useCallback, useEffect, useRef } from 'react';

export interface ActionLogEntry {
  /** ISO 时间戳 */
  ts: string;
  /** 日志类型：event:pointer / event:key / event:wheel / action:business / system */
  type: string;
  /** 动作名：click / drag / keydown / wheel / place-annotation 等 */
  name: string;
  /** 附加结构化信息（任意 JSON） */
  detail?: unknown;
  /** 触发元素路径 */
  path?: string;
  /** 触发元素标签+类名 */
  target?: string;
  /** 动作耗时 ms（仅 drag 等长动作） */
  duration?: number;
}

interface ActionLoggerOptions {
  /** 总开关，默认 true */
  enabled?: boolean;
  /** 环形缓冲上限，默认 500 */
  maxEntries?: number;
  /** 是否输出到 console.debug，默认 true */
  consoleOutput?: boolean;
  /** 是否自动监听全局用户操作（pointer/key/wheel），默认 true */
  autoListen?: boolean;
}

const DEFAULTS: Required<Pick<ActionLoggerOptions, 'enabled' | 'maxEntries' | 'consoleOutput' | 'autoListen'>> = {
  enabled: true,
  maxEntries: 500,
  consoleOutput: true,
  autoListen: true,
};

let state: Required<Pick<ActionLoggerOptions, 'enabled' | 'maxEntries' | 'consoleOutput' | 'autoListen'>> = { ...DEFAULTS };
let ring: ActionLogEntry[] = [];
let seq = 0;
let listeners = new Set<(entry: ActionLogEntry) => void>();

function now(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

/** 由事件目标向上收集元素路径（最多 6 层） */
function elementPath(target: EventTarget | null): { path: string; target: string } {
  let node = target as HTMLElement | null;
  const pathParts: string[] = [];
  const targetParts: string[] = [];
  let depth = 0;
  while (node && depth < 6) {
    const tag = (node.tagName || node.nodeName || '?').toLowerCase();
    const cls = typeof node.className === 'string' && node.className.trim() ? `.${String(node.className.trim().split(/\s+/)[0])}` : '';
    const id = node.id ? `#${node.id}` : '';
    const label = (node as HTMLElement).dataset?.action || '';
    targetParts.push(`${tag}${id}${cls}${label ? `[${label}]` : ''}`);
    pathParts.unshift(`${tag}${id}${cls}`);
    if (depth === 0 && (node.textContent || '').trim().length <= 24 && tag === 'button') {
      targetParts[depth] += `:${(node.textContent || '').trim().slice(0, 12)}`;
    }
    node = node.parentElement;
    depth++;
  }
  return { path: pathParts.join(' > '), target: targetParts[0] || '' };
}

/** 追加一条日志（内部） */
function push(entry: Omit<ActionLogEntry, 'ts'>, silent = false): ActionLogEntry {
  const full: ActionLogEntry = { ts: now(), ...entry };
  ring.push(full);
  if (ring.length > state.maxEntries) ring.splice(0, ring.length - state.maxEntries);
  seq++;
  if (!silent && state.consoleOutput) {
    // eslint-disable-next-line no-console
    console.debug(`[action] ${full.ts} [${full.type}] ${full.name}`, full.detail ?? '', full.path ? `| ${full.path}` : '');
  }
  listeners.forEach((fn) => { try { fn(full); } catch { /* listener 自身异常不阻断 */ } });
  return full;
}

/**
 * 初始化全局操作日志（可重复调用，幂等；再次调用会更新配置）
 */
export function initActionLogger(opts: ActionLoggerOptions = {}): void {
  state = { ...state, ...DEFAULTS, ...opts };
}

/**
 * 业务主动记录一个关键动作（如 "放置标注"、"切换工具"、"保存成功"）
 * @example logAction('tool:select', { tool: 'pin' })
 * @example logAction('annotation:place', { id, position })
 */
export function logAction(name: string, detail?: unknown): void {
  if (!state.enabled) return;
  push({ type: 'action:business', name, detail });
}

/** 系统级日志（框架/初始化），默认不输出 console 以免噪音 */
export function logSystem(name: string, detail?: unknown): void {
  push({ type: 'system', name, detail }, true);
}

/** 返回当前最近 N 条（默认全部） */
export function getActionLogs(count?: number): ActionLogEntry[] {
  return count ? ring.slice(-count) : ring.slice();
}

/** 当前是否开启 */
export function isActionLogging(): boolean {
  return state.enabled;
}

/** 订阅新增日志，返回取消函数 */
export function subscribeActionLog(fn: (entry: ActionLogEntry) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 清空日志 */
export function clearActionLogs(): void {
  ring = [];
  seq = 0;
}

/** 导出 debug.log 并触发下载 */
export function exportActionLogs(filename = 'debug.log'): void {
  const lines = ring.map((e) => `${e.ts} [${e.type}] ${e.name} ${e.detail ? JSON.stringify(e.detail) : ''}${e.path ? ` | ${e.path}` : ''}`);
  const blob = new Blob([`=== Action Log (${ring.length} entries) ===\n\n`, lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * React hook：挂载时自动开启全局监听，卸载时移除。
 * @example const { log } = useActionLogger({ enabled: true })
 */
export function useActionLogger(opts: ActionLoggerOptions = {}) {
  const { enabled = true, autoListen = true } = opts;
  const dragRef = useRef<{ sx: number; sy: number; tx: number; ty: number; t0: number; button: number } | null>(null);

  const handlePointer = useCallback((e: PointerEvent) => {
    if (!state.enabled) return;
    if (e.target instanceof Element && (e.target as HTMLElement).closest('[data-no-action-log]')) return;
    const { path, target } = elementPath(e.target);
    if (e.type === 'pointerdown') {
      dragRef.current = { sx: e.clientX, sy: e.clientY, tx: e.clientX, ty: e.clientY, t0: performance.now(), button: e.button };
    } else if (e.type === 'pointerup' && dragRef.current) {
      const d = dragRef.current;
      const dist = Math.hypot(e.clientX - d.sx, e.clientY - d.sy);
      const dur = performance.now() - d.t0;
      dragRef.current = null;
      if (dist > 6 || dur > 400) {
        push({
          type: 'event:pointer', name: 'drag',
          detail: { from: [Math.round(d.sx), Math.round(d.sy)], to: [Math.round(e.clientX), Math.round(e.clientY)], dist: Math.round(dist), button: d.button },
          path, target, duration: Math.round(dur),
        });
      } else {
        push({ type: 'event:pointer', name: 'click', detail: { x: Math.round(e.clientX), y: Math.round(e.clientY), button: e.button }, path, target });
      }
    } else if (e.type === 'pointermove') {
      // 节流：仅记录隔点移动（每 2px 一跳，日志更细腻；拖拽中记录拖拽轨迹）
      if (!dragRef.current) return;
      const d = dragRef.current;
      const step = Math.hypot(e.clientX - d.tx, e.clientY - d.ty);
      if (step > 2) {
        d.tx = e.clientX; d.ty = e.clientY;
        push({ type: 'event:pointer', name: 'pointermove', detail: { x: Math.round(e.clientX), y: Math.round(e.clientY) }, path, target });
      }
    }
  }, []);

  const handleKey = useCallback((e: KeyboardEvent) => {
    if (!state.enabled) return;
    if (e.target instanceof Element && (e.target as HTMLElement).closest('input, textarea, select')) {
      push({ type: 'event:key', name: 'input', detail: { key: e.key, in: 'form' }, target: (e.target as HTMLElement).tagName.toLowerCase() });
      return;
    }
    push({ type: 'event:key', name: 'keydown', detail: { key: e.key, ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey }, path: elementPath(e.target).path });
  }, []);

  const handleWheel = useCallback((e: WheelEvent) => {
    if (!state.enabled) return;
    const delta = Math.round(e.deltaY);
    // 节流：滚轮日志只在整 120 步进时记录（减少噪音）
    if (Math.abs(delta) >= 100) {
      push({ type: 'event:wheel', name: 'wheel', detail: { delta }, path: elementPath(e.target).path });
    }
  }, []);

  useEffect(() => {
    if (!enabled || !autoListen) return;
    window.addEventListener('pointerdown', handlePointer);
    window.addEventListener('pointerup', handlePointer);
    window.addEventListener('pointermove', handlePointer);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('wheel', handleWheel, { passive: true });
    logSystem('logger:init', { scope: 'global' });
    return () => {
      window.removeEventListener('pointerdown', handlePointer);
      window.removeEventListener('pointerup', handlePointer);
      window.removeEventListener('pointermove', handlePointer);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('wheel', handleWheel);
    };
  }, [enabled, autoListen, handlePointer, handleKey, handleWheel]);

  return {
    log: logAction,
    get: getActionLogs,
    clear: clearActionLogs,
    export: exportActionLogs,
    isEnabled: isActionLogging,
  };
}

export const actionLogger = {
  init: initActionLogger,
  log: logAction,
  system: logSystem,
  get: getActionLogs,
  clear: clearActionLogs,
  export: exportActionLogs,
  isEnabled: isActionLogging,
  subscribe: subscribeActionLog,
};
