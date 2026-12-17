import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Language } from '../../../i18n';
import { adminZhCN } from './admin-zh-CN';
import { adminEnUS } from './admin-en-US';
import type { AdminTranslations } from './admin-translations.types';

const adminTranslationsMap: Record<Language, AdminTranslations> = {
  'zh-CN': adminZhCN,
  'en-US': adminEnUS,
};

interface AdminI18nContextType {
  t: AdminTranslations;
  language: Language;
}

const AdminI18nContext = createContext<AdminI18nContextType | null>(null);

interface AdminI18nProviderProps {
  children: ReactNode;
  language: Language;
}

export function AdminI18nProvider({ children, language }: AdminI18nProviderProps) {
  const t = useMemo(() => adminTranslationsMap[language], [language]);
  const value = useMemo(() => ({ t, language }), [t, language]);
  return (
    <AdminI18nContext.Provider value={value}>
      {children}
    </AdminI18nContext.Provider>
  );
}

export function useAdminTranslation() {
  const context = useContext(AdminI18nContext);
  if (!context) {
    throw new Error('useAdminTranslation must be used within AdminI18nProvider');
  }
  return context;
}

// 兼容已有的 useTranslation 调用：返回合并后的 admin 命名空间
export function useAdminT() {
  return useAdminTranslation().t;
}
