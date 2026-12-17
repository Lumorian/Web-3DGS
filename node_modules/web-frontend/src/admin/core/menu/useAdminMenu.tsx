/**
 * useAdminMenu — 后台动态菜单 hook
 * 
 * 从 GET /nav-menus?scope=admin 拉取菜单树，构建 antd Menu items，
 * 并按当前用户角色过滤（有权才显示）。替代 AdminLayout 中的硬编码 menuItems。
 */
import React, { useEffect, useState, useCallback } from 'react';
import { useGetIdentity } from '@refinedev/core';
import axiosInstance from '../providers/axios';
import { resolveIcon } from './registry';
import type { IUser } from '../types';

export interface AdminMenuNode {
  id: string;
  parentId: string | null;
  label: { zh: string; en: string } | string;
  icon: string | null;
  route: string;
  pageTitle: string | null;
  scope: string;
  menuType: number;
  componentKey: string | null;
  perms: string | null;
  redirect: string | null;
  terminal: string;
  isHidden: boolean;
  alwaysShow: boolean;
  keepAlive: boolean;
  showBadge: boolean;
  routeParams: Record<string, any> | null;
  sortOrder: number;
  isVisible: boolean;
  children?: AdminMenuNode[];
}

export interface AntdMenuItem {
  key: string;
  icon?: React.ReactNode;
  label: React.ReactNode;
  children?: AntdMenuItem[];
}

function getLabelText(label: any, lang: 'zh' | 'en' = 'zh'): string {
  if (typeof label === 'string') return label;
  if (label && typeof label === 'object') return label[lang] || label.zh || label.en || '';
  return '';
}

// 轻量角色→权限判定（仅 UI 层过滤，非鉴权）
// super_admin / admin 拥有全部权限；其余角色仅显示无 perms 的菜单
// ★ 2026-08-19 宽松化：user 未就绪/role 缺失时按"有权限"处理（先显示，别误吞），
//   真正的后端鉴权由 require_role 兜底，UI 层不该静默把菜单整棵藏起来。
function hasPermission(user: IUser | undefined, perms: string | null): boolean {
  if (!perms) return true; // 无权限要求的菜单，所有登录用户可见
  const role = (user as any)?.role;
  if (role === 'super_admin' || role === 'admin') return true;
  // editor/viewer：如需细粒度，可在此扩展 user.permissions 包含判断
  // 无法判定角色时放行（避免误吞），并给出诊断
  if (!role) {
    console.warn('[useAdminMenu] 无法获取 user.role，放行菜单 perms=', perms);
    return true;
  }
  return false;
}

