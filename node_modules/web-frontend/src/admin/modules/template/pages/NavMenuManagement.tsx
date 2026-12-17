/**
 * 导航菜单管理页面
 * NavMenu Management Page - Admin UI
 */
import React, { useState, useEffect, useCallback } from 'react';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { Button, Space, Tag, Switch, Input, InputNumber, Popconfirm, Card, Tooltip, Select, Form, Drawer, Modal, Row, Col, Divider, Tabs, Radio, Alert, type TableColumnsType,  } from 'antd';
import { message } from '@/shared/message';
import {
  PlusOutlined, EditOutlined, DeleteOutlined, ReloadOutlined,
  MenuOutlined, ExportOutlined,
} from '@ant-design/icons';
import { fetchGalleryLayouts, DEFAULT_LAYOUTS, type LayoutConfig } from '@/pages/Gallery/gallery.api';
import type { NavEngineConfig } from '@/types/template';
import { invalidateEngineCache } from '@/core/template/resolveViewer';
import ViewerParamsForm from '../components/ViewerParamsForm';
import type { ViewerParams } from '@/types/render-config';

// ===== 使用原生 fetch 获取数据（避免 axios 拦截器的 camelCase 转换） =====
const API_BASE = '/api/v1';
async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const fullUrl = `${API_BASE}${url}`;
  const res = await fetch(fullUrl, { ...options, headers: { ...headers, ...((options?.headers as Record<string, string>) || {}) } });
  if (!res.ok) {
    // 尝试读取响应体中的 detail
    let detail = `${res.status} ${res.statusText}`;
    try { const body = await res.json(); if (body?.detail) detail = body.detail; } catch {}
    console.error(`[apiFetch] ${options?.method || 'GET'} ${fullUrl} → ${res.status}`, detail);
    throw new Error(detail);
  }
  return res.json();
}

// ===== 类型 =====

interface NavMenuItem {
  id: string;
  parent_id: string | null;
  label: Record<string, string>;
  icon: string | null;
  route: string;
  page_title: string | null;
  template_id: string | null;
  page_component: string | null;
  sort_order: number;
  is_visible: boolean;
  auth_required: boolean;
  config: Record<string, unknown> | null;
  children: NavMenuItem[] | null;
  created_at: string | null;
}

interface TemplateOption {
  id: string;
  name: string;
}

/** 后端 render_engines 表记录（阶段 4：菜单级引擎版本绑定） */
interface RenderEngineRecord {
  id?: string;
  engine_key: string;
  version: string;
  engine_kind: string;
  viewer_path: string | null;
  status: string;
  priority: number;
  display_name?: string;
}

const PAGE_COMPONENT_OPTIONS = [
  { value: 'home', label: '首页 (HomePage)' },
  { value: 'gallery', label: '画廊 (GalleryPage)' },
  { value: 'supersplat-gallery', label: '官网模型 (SuperSplatGalleryPage)' },
  { value: 'showcase', label: '3D 展厅 (ShowcasePage)' },
  { value: 'upload', label: '上传 (UploadPage)' },
  { value: 'spark-editor', label: 'Spark编辑器' },
  { value: 'splat-editor', label: '官方SuperSplat编辑器（带模型库）' },
  { value: 'book', label: '图书查看器' },
  { value: 'week2-components-test', label: '组件测试' },
  { value: 'streamed-sog-lab', label: '3D-SOG 实验室 (SogLabView)' },
  { value: 'annotation-editor', label: '3D 标注编辑器 (AnnotationEditorPage)' },
];

