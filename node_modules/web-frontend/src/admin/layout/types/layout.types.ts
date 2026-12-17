/**
 * Admin 布局类型定义
 * 集中管理侧边栏、全屏内容等公共状态契约
 */

export interface CollapseState {
  collapsed: boolean;
  setCollapsed: (value: boolean) => void;
  toggleCollapsed: () => void;
}

export interface AdminSiderProps extends CollapseState {
  className?: string;
}

export interface AdminHeaderProps extends CollapseState {
  className?: string;
}