export function useAdminMenu() {
  const [menuTree, setMenuTree] = useState<AdminMenuNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { data: user } = useGetIdentity<IUser>();

  // 与公网前台共享同一语言偏好键（localStorage.language: 'zh-CN' | 'en-US'），
  // 避免前后台语言切换不互通。映射为 antd 菜单用的 'zh' | 'en'。
  const langRaw = localStorage.getItem('language') || 'zh-CN';
  const lang: 'zh' | 'en' = langRaw === 'en-US' ? 'en' : 'zh';

  const fetchMenus = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await axiosInstance.get('/nav-menus', {
        params: { scope: 'admin', include_hidden: true, _t: Date.now() },
        headers: { 'Cache-Control': 'no-cache' },
      });
      const data = resp.data?.data || [];
      // ★ 2026-08-19 修复：兼容响应拦截器未生效时收到的 snake_case 字段
      //   无论 transformKeys 是否执行，都能正确读取 is_hidden/is_visible/perms/route
      const normalized = (data as any[]).map((n: any) => {
        const node = { ...n };
        // 把 snake_case 字段同步到 camelCase，保证 buildMenuItems 读到正确值
        if (node.is_hidden !== undefined && node.isHidden === undefined) node.isHidden = node.is_hidden;
        if (node.is_visible !== undefined && node.isVisible === undefined) node.isVisible = node.is_visible;
        if (node.parent_id !== undefined && node.parentId === undefined) node.parentId = node.parent_id;
        if (node.menu_type !== undefined && node.menuType === undefined) node.menuType = node.menu_type;
        if (node.sort_order !== undefined && node.sortOrder === undefined) node.sortOrder = node.sort_order;
        if (node.component_key !== undefined && node.componentKey === undefined) node.componentKey = node.component_key;
        if (node.is_hidden === undefined) node.isHidden = false;
        if (node.is_visible === undefined) node.isVisible = true;
        if (node.children) {
          node.children = node.children.map((c: any) => {
            const cn = { ...c };
            if (cn.is_hidden !== undefined && cn.isHidden === undefined) cn.isHidden = cn.is_hidden;
            if (cn.is_visible !== undefined && cn.isVisible === undefined) cn.isVisible = cn.is_visible;
            if (cn.parent_id !== undefined && cn.parentId === undefined) cn.parentId = cn.parent_id;
            if (cn.menu_type !== undefined && cn.menuType === undefined) cn.menuType = cn.menu_type;
            if (cn.sort_order !== undefined && cn.sortOrder === undefined) cn.sortOrder = cn.sort_order;
            if (cn.component_key !== undefined && cn.componentKey === undefined) cn.componentKey = cn.component_key;
            if (cn.is_hidden === undefined) cn.isHidden = false;
            if (cn.is_visible === undefined) cn.isVisible = true;
            return cn;
          });
        }
        return node;
      });
      console.log(`[useAdminMenu] 接口返回根菜单数=${(data as any[]).length}，setMenuTree 数=${normalized.length}`);
      console.log('[useAdminMenu] 根菜单 keys:', normalized.map((n: any) => n.route || n.key || '(no route)'));
      // ★ 2026-08-19 终极排查：把 axios 实际响应的根菜单和路径暴露到 window，供 AdminSider 诊断条显示
      //   如果 AdminSider 看到 menuTree=8 但 window.__adminMenuRaw=10 根 → 是 useAdminMenu 内部过滤
      //   如果 AdminSider 看到 menuTree=10 但 items=8 → 是 buildMenuItems 过滤
      (window as any).__adminMenuRaw = (data as any[]).length;
      (window as any).__adminMenuRawRoutes = (data as any[]).map((n: any) => n.route);
      (window as any).__adminMenuNormalized = normalized.length;
      (window as any).__adminMenuNormalizedRoutes = normalized.map((n: any) => n.route);
      setMenuTree(normalized as AdminMenuNode[]);
      setError(null);
    } catch (e: any) {
      setError(e?.message || '加载菜单失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMenus();
  }, [fetchMenus]);

  // ★ 监听菜单变更事件（AdminMenuManagement 保存/删除后触发），实时刷新侧边栏
  useEffect(() => {
    const handler = () => fetchMenus();
    window.addEventListener('navmenu:updated', handler);
    return () => window.removeEventListener('navmenu:updated', handler);
  }, [fetchMenus]);

  // 构建 antd Menu items（递归），按角色过滤
  const buildMenuItems = useCallback(
    (nodes: AdminMenuNode[]): AntdMenuItem[] => {
      const items: AntdMenuItem[] = [];
      for (const node of nodes) {
        // 隐藏菜单（isHidden）不显示在侧边栏，但路由仍可达
        if (node.isHidden) {
          console.debug(`[useAdminMenu] 隐藏菜单(不显示): route=${node.route} label=${getLabelText(node.label)}`);
          continue;
        }
        // 被禁用的菜单（isVisible=false）也不同步到左侧边栏
        if (node.isVisible === false) {
          console.debug(`[useAdminMenu] 禁用菜单(不显示): route=${node.route} label=${getLabelText(node.label)}`);
          continue;
        }
        if (!hasPermission(user as IUser | undefined, node.perms)) {
          console.warn(`[useAdminMenu] 权限不足(不显示): route=${node.route} label=${getLabelText(node.label)} perms=${node.perms}`);
          continue;
        }

        const IconComp = resolveIcon(node.icon);
        const iconNode = IconComp ? <IconComp /> : undefined;
        const labelText = getLabelText(node.label, lang);

        const children = node.children && node.children.length > 0
          ? buildMenuItems(node.children)
          : undefined;

        // 目录(menuType=0) 或含子菜单 → SubMenu；菜单(menuType=1) 且无子 → 普通项
        items.push({
          key: node.route,
          icon: iconNode,
          label: labelText,
          children,
        });
      }
      return items;
    },
    [user, lang],
  );

  const menuItems = buildMenuItems(menuTree);

  return { menuTree, menuItems, loading, error, refetch: fetchMenus };
}
