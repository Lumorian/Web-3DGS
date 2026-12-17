import { useState, useCallback, useEffect } from 'react';

const STORAGE_KEY = 'admin:sider-collapsed';

function readInitialState(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * 管理左侧菜单折叠状态
 * - 支持本地持久化
 * - 提供 toggle / set 两种操作
 */
export function useMenuCollapse() {
  const [collapsed, setCollapsedState] = useState<boolean>(readInitialState);

  const setCollapsed = useCallback((value: boolean) => {
    setCollapsedState(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapsed = useCallback(() => {
    const next = !collapsed;
    setCollapsed(next);
  }, [collapsed, setCollapsed]);

  // 监听键盘快捷键 Cmd/Ctrl + B 快速折叠/展开
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleCollapsed();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [toggleCollapsed]);

  return { collapsed, setCollapsed, toggleCollapsed };
}
