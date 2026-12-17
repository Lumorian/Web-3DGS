import React, { createContext, useContext, useMemo, useState, useCallback, type ReactNode } from 'react';
import { ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import enUS from 'antd/locale/en_US';
import type { Language } from '../../../i18n';
import { lightTheme, darkTheme } from '../config/theme';

export type AdminThemeMode = 'light' | 'dark';

interface AdminThemeContextType {
  mode: AdminThemeMode;
  setMode: (mode: AdminThemeMode) => void;
  toggleMode: () => void;
}

const STORAGE_KEY = 'admin:theme-mode';
const LEGACY_THEME_KEY = 'theme';

const AdminThemeContext = createContext<AdminThemeContextType | null>(null);

function readInitialMode(): AdminThemeMode {
  if (typeof window === 'undefined') return 'light';
  const saved = window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_THEME_KEY);
  return saved === 'dark' ? 'dark' : 'light';
}

interface AdminThemeProviderProps {
  children: ReactNode;
  language: Language;
}

/**
 * Admin 双色主题 Provider
 * 仅提供 light / dark 两种面板，复用已有 theme.ts 的完整 token 配置
 */
export const AdminThemeProvider: React.FC<AdminThemeProviderProps> = ({
  children,
  language,
}) => {
  const [mode, setModeState] = useState<AdminThemeMode>(readInitialMode);

  const setMode = useCallback((next: AdminThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
      window.localStorage.setItem(LEGACY_THEME_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleMode = useCallback(() => {
    setMode(mode === 'light' ? 'dark' : 'light');
  }, [mode, setMode]);

  const algorithm = mode === 'dark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm;
  const locale = language === 'en-US' ? enUS : zhCN;
  const baseTheme = mode === 'dark' ? darkTheme : lightTheme;

  const value = useMemo(
    () => ({ mode, setMode, toggleMode }),
    [mode, setMode, toggleMode]
  );

  return (
    <AdminThemeContext.Provider value={value}>
      <ConfigProvider
        locale={locale}
        theme={{
          ...baseTheme,
          algorithm,
        }}
      >
        {children}
      </ConfigProvider>
    </AdminThemeContext.Provider>
  );
};

export function useAdminTheme(): AdminThemeContextType {
  const context = useContext(AdminThemeContext);
  if (!context) {
    throw new Error('useAdminTheme must be used within AdminThemeProvider');
  }
  return context;
}
