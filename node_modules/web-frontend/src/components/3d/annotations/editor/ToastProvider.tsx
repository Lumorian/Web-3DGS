/**
 * ToastProvider - 全局轻提示（商业级错误/状态上屏）
 *
 * ★ 取代散落的 setError/console.error/alert：保存失败、导入异常、模型加载失败、拾取错误统一上屏。
 * ★ 不依赖任何 UI 库，纯 React + CSS 变量；Toast 自动消失，不阻塞操作。
 */
import React, { createContext, useCallback, useContext, useState } from 'react';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastCtx {
  show: (kind: ToastKind, message: string, ttl?: number) => void;
  success: (m: string) => void;
  error: (m: string) => void;
  info: (m: string) => void;
  warning: (m: string) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

let seq = 1;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [items, setItems] = useState<ToastItem[]>([]);

  const show = useCallback((kind: ToastKind, message: string, ttl = 3200) => {
    const id = seq++;
    setItems((prev) => [...prev, { id, kind, message }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, ttl);
  }, []);

  const api: ToastCtx = {
    show,
    success: (m) => show('success', m),
    error: (m) => show('error', m),
    info: (m) => show('info', m),
    warning: (m) => show('warning', m),
  };

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="aeed-toast-wrap" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`aeed-toast aeed-toast-${t.kind}`} role="status">
            {t.message}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
};

export function useToast(): ToastCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useToast must be used within ToastProvider');
  return v;
}