export const NavMenuManagement: React.FC = () => {
  const [menus, setMenus] = useState<NavMenuItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<NavMenuItem | null>(null);
  const [templates, setTemplates] = useState<TemplateOption[]>([]);
  const [templateSelectOpen, setTemplateSelectOpen] = useState(false);
  const [pendingSwitchMenu, setPendingSwitchMenu] = useState<NavMenuItem | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [galleryLayoutOptions, setGalleryLayoutOptions] = useState<Array<{ key: string; name: string }>>([]);
  // 阶段 4：菜单级引擎版本绑定 —— 仅列 status=stable 的版本（§3.12.6）
  const [engines, setEngines] = useState<RenderEngineRecord[]>([]);
  const [engineKey, setEngineKey] = useState<string>('');
  const [viewerParams, setViewerParams] = useState<ViewerParams>({});
  const [form] = Form.useForm();
  // 获取列表
  const fetchMenus = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await apiFetch<{ data: NavMenuItem[] }>('/nav-menus/flat', { method: 'GET' } as any);
      setMenus(resp.data || []);
    } catch (err: any) {
      message.error('获取菜单列表失败: ' + (err?.message || ''));
    } finally {
      setLoading(false);
    }
  }, []);

  // 获取模板选项
  const fetchTemplates = useCallback(async () => {
    try {
      const resp = await apiFetch<{ data: any[] }>('/website-templates?status=published&page_size=100');
      setTemplates((resp.data || []).map((t: any) => ({ id: t.id, name: t.name })));
    } catch {
      // 静默失败
    }
  }, []);

  // 获取渲染引擎版本列表（阶段 4）——拉取所有引擎（包含 disabled/beta），让管理员能看到完整选项；
  //   仅 stable 可被绑定为「留空=跟随全局」默认；其他状态在 Select 中显示但标记为 disabled。
  const fetchEngines = useCallback(async () => {
    try {
      const resp = await apiFetch<{ success?: boolean; total?: number; data?: RenderEngineRecord[] }>('/render-engines?page_size=100');
      // 后端返回格式: { success: true, total: N, data: [...] }
      const raw = resp?.data;
      const list = Array.isArray(raw) ? raw : (Array.isArray(resp) ? resp : []);
      console.log('[NavMenu] 渲染引擎版本共', list.length, '个:', list.map(e => `${e.engine_key}@${e.version}(${e.status})`).join(', '));
      if (list.length === 0) {
        console.warn('[NavMenu] 渲染引擎列表为空，请检查：1) 后端是否运行 2) 是否已登录 3) 数据库是否有引擎记录');
      }
      setEngines(list);
    } catch (err) {
      console.warn('[NavMenu] render-engines API 失败，请检查后端是否运行/是否登录:', err);
    }
  }, []);

  useEffect(() => {
    fetchMenus(); fetchTemplates(); fetchGalleryLayoutOptions(); fetchEngines();
  }, [fetchMenus, fetchTemplates, fetchEngines]);

  // 获取 Gallery 布局选项
  const fetchGalleryLayoutOptions = useCallback(async () => {
    try {
      const res = await fetchGalleryLayouts();
      // ★ 合并：后端 layouts + 前端 DEFAULT_LAYOUTS（后端没 'sog-lab' 等新选项时由前端兜底补全）
      const merged: Record<string, LayoutConfig> = { ...DEFAULT_LAYOUTS, ...(res?.value?.layouts || {}) };
      const options = Object.entries(merged).map(([key, cfg]: [string, LayoutConfig]) => ({
        key,
        name: cfg.name,
      }));
      setGalleryLayoutOptions(options);
    } catch {
      console.debug('Gallery layouts API 不可用');
    }
  }, []);

  // 打开编辑抽屉
  const openEdit = (menu: NavMenuItem | null) => {
    setEditingMenu(menu);
    // 阶段 4：回填菜单级引擎绑定（config.render_engine），旧菜单无此字段时为空 = 跟随全局
    const re = (menu?.config as any)?.render_engine as NavEngineConfig | undefined;
    setEngineKey(re?.engine_key || '');
    setViewerParams(((menu?.config as any)?.viewerParams as ViewerParams) || {});
    if (menu) {
      form.setFieldsValue({
        engine_key: re?.engine_key || undefined,
        engine_version: re?.version || undefined,
        engine_viewer_path: re?.viewer_path || '',
        // ★ 2026-08-06 修复：响应拦截器 transformKeys 递归把后端所有 snake_case 转 camelCase，
        //   所以 menu 的字段全用 camelCase（label_zh 也是 Form.Item 的 name，与 menu.label.zh 一致）
        label_zh: menu.label?.zh || '',
        label_en: menu.label?.en || '',
        icon: menu.icon || '',
        route: menu.route,
        page_title: menu.page_title || '',
        template_id: menu.template_id || undefined,
        page_component: menu.page_component || undefined,
        sort_order: menu.sort_order,
        is_visible: menu.is_visible,
        // 懒加载（基本配置）：基于 IntersectionObserver，3+ 列布局默认开启
        lazy_load: (menu as any).lazyLoad === true,
        // 「高级设置」通用字段（官网导航仅下列有效；后台专属字段 menu_type/component_key/perms/redirect/always_show/keep_alive/show_badge 已在本页面隐藏）
        auth_required: (menu as any).authRequired,
        terminal: (menu as any).terminal || 'web',
        is_hidden: (menu as any).isHidden ?? false,
        route_params: typeof (menu as any).routeParams === 'string'
          ? (menu as any).routeParams
          : ((menu as any).routeParams ? JSON.stringify((menu as any).routeParams, null, 2) : ''),
        // 布局属性（★ 2026-08-06：读 camelCase，因响应拦截器 transformKeys 已转 JSONB 内 snake→camel）
        gallery_layout: (menu.config as any)?.galleryLayout || undefined,
        external_url: (menu.config as any)?.externalUrl || '',
        card_height: (menu.config as any)?.cardHeight || undefined,
        card_width: (menu.config as any)?.cardWidth || undefined,
        show_poster: (menu.config as any)?.showPoster !== false,
        hover_load: (menu.config as any)?.hoverLoad !== false,
        hover_preview: (menu.config as any)?.hoverPreview !== false,
        show_model_switcher: (menu.config as any)?.showModelSwitcher !== false,
        model_switcher_side: (menu.config as any)?.modelSwitcherSide || 'right',
        model_switcher_x: (menu.config as any)?.modelSwitcherX ?? 0,
        model_switcher_y: (menu.config as any)?.modelSwitcherY ?? 0,
        // ★ 2026-08-06：面板宽高 + 折叠 + 自动收起
        model_switcher_width: (menu.config as any)?.modelSwitcherWidth || undefined,
        model_switcher_height: (menu.config as any)?.modelSwitcherHeight || undefined,
        model_switcher_collapsed: (menu.config as any)?.modelSwitcherCollapsed === true,
        model_switcher_auto_collapse: (menu.config as any)?.modelSwitcherAutoCollapse === true,
        default_model_id: (menu.config as any)?.defaultModelId || '',
        editable: (menu.config as any)?.editable !== false,
        annotations_json: typeof (menu.config as any)?.annotationsJson === 'string'
          ? (menu.config as any)?.annotationsJson
          : ((menu.config as any)?.annotationsJson ? JSON.stringify((menu.config as any)?.annotationsJson, null, 2) : ''),
      });
    } else {
      form.resetFields();
      setViewerParams({});
      form.setFieldsValue({
        sort_order: 0,
        is_visible: true,
        lazy_load: false,  // false = 用自动判断（≥3 列开启）
        auth_required: false,
        terminal: 'web',
        is_hidden: false,
        route_params: '',
      });
    }
    setDrawerOpen(true);
  };

  // 保存
  const handleSave = async () => {
    try {
      const values = await form.validateFields();
      const payload: Record<string, any> = {
        label: { zh: values.label_zh, en: values.label_en },
        icon: values.icon || null,
        route: values.route,
        page_title: values.page_title || null,
        template_id: values.template_id || null,
        page_component: values.page_component || null,
        sort_order: values.sort_order,
        is_visible: values.is_visible,
        lazy_load: values.lazy_load === true,
        // 「高级设置」通用字段（官网导航仅下列有效）
        auth_required: values.auth_required ?? false,
        terminal: values.terminal || 'web',
        menu_type: 1, // 官网导航均为菜单类型，强制写入 1（与扁平结构一致）
        is_hidden: values.is_hidden ?? false,
        // 后台专属字段在本页面不出现，保存时显式清空为 null，避免与后台菜单数据混淆
        component_key: null,
        perms: null,
        redirect: null,
        always_show: false,
        keep_alive: false,
        show_badge: false,
        route_params: values.route_params && values.route_params.trim()
          ? (() => { try { return JSON.parse(values.route_params); } catch { return null; } })()
          : null,
      };

      // 处理 config 字段：gallery_layout + external_url + 卡片网格布局属性
      // ★ 2026-08-06 修复：开关字段改为「始终写入」，避免「设 false 后改不回 true」的体验问题
      const configDraft: Record<string, any> = {};
      if (values.gallery_layout) configDraft.gallery_layout = values.gallery_layout;
      if (values.external_url) configDraft.external_url = values.external_url;
      if (typeof values.card_height === 'number') configDraft.card_height = values.card_height;
      else delete configDraft.card_height;
      if (typeof values.card_width === 'number' && values.card_width > 0) configDraft.card_width = values.card_width;
      else delete configDraft.card_width;
      if (typeof values.show_poster === 'boolean') configDraft.show_poster = values.show_poster;
      if (typeof values.hover_load === 'boolean') configDraft.hover_load = values.hover_load;
      if (typeof values.lazy_load === 'boolean') configDraft.lazy_load = values.lazy_load;
      if (typeof values.hover_preview === 'boolean') configDraft.hover_preview = values.hover_preview;
      if (typeof values.show_model_switcher === 'boolean') configDraft.show_model_switcher = values.show_model_switcher;
      if (values.model_switcher_side) configDraft.model_switcher_side = values.model_switcher_side;
      if (typeof values.model_switcher_x === 'number') configDraft.model_switcher_x = values.model_switcher_x;
      if (typeof values.model_switcher_y === 'number') configDraft.model_switcher_y = values.model_switcher_y;
      // ★ 2026-08-06：面板宽高 + 折叠 + 自动收起
      if (typeof values.model_switcher_width === 'number' && values.model_switcher_width > 0) {
        configDraft.model_switcher_width = values.model_switcher_width;
      } else {
        delete configDraft.model_switcher_width;
      }
      if (typeof values.model_switcher_height === 'number' && values.model_switcher_height > 0) {
        configDraft.model_switcher_height = values.model_switcher_height;
      } else {
        delete configDraft.model_switcher_height;
      }
      if (typeof values.model_switcher_collapsed === 'boolean') configDraft.model_switcher_collapsed = values.model_switcher_collapsed;
      if (typeof values.model_switcher_auto_collapse === 'boolean') configDraft.model_switcher_auto_collapse = values.model_switcher_auto_collapse;
      // 3D 标注编辑器配置
      if (values.default_model_id) configDraft.default_model_id = values.default_model_id;
      else delete configDraft.default_model_id;
      if (typeof values.editable === 'boolean') configDraft.editable = values.editable;
      if (values.annotations_json) {
        // 允许用户填 JSON 字符串，存成对象
        try {
          const parsed = JSON.parse(values.annotations_json);
          configDraft.annotations_json = parsed;
        } catch {
          configDraft.annotations_json = values.annotations_json;
        }
      }

      // 阶段 4：菜单级引擎版本绑定 → config.render_engine
      // 语义：engine_key 为空 = 不绑定，跟随后台全局 stable 策略（§3.9.4 优先级链第 3 级）
      if (values.engine_key) {
        const re: NavEngineConfig = { engine_key: values.engine_key };
        if (values.engine_version) re.version = values.engine_version;
        if (values.engine_viewer_path) re.viewer_path = values.engine_viewer_path.trim();
        configDraft.render_engine = re;
      } else {
        // 显式置空：写入 null 占位，下面的「保留旧 config」循环才不会把老值又搬回来
        configDraft.render_engine = null;
      }

      // 菜单级引擎属性覆盖（config.viewer_params）
      configDraft.viewer_params = viewerParams && Object.keys(viewerParams).length > 0 ? viewerParams : undefined;

      // 编辑模式：保留 config 中未在表单里的其他字段
      if (editingMenu) {
        const existingConfig = editingMenu.config as Record<string, any> | null;
        if (existingConfig) {
          for (const [k, v] of Object.entries(existingConfig)) {
            if (!(k in configDraft)) configDraft[k] = v;
          }
        }
      }
      // 清理占位 null（render_engine 解绑后不应留下空键）
      if (configDraft.render_engine === null) delete configDraft.render_engine;
      if (configDraft.viewer_params === undefined) delete configDraft.viewer_params;

      if (Object.keys(configDraft).length > 0) {
        payload.config = configDraft;
      } else if (editingMenu) {
        // 编辑时所有 config 项都被清空 → 显式下发空对象，否则后端保留旧值导致解绑失败
        payload.config = {};
      }
      // 新增菜单且无任何 config → 不发送 config 字段（后端用默认值 {}）

      if (editingMenu) {
        const url = `/nav-menus/${editingMenu.id}`;
        console.log('[NavMenu Save] PUT', url, JSON.stringify(payload));
        await apiFetch(url, { method: 'PUT', body: JSON.stringify(payload) } as any);
        message.success('菜单已更新');
      } else {
        console.log('[NavMenu Save] POST /nav-menus', JSON.stringify(payload));
        await apiFetch('/nav-menus', { method: 'POST', body: JSON.stringify(payload) } as any);
        message.success('菜单已创建');
      }
      // ★ 引擎绑定变更后失效解析缓存（默认 30s TTL），否则官网需等缓存过期才生效
      invalidateEngineCache();
      // ★ 通知前台 App.tsx 重新拉 navItems，使新引擎绑定/布局立即生效
      window.dispatchEvent(new Event('navmenu:updated'));
      setDrawerOpen(false);
      fetchMenus();
    } catch (err: any) {
      if (err?.errorFields) return; // 表单验证错误
      console.error('[NavMenu Save Error]', err);
      // 尝试从响应体中读取详细错误
      const detail = err?.response?.detail || err?.message || '未知错误';
      message.error('保存失败: ' + detail);
    }
  };

  // 一键切换到模板模式（清除 page_component）
  const switchToTemplateMode = async (menu: NavMenuItem) => {
    // 如果已有 template_id，直接切换
    if (menu.template_id) {
      try {
        await apiFetch(`/nav-menus/${menu.id}`, { method: 'PUT', body: JSON.stringify({ page_component: null }) } as any);
        message.success(`「${menu.label?.zh || menu.route}」已切换到模板模式`);
        fetchMenus();
      } catch (err: any) {
        message.error('切换失败: ' + (err?.message || ''));
      }
      return;
    }
    // 没有 template_id，弹出模板选择器
    setPendingSwitchMenu(menu);
    setSelectedTemplateId('');
    setTemplateSelectOpen(true);
  };

  // 确认模板选择并切换到模板模式
  const confirmTemplateSelect = async () => {
    if (!pendingSwitchMenu || !selectedTemplateId) {
      message.warning('请选择一个模板');
      return;
    }
    try {
      await apiFetch(`/nav-menus/${pendingSwitchMenu.id}`, {
        method: 'PUT',
        body: JSON.stringify({ template_id: selectedTemplateId, page_component: null }),
      } as any);
      message.success(`「${pendingSwitchMenu.label?.zh || pendingSwitchMenu.route}」已切换到模板模式`);
      setTemplateSelectOpen(false);
      setPendingSwitchMenu(null);
      fetchMenus();
    } catch (err: any) {
      message.error('切换失败: ' + (err?.message || ''));
    }
  };

  // 删除
  const handleDelete = async (id: string) => {
    try {
      await apiFetch(`/nav-menus/${id}`, { method: 'DELETE' } as any);
      message.success('菜单已删除');
      fetchMenus();
    } catch (err: any) {
      message.error('删除失败: ' + (err?.message || ''));
    }
  };

  // 切换可见性
  const toggleVisibility = async (menu: NavMenuItem) => {
    try {
      await apiFetch(`/nav-menus/${menu.id}`, { method: 'PUT', body: JSON.stringify({ is_visible: !menu.is_visible }) } as any);
      message.success(`菜单已${menu.is_visible ? '隐藏' : '显示'}`);
      fetchMenus();
    } catch (err: any) {
      message.error('操作失败: ' + (err?.message || ''));
    }
  };

  // 列定义
  const columns: TableColumnsType<NavMenuItem> = [
    {
      title: '排序', dataIndex: 'sort_order', key: 'sort_order', width: 60,
    },
    {
      title: '显示名称', key: 'label', width: 160,
      render: (_, record) => (
        <Space>
          {record.icon && <span>{record.icon}</span>}
          <span>{record.label?.zh || record.label?.en || '-'}</span>
        </Space>
      ),
    },
    {
      title: '路由', dataIndex: 'route', key: 'route', width: 160,
      render: (v: string) => <code style={{ fontSize: 12 }}>{v}</code>,
    },
    {
      title: '运行模式', key: 'mode', width: 110,
      render: (_, record) => {
        if (record.template_id && !record.page_component) {
          return <Tag color="purple">模板模式</Tag>;
        }
        if (record.page_component && !record.template_id) {
          return <Tag color="blue">组件模式</Tag>;
        }
        if (record.page_component && record.template_id) {
          return <Tag color="orange">混合模式</Tag>;
        }
        return <Tag color="red">待配置</Tag>;
      },
    },
    {
      title: '页面组件', dataIndex: 'page_component', key: 'page_component', width: 120,
      render: (v: string | null) => v ? <Tag color="blue">{v}</Tag> : <Tag color="default">—</Tag>,
    },
    {
      title: '模板绑定', dataIndex: 'template_id', key: 'template_id', width: 150,
      render: (v: string | null) => {
        if (!v) return <Tag>未绑定</Tag>;
        const tpl = templates.find(t => t.id === v);
        return <Tag color="purple">{tpl?.name || v.slice(0, 8)}</Tag>;
      },
    },
    {
      // 阶段 4：一览菜单级引擎绑定，便于发现「哪些菜单被锁死在旧版本」
      title: '渲染引擎', key: 'render_engine', width: 150,
      render: (_, record) => {
        const re = (record.config as any)?.render_engine as NavEngineConfig | undefined;
        if (!re?.engine_key) return <Tag color="default">跟随全局</Tag>;
        const disp = engines.find(e => e.engine_key === re.engine_key)?.display_name || re.engine_key;
        const label = disp === re.engine_key ? re.engine_key : `${disp}（${re.engine_key}）`;
        if (re.viewer_path) {
          return <Tooltip title={re.viewer_path}><Tag color="magenta">{label} · 自定义路径</Tag></Tooltip>;
        }
        return re.version
          ? <Tag color="gold">{label}@{re.version}</Tag>
          : <Tag color="green">{label} · 最新 stable</Tag>;
      },
    },
    {
      title: '可见', dataIndex: 'is_visible', key: 'is_visible', width: 60,
      render: (v: boolean, record) => (
        <Switch size="small" checked={v} onChange={() => toggleVisibility(record)} />
      ),
    },
    {
      title: '需登录', dataIndex: 'auth_required', key: 'auth_required', width: 70,
      render: (v: boolean) => v ? <Tag color="orange">是</Tag> : <Tag>否</Tag>,
    },
    {
      title: '操作', key: 'actions', width: 240, fixed: 'right' as const,
      render: (_, record) => (
        <Space size="small">
          <Tooltip title="编辑"><Button size="small" icon={<EditOutlined />} onClick={() => openEdit(record)} /></Tooltip>
          {record.template_id ? (
            <Popconfirm
              title={`确定将「${record.label?.zh || record.route}」切换到模板模式？`}
              description={record.page_component ? '切换后页面将使用模板引擎渲染，遗留组件将被移除' : '该菜单已在模板模式下'}
              onConfirm={() => switchToTemplateMode(record)}
              okText={record.page_component ? '切换' : '确认'}
            >
              <Tooltip title={record.page_component ? '切换到模板模式' : '已在模板模式'}>
                <Button size="small" type="primary" ghost={!!record.page_component}>{record.page_component ? '激活模板' : '✓ 模板'}</Button>
              </Tooltip>
            </Popconfirm>
          ) : (
            <Tooltip title="绑定模板并切换到模板模式">
              <Button size="small" type="primary" ghost onClick={() => switchToTemplateMode(record)}>绑定模板</Button>
            </Tooltip>
          )}
          <Popconfirm title="确定删除此菜单？" onConfirm={() => handleDelete(record.id)}>
            <Tooltip title="删除"><Button size="small" danger icon={<DeleteOutlined />} /></Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* 紧凑标题栏 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: 12,
        }}
      >
        <Space><MenuOutlined /> <span style={{ fontWeight: 600, fontSize: 16 }}>导航菜单管理</span></Space>
        <Space>
          <Tooltip title="刷新"><Button icon={<ReloadOutlined />} onClick={fetchMenus} size="small" /></Tooltip>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => openEdit(null)} size="small">新增菜单</Button>
        </Space>
      </div>
      <Card size="small" bordered bodyStyle={{ padding: '12px 16px' }}>
        <UnifiedTable
          storageKey="admin_nav_menu_list"
          columns={columns}
          dataSource={menus}
          rowKey="id"
          loading={loading}
          scroll={{ x: 1100 }}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total: number) => `共 ${total} 条`,
            pageSizeOptions: [10, 20, 50],
          }}
        />
      </Card>

      <Drawer
        id="nav-menu-drawer"
        title={editingMenu ? `编辑官网导航 - ${editingMenu.label?.zh || editingMenu.label || editingMenu.route}` : '新增官网导航'}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        width={560}
        destroyOnHidden
        extra={
          <Button type="primary" onClick={handleSave}>保存</Button>
        }
      >
        <Form form={form} layout="vertical" size="small">
          <Tabs
            defaultActiveKey="basic"
            size="small"
            items={[
              {
                key: 'basic',
                label: '基本信息',
                children: (
                  <>
                    <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                      官网导航采用扁平结构（不支持子菜单），字段已精简到最低需要。
                      所有字段均已贯通前后端：写入数据库 + 前端导航渲染实时生效。
                    </div>

                    {/* 中文名称 + 英文名称（双语标题，存储为 JSON 多语言） */}
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="label_zh" label="中文名称" rules={[{ required: true, message: '请输入中文名称' }]}>
                          <Input placeholder="如：画廊" />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="label_en" label="英文名称" tooltip="存储在 label.en，浏览器语言切换为英文时显示">
                          <Input placeholder="如：Gallery" />
                        </Form.Item>
                      </Col>
                    </Row>

                    {/* 图标 + 排序 */}
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="icon" label="图标" tooltip="支持 emoji（如 🏭）或 iconify ID（如 mdi:factory）。官网导航用 emoji 即可">
                          <Input placeholder="如：🏭" maxLength={10} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="sort_order" label="排序" tooltip="数字越小越靠前。保存后立即生效">
                          <InputNumber min={0} style={{ width: '100%' }} />
                        </Form.Item>
                      </Col>
                    </Row>

                    {/* 路由路径 + 页面标题 */}
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="route" label="路由路径" rules={[{ required: true, message: '请输入路由' }]}>
                          <Input placeholder="如：/gallery" />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="page_title" label="页面标题" tooltip="浏览器标签页标题，留空则用中文名称">
                          <Input placeholder="浏览器标签页标题" />
                        </Form.Item>
                      </Col>
                    </Row>

                    {/* 绑定模板 + 页面组件（双模渲染二选一：templateId 优先，page_component 兜底） */}
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="template_id" label="绑定模板" tooltip="绑定后使用模板引擎渲染（推荐用于结构化页面）；留空则使用遗留组件模式">
                          <Select
                            allowClear
                            placeholder="留空 = 使用遗留组件模式"
                            options={templates.map(t => ({ value: t.id, label: t.name }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="page_component" label="页面组件（硬编码）"
                          tooltip={
                            <span>
                              <strong>官网导航页面要渲染的 React 组件（Legacy = 来自早期硬编码路由）</strong>
                              <br />• 选 <code>templateId</code> 后此项被忽略（模板模式优先）
                              <br />• 选此项后，菜单点击会渲染对应的硬编码页面（HomePage/GalleryPage/ShowcasePage 等）
                              <br />• 与「组件注册表 Key」不同：这里是固定 5 个页面
                            </span>
                          }
                        >
                          <Select
                            allowClear
                            showSearch
                            placeholder="选择硬编码页面（HomePage/GalleryPage/ShowcasePage 等）"
                            options={PAGE_COMPONENT_OPTIONS}
                          />
                        </Form.Item>
                      </Col>
                    </Row>

                    {/* 可见 */}
                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="is_visible" label="可见" valuePropName="checked" tooltip="关闭后官网导航栏隐藏该菜单（直接访问路由仍生效）">
                          <Switch />
                        </Form.Item>
                      </Col>
                    </Row>
                  </>
                ),
              },
              {
                key: 'layout',
                label: '布局属性',
                children: (
                  <>
                    <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                      以下属性存储在菜单的 config 字段中，控制前端页面的布局和交互行为。
                    </div>

                    <Tabs
                      size="small"
                      type="card"
                      defaultActiveKey="basic"
                      items={[
                        {
                          key: 'basic',
                          label: '基础布局',
                          children: (
                            <>
                              {/* Gallery 布局 */}
                              <Form.Item
                                name="gallery_layout"
                                label="Gallery 布局"
                                tooltip="仅对画廊类页面生效（gallery / supersplat-gallery）。选中的布局 key 存储在 config.gallery_layout"
                              >
                                <Select
                                  allowClear
                                  placeholder="默认：使用全局画廊布局"
                                  options={galleryLayoutOptions.map(o => ({ value: o.key, label: `${o.name} (${o.key})` }))}
                                />
                              </Form.Item>

                              {/* 外部链接 URL */}
                              <Form.Item
                                name="external_url"
                                label="外部链接 URL"
                                tooltip="选填。填了则点击导航直接整页跳转，不经过 React 渲染。优先级高于路由渲染。存储在 config.external_url"
                              >
                                <Input placeholder="如 /app/streamed-sog/（留空 = 用内部路由渲染）" />
                              </Form.Item>
                            </>
                          ),
                        },
                        {
                          key: 'card',
                          label: '卡片网格',
                          children: (
                            <>
                              <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                                控制画廊/卡片布局页面的卡片尺寸和加载策略。
                              </div>

                              {/* 卡片宽高 */}
                              <Row gutter={16}>
                                <Col span={12}>
                                  <Form.Item
                                    name="card_height"
                                    label="卡片高度 (px)"
                                    tooltip="卡片网格中每个模型卡片的高度，默认 260。范围 160~600"
                                  >
                                    <InputNumber min={160} max={600} step={20} placeholder="260" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={12}>
                                  <Form.Item
                                    name="card_width"
                                    label="卡片宽度 (px)"
                                    tooltip="卡片网格中每个模型卡片的宽度，留空 = 自适应（网格列宽）。范围 160~800"
                                  >
                                    <InputNumber min={160} max={800} step={20} placeholder="自适应" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                              </Row>

                              {/* 显示海报占位 / 悬浮才加载 / 悬浮自动预览 */}
                              <Row gutter={16}>
                                <Col span={8}>
                                  <Form.Item name="show_poster" label="显示海报占位" valuePropName="checked" tooltip="未加载完成前显示海报图（默认开）">
                                    <Switch defaultChecked />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item name="hover_load" label="悬浮才加载" valuePropName="checked" tooltip="鼠标移上去才加载 iframe，避免多 WebGL 同开卡死（默认开）">
                                    <Switch defaultChecked />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item name="lazy_load" label="滚动懒加载" valuePropName="checked"
                                    tooltip="基于 IntersectionObserver：3+ 列布局默认开启，2- 列默认关闭。开启后页面顶部出现「全部加载」按钮">
                                    <Switch />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item name="hover_preview" label="悬浮显示预览按钮" valuePropName="checked" tooltip="鼠标悬浮在模型卡片上时，是否显示「全屏预览」按钮（默认开）。关闭后需点击卡片才能打开全屏。">
                                    <Switch defaultChecked />
                                  </Form.Item>
                                </Col>
                              </Row>
                            </>
                          ),
                        },
                        {
                          key: 'switcher',
                          label: '模型切换面板',
                          children: (
                            <>
                              <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                                控制页面右侧/左侧可切换模型的侧边栏。Gallery 页面和卡片网格布局均生效。
                              </div>

                              {/* 显示模型切换侧边栏 + 位置选择 */}
                              <Row gutter={16}>
                                <Col span={12}>
                                  <Form.Item
                                    name="show_model_switcher"
                                    label="显示模型切换面板"
                                    valuePropName="checked"
                                    tooltip="是否显示可切换模型的侧边栏（与 supersplat viewer 一致）。Gallery 页面和卡片网格布局均生效。关闭后两处页面的模型切换面板与入口按钮全部隐藏。"
                                  >
                                    <Switch defaultChecked />
                                  </Form.Item>
                                </Col>
                                <Col span={12}>
                                  <Form.Item
                                    name="model_switcher_side"
                                    label="面板位置"
                                    tooltip="模型切换面板显示在哪一侧。Gallery 页面和卡片网格布局均生效。默认右侧。"
                                  >
                                    <Select
                                      placeholder="默认：右侧"
                                      options={[
                                        { value: 'right', label: '右侧 (right)' },
                                        { value: 'left', label: '左侧 (left)' },
                                      ]}
                                    />
                                  </Form.Item>
                                </Col>
                              </Row>

                              {/* 面板 X/Y 坐标偏移 + 预览按钮 */}
                              <Row gutter={16}>
                                <Col span={11}>
                                  <Form.Item
                                    name="model_switcher_x"
                                    label="面板 X 坐标 (px)"
                                    tooltip="模型切换面板相对默认位置的横向偏移。正数向右，负数向左。默认 0。"
                                  >
                                    <InputNumber step={10} placeholder="0" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={11}>
                                  <Form.Item
                                    name="model_switcher_y"
                                    label="面板 Y 坐标 (px)"
                                    tooltip="模型切换面板相对默认位置的纵向偏移。正数向下，负数向上。默认 0。"
                                  >
                                    <InputNumber step={10} placeholder="0" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={2} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 8 }}>
                                  <Tooltip title="新窗口打开对应官网页面，保存本对话框后可立即看到面板坐标效果">
                                    <Button
                                      size="small"
                                      icon={<ExportOutlined />}
                                      disabled={!editingMenu?.route}
                                      onClick={() => {
                                        if (editingMenu?.route) {
                                          window.open(editingMenu.route, '_blank', 'noopener,noreferrer');
                                        }
                                      }}
                                    >
                                      预览
                                    </Button>
                                  </Tooltip>
                                </Col>
                              </Row>

                              {/* 面板宽高 + 折叠控制（2026-08-06 扩展） */}
                              <Row gutter={16}>
                                <Col span={8}>
                                  <Form.Item
                                    name="model_switcher_width"
                                    label="面板宽度 (px)"
                                    tooltip="默认 220。范围 120~600"
                                  >
                                    <InputNumber min={120} max={600} step={20} placeholder="220" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item
                                    name="model_switcher_height"
                                    label="面板高度 (px)"
                                    tooltip="默认 0 = 自适应占满父容器。>0 时固定像素"
                                  >
                                    <InputNumber min={0} max={2000} step={50} placeholder="0 (自适应)" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={4}>
                                  <Form.Item
                                    name="model_switcher_collapsed"
                                    label="默认折叠"
                                    valuePropName="checked"
                                    tooltip="开启后进入页面时面板自动收起，只显示一条触发条；hover 触发条可展开"
                                  >
                                    <Switch defaultChecked={false} />
                                  </Form.Item>
                                </Col>
                                <Col span={4}>
                                  <Form.Item
                                    name="model_switcher_auto_collapse"
                                    label="空闲自动收起"
                                    valuePropName="checked"
                                    tooltip="开启后 1.5s 无操作自动折叠回去，需先开启默认折叠才生效"
                                  >
                                    <Switch defaultChecked={false} />
                                  </Form.Item>
                                </Col>
                              </Row>
                            </>
                          ),
                        },
                        {
                          key: 'annotation',
                          label: '3D 标注编辑器',
                          children: (
                            <>
                              <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                                以下配置仅对 page_component = "annotation-editor" 的 3D 标注编辑器页面生效。
                              </div>

                              {/* 默认模型ID */}
                              <Form.Item
                                name="default_model_id"
                                label="默认模型ID"
                                tooltip="标注编辑器默认加载的模型ID。留空则使用第一个可用模型。存储在 config.default_model_id"
                              >
                                <Input placeholder="如 3d-butterfly（留空 = 第一个可用模型）" />
                              </Form.Item>

                              {/* 允许编辑 */}
                              <Form.Item
                                name="editable"
                                label="允许编辑标注"
                                valuePropName="checked"
                                tooltip="是否允许用户在编辑器里添加/编辑/删除标注。关闭则只读展示标注。默认开启。"
                              >
                                <Switch defaultChecked />
                              </Form.Item>

                              {/* 预置标注 JSON */}
                              <Form.Item
                                name="annotations_json"
                                label="预置标注 JSON"
                                tooltip="可选。JSON 数组，预置标注（后台预设，打开即显示）。每个标注：{title, description, position:[x,y,z], color}。留空则用模型自身 metadata_json.annotations。"
                              >
                                <Input.TextArea
                                  rows={4}
                                  placeholder='[{"title":"示例标注","description":"描述内容","position":[0,0.3,0],"color":"#22c55e"}]'
                                />
                              </Form.Item>
                            </>
                          ),
                        },
                      ]}
                    />
                  </>
                ),
              },
              {
                key: 'engine',
                label: '渲染引擎',
                children: (
                  <>
                    <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                      绑定该菜单页面使用的 3D 渲染引擎版本，存储在 <code>config.render_engine</code>。
                      <br />
                      优先级：URL <code>?engine=</code> &gt; <strong>本菜单绑定</strong> &gt; 后台全局 stable 策略 &gt; 内置兜底。
                      <br />
                      留空 = 不绑定，跟随全局策略（推荐，便于统一升级）。
                    </div>

                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item
                          name="engine_key"
                          label="渲染引擎"
                          tooltip="列出后台已注册的引擎，status=disabled 的引擎不可选。留空 = 跟随全局策略。"
                        >
                          <Select
                            allowClear
                            placeholder="留空 = 跟随全局 stable 策略"
                            onChange={(v?: string) => {
                              setEngineKey(v || '');
                              // 切换引擎后旧版本号必然失效，清空避免存入非法组合
                              form.setFieldsValue({ engine_version: undefined });
                            }}
                            options={Array.from(new Set(engines.map(e => e.engine_key))).map(k => {
                              const first = engines.find(e => e.engine_key === k);
                              const disp = first?.display_name || k;
                              const status = first?.status || 'unknown';
                              // ★ 仅真正 disabled 的引擎不可选；stable/beta 均可绑定
                              const isDisabled = status === 'disabled';
                              return {
                                value: k,
                                disabled: isDisabled,
                                label: (
                                  <span>
                                    {disp === k ? k : `${disp}（${k}）`}
                                    {isDisabled && <Tag color="default" style={{ marginLeft: 6, fontSize: 11 }}>{status}</Tag>}
                                  </span>
                                ),
                              };
                            })}
                          />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item
                          name="engine_version"
                          label="锁定版本"
                          tooltip="留空 = 自动使用该引擎优先级最高的 stable 版本（引擎升级后自动跟进，推荐）。锁定后若该版本被下架，前端会自动回退到该引擎的 stable 版本。"
                        >
                          <Select
                            allowClear
                            disabled={!engineKey}
                            placeholder={engineKey ? '留空 = 自动用最新 stable' : '请先选择引擎'}
                            options={engines
                              .filter(e => e.engine_key === engineKey)
                              .sort((a, b) => b.priority - a.priority)
                              .map(e => ({
                                value: e.version,
                                disabled: e.status === 'disabled',
                                label: (
                                  <span>
                                    {e.version}（{e.engine_kind} · priority {e.priority}）
                                    {e.status === 'disabled' && <Tag color="default" style={{ marginLeft: 6, fontSize: 11 }}>{e.status}</Tag>}
                                  </span>
                                ),
                              }))}
                          />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Form.Item
                      name="engine_viewer_path"
                      label="自定义 Viewer 路径（高级兜底）"
                      tooltip={
                        <span>
                          <strong>仅当版本表中没有「渲染引擎」所选 engine_key 时</strong>才会采用此路径。
                          通常留空即可，让后台按 engine_key + version 自动从版本表解析。
                          必须以 / 开头（相对路径）或为完整 http(s) 地址。
                        </span>
                      }
                      rules={[
                        {
                          validator: (_, v?: string) => {
                            if (!v || !v.trim()) return Promise.resolve();
                            const s = v.trim();
                            if (s.startsWith('/') || /^https?:\/\//i.test(s)) return Promise.resolve();
                            return Promise.reject(new Error('必须以 / 开头，或为完整 http(s):// 地址'));
                          },
                        },
                      ]}
                    >
                      <Input placeholder="通常留空，由版本表自动解析（兜底场景：自定义外部引擎）" />
                    </Form.Item>

                    <div style={{ marginTop: 16 }}>
                      <div style={{ marginBottom: 8, fontWeight: 500 }}>引擎属性（菜单级全局配置）</div>
                      <div style={{ color: '#888', fontSize: 12, marginBottom: 12 }}>
                        设置该菜单下所有模型渲染时的默认 viewer 参数。留空则使用引擎版本自身属性。
                      </div>
                      <ViewerParamsForm value={viewerParams} onChange={setViewerParams} />
                    </div>

                    {engines.length === 0 && (
                      <div style={{ padding: '8px 12px', background: '#fff7e6', border: '1px solid #ffd591', borderRadius: 4, marginTop: 8 }}>
                        <div style={{ color: '#d46b08', fontWeight: 600, marginBottom: 4 }}>
                          ⚠ 未获取到引擎版本
                        </div>
                        <div style={{ fontSize: 12, color: '#874d00' }}>
                          请检查：① 后端服务是否运行（localhost:8000）；② 是否已登录（localStorage 有 access_token）；③ 后端 /api/v1/render-engines 接口是否正常返回。
                        </div>
                        <Button size="small" type="link" onClick={fetchEngines}>点此重试</Button>
                      </div>
                    )}
                    {engines.length > 0 && (
                      <div style={{ fontSize: 11, color: '#666', marginTop: 6 }}>
                        共 {engines.length} 个引擎版本（仅 stable 可绑定）：
                        {engines.filter(e => e.status === 'stable').map(e =>
                          <Tag key={e.engine_key} color="green" style={{ marginLeft: 4 }}>{e.display_name || e.engine_key}</Tag>
                        )}
                      </div>
                    )}
                  </>
                ),
              },
              {
                key: 'advanced',
                label: '高级设置',
                children: (
                  <>
                    <Alert
                      type="info"
                      showIcon
                      style={{ marginBottom: 12 }}
                      message="官网导航为扁平结构，仅下列通用字段有效"
                      description="后台菜单专属字段（目录类型、组件注册表 Key、重定向、红点角标等）在本页面已隐藏，避免数据混淆。如需配置后台管理菜单，请到「后台菜单管理」。"
                    />

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8' }}>权限 / 终端</Divider>

                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="auth_required" label="需要登录" tooltip="数据库字段 auth_required：开启后该菜单需登录用户才能访问（前端路由守卫将消费此字段）">
                          <Switch />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="terminal" label="终端" tooltip="数据库字段 terminal：web=PC 端，app=移动端。前端目前未按 terminal 区分渲染目标，仅作数据记录">
                          <Select
                            options={[
                              { label: 'Web (PC)', value: 'web' },
                              { label: 'App (移动)', value: 'app' },
                            ]}
                          />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8', marginTop: 8 }}>侧边栏显示</Divider>

                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="is_hidden" label="侧边栏隐藏" tooltip="数据库字段 is_hidden：开启后该菜单不在官网顶部导航栏显示（前端导航组件将消费此字段）">
                          <Radio.Group>
                            <Radio value={false}>显示</Radio>
                            <Radio value={true}>隐藏</Radio>
                          </Radio.Group>
                        </Form.Item>
                      </Col>
                    </Row>

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8', marginTop: 8 }}>路由参数 (route_params)</Divider>

                    <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                      可选。JSON 对象，绑定到路由的动态参数（如 <code>{"{\"id\":\"123\"}"}</code>），目前前端路由层暂未消费。
                    </div>
                    <Form.Item name="route_params" tooltip="数据库字段 route_params：JSON 对象，预留给后续动态路由参数">
                      <Input.TextArea rows={3} placeholder='如：{"id":"123"}' />
                    </Form.Item>
                  </>
                ),
              },
            ]}
          />
        </Form>
      </Drawer>

      {/* 模板选择弹窗（当点击「绑定模板」且未设置 template_id 时触发） */}
      <Modal
        title={`选择模板 — ${pendingSwitchMenu?.label?.zh || pendingSwitchMenu?.route || ''}`}
        open={templateSelectOpen}
        onOk={confirmTemplateSelect}
        onCancel={() => { setTemplateSelectOpen(false); setPendingSwitchMenu(null); }}
        okText="确认切换"
        cancelText="取消"
        okButtonProps={{ disabled: !selectedTemplateId }}
      >
        <div style={{ marginBottom: 16 }}>
          请选择一个模板绑定到该菜单。切换后页面将由 <strong>模板引擎</strong> 渲染。
        </div>
        <Select
          style={{ width: '100%' }}
          placeholder="请选择模板..."
          value={selectedTemplateId || undefined}
          onChange={setSelectedTemplateId}
          options={templates.map(t => ({ value: t.id, label: t.name }))}
        />
      </Modal>
    </div>
  );
};

export default NavMenuManagement;
