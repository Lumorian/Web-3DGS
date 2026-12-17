/**
 * AdminMenuManagement — 后台菜单管理（动态管控）
 *
 * 仿 FastAPIAdmin 系统管理→菜单管理：
 *  - Tabs 切换作用域（后台菜单 admin / 官网导航 website）
 *  - 树形表格：序号/菜单名称(树形)/类型/标题/权限/终端/状态/排序/路由/操作
 *  - 工具栏：新增 / 刷新 / 展开收起
 *  - 搜索：菜单名称 / 状态
 *  - 新增/编辑弹窗（Drawer 风格 Modal + Tabs）：
 *      ① 基础信息：类型/名称(中英)/图标/父级/路由/页面标题/组件Key/绑定模板/遗留组件/权限/终端/重定向/排序/状态/隐藏/缓存/角标
 *      ② 布局属性：Gallery布局/外部链接/3D-SOG实验室/模型切换面板/3D标注编辑器  （保留原 NavMenuManagement 的开发成果）
 *      ③ 渲染引擎：引擎/锁定版本/自定义Viewer路径  （保留原 NavMenuManagement 的开发成果）
 *      ④ 高级设置
 *
 * 数据来自 GET /nav-menus?scope=xxx，写入即生效，侧边栏实时更新（AdminLayout 动态拉取）。
 * 注意：axios 仅对「响应」做 snake→camel，请求不转换，故保存时必须显式构造 snake_case 字段名。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { Tabs, Button, Tag, Input, Select, Modal, Form, Radio, InputNumber, Space, Popconfirm, TreeSelect, Tooltip, Empty, Row, Col, Divider, Switch, Card, Statistic, Progress, Alert,  } from 'antd';
import { message } from '@/shared/message';
import {
  PlusOutlined, DeleteOutlined, EditOutlined,
  NodeIndexOutlined, SearchOutlined, ReloadOutlined, AppstoreOutlined,
  ExportOutlined, FolderOutlined, FolderOpenOutlined, LinkOutlined, TagsOutlined, CopyOutlined,
} from '@ant-design/icons';
import axiosInstance from '../../core/providers/axios';
import { componentKeyToRoute, iconMap } from '../../core/menu/registry';
import { fetchGalleryLayouts, DEFAULT_LAYOUTS, type LayoutConfig } from '@/pages/Gallery/gallery.api';
import { invalidateEngineCache } from '@/core/template/resolveViewer';

// ===== 图标选择器（内联弹窗）=====
const ICON_NAMES = Object.keys(iconMap);
const IconPicker: React.FC<{ value?: string | null; onChange?: (v: string) => void }> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const IconComp = value ? iconMap[value] : null;
  const list = useMemo(
    () => ICON_NAMES.filter((n) => n.toLowerCase().includes(search.toLowerCase())),
    [search],
  );
  return (
    <>
      <Space>
        <Button onClick={() => setOpen(true)} icon={IconComp ? <IconComp /> : <AppstoreOutlined />}>
          {value || '选择图标'}
        </Button>
        {value && <Button type="link" danger onClick={() => onChange?.('')}>清除</Button>}
      </Space>
      <Modal title="选择图标" open={open} onCancel={() => setOpen(false)} footer={null} width={560}>
        <Input
          placeholder="搜索图标，如 Dashboard / Setting"
          prefix={<SearchOutlined />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ marginBottom: 12 }}
          allowClear
        />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8, maxHeight: 320, overflow: 'auto' }}>
          {list.map((name) => {
            const C = iconMap[name];
            return (
              <Tooltip title={name} key={name}>
                <div
                  onClick={() => { onChange?.(name); setOpen(false); }}
                  style={{
                    height: 44, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    borderRadius: 8, cursor: 'pointer', fontSize: 18,
                    border: value === name ? '1px solid #667eea' : '1px solid #f0f0f0',
                    background: value === name ? 'rgba(102,126,234,0.08)' : '#fff',
                  }}
                >
                  {C ? <C /> : null}
                </div>
              </Tooltip>
            );
          })}
        </div>
      </Modal>
    </>
  );
};

// ===== 类型 / 状态 渲染 =====
const MENU_TYPE_TAG = { 0: <Tag color="orange">目录</Tag>, 1: <Tag color="blue">菜单</Tag>, 2: <Tag>按钮</Tag> };
const TERMINAL_TAG = { web: <Tag color="blue">Web</Tag>, app: <Tag color="green">App</Tag> };

// 组件注册表 key 选项（供表单下拉）
const COMPONENT_KEY_OPTIONS = Object.keys(componentKeyToRoute).map((k) => ({ label: k, value: k }));

// ★ 2026-08-06：硬编码页面组件选项（来自早期路由表，提取为 LEGACY_PAGE_MAP 映射表）
//   历史：这些页面原本直接写死在 React 路由（<Route path="/gallery" component={GalleryPage} />）
//   为了支持后台动态菜单配置，从路由表提取成映射表，让菜单项能按 page_component 字符串动态选页面。
//   命名 Legacy 是指「来自早期路由的页面」，不是「要废弃」。
//   与「动态注册组件」（componentKey，react.lazy 任意新增组件）相对：硬编码组件只能从下面 5 个选。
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

interface MenuRow {
  id?: string;
  parentId: string | null;
  label: any;
  icon: string | null;
  route: string;
  pageTitle: string | null;
  scope: string;
  menuType: number;
  componentKey: string | null;
  templateId: string | null;
  pageComponent: string | null;
  perms: string | null;
  redirect: string | null;
  terminal: string;
  isHidden: boolean;
  alwaysShow: boolean;
  keepAlive: boolean;
  showBadge: boolean;
  routeParams: any;
  sortOrder: number;
  isVisible: boolean;
  children?: MenuRow[];
  config?: Record<string, any> | null;
}

interface RenderEngineRecord {
  id?: string;
  // ★ axios interceptor 自动把后端 snake_case 转 camelCase（providers/axios.ts:158 transformKeys），
  //   TS 接口必须用 camelCase 否则运行时字段全是 undefined（如下拉框始终空）
  engineKey: string;
  version: string;
  engineKind: string;
  viewerPath: string | null;
  status: string;
  priority: number;
  displayName?: string;
}

const AdminMenuManagement: React.FC = () => {
  const [scope, setScope] = useState<'admin' | 'website' | 'directory'>('admin');
  const [data, setData] = useState<MenuRow[]>([]);
  const [flatList, setFlatList] = useState<MenuRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [searchName, setSearchName] = useState('');
  const [searchStatus, setSearchStatus] = useState<number | undefined>();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MenuRow | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<React.Key[]>([]);
  const [form] = Form.useForm();

  // 编辑抽屉所需的辅助数据（保留原 NavMenuManagement 的引擎/模板/布局能力）
  const [templates, setTemplates] = useState<Array<{ id: string; name: string }>>([]);
  const [engines, setEngines] = useState<RenderEngineRecord[]>([]);
  const [engineKey, setEngineKey] = useState<string>('');
  const [galleryLayoutOptions, setGalleryLayoutOptions] = useState<Array<{ key: string; name: string }>>([]);

  // ★ 修复 antd useForm warning: openCreate/openEdit 设置 form 值时 Form 还未挂载，
  //   改为先把值暂存 ref，等 Modal 挂载后再 setFieldsValue
  const pendingValuesRef = useRef<Record<string, any> | null>(null);
  useEffect(() => {
    if (modalOpen && pendingValuesRef.current) {
      form.setFieldsValue(pendingValuesRef.current);
      pendingValuesRef.current = null;
    }
  }, [modalOpen, form]);

  const fetchMenus = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await axiosInstance.get('/nav-menus', {
        params: { scope, include_hidden: true },
      });
      const tree = resp.data?.data || [];

      // ★ 禁用项自动排到末尾（每层都按「启用 → 禁用」分组，组内保持 sort_order 升序）
      // 避免禁用的菜单夹在启用的中间，影响操作视线
      const sortByStatus = (nodes: any[]): any[] => {
        const enabled = nodes.filter((n) => n.isVisible !== false);
        const disabled = nodes.filter((n) => n.isVisible === false);
        const byOrder = (a: any, b: any) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        return [
          ...enabled.sort(byOrder),
          ...disabled.sort(byOrder),
        ].map((n) => (n.children ? { ...n, children: sortByStatus(n.children) } : n));
      };
      const sortedTree = sortByStatus(tree);

      setData(sortedTree);
      const flat: MenuRow[] = [];
      const walk = (nodes: any[]) => {
        for (const n of nodes) {
          flat.push(n);
          if (n.children) walk(n.children);
        }
      };
      walk(sortedTree);
      setFlatList(flat);
    } catch (e: any) {
      message.error('加载菜单失败：' + (e?.message || ''));
    } finally {
      setLoading(false);
    }
  }, [scope]);

  // 模板选项
  const fetchTemplates = useCallback(async () => {
    try {
      const resp = await axiosInstance.get('/website-templates', { params: { status: 'published', page_size: 100 } });
      const list = resp.data?.data || [];
      setTemplates(list.map((t: any) => ({ id: t.id, name: t.name })));
    } catch { /* 静默 */ }
  }, []);

  // ★ 渲染引擎（拉取所有引擎，含 beta/disabled 让管理员可见完整选项）
  //   axios 在 5xx 时会自动弹 "服务器内部错误，请稍后重试"（见 providers/axios.ts:245），
  //   所以这里只处理业务逻辑；500 类错误由 axios interceptor 统一处理。
  const fetchEngines = useCallback(async () => {
    try {
      const resp = await axiosInstance.get('/render-engines', { params: { page_size: 100 } });
      const list = resp.data?.data || [];
      setEngines(Array.isArray(list) ? list : []);
    } catch { /* axios interceptor 已弹错误提示 */ }
  }, []);

  // Gallery 布局选项
  const fetchGalleryLayoutsOpts = useCallback(async () => {
    try {
      const res = await fetchGalleryLayouts();
      // ★ 合并：后端 layouts + 前端 DEFAULT_LAYOUTS（后端没有的，前端兜底补全，确保 'sog-lab' 等新选项可见）
      const merged: Record<string, LayoutConfig> = { ...DEFAULT_LAYOUTS, ...(res?.value?.layouts || {}) };
      setGalleryLayoutOptions(
        Object.entries(merged).map(([key, cfg]: [string, LayoutConfig]) => ({ key, name: cfg.name })),
      );
    } catch { /* 静默 */ }
  }, []);

  useEffect(() => { fetchMenus(); }, [fetchMenus]);
  useEffect(() => {
    fetchTemplates(); fetchEngines(); fetchGalleryLayoutsOpts();
  }, [fetchTemplates, fetchEngines, fetchGalleryLayoutsOpts]);

  // 过滤（搜索）
  const filteredData = useMemo(() => {
    if (!searchName && searchStatus === undefined) return data;
    const match = (n: MenuRow): boolean => {
      const nameOk = !searchName || (typeof n.label === 'string' ? n.label : n.label?.zh || '').includes(searchName);
      const statusOk = searchStatus === undefined || (searchStatus === 1 ? n.isVisible : !n.isVisible);
      const childMatch = n.children ? n.children.filter(match).length > 0 : false;
      return (nameOk && statusOk) || childMatch;
    };
    return data.filter(match);
  }, [data, searchName, searchStatus]);

  const openCreate = (parentId?: string | null) => {
    setEditing(null);
    setEngineKey('');
    setModalOpen(true);
    // ★ 修复 antd warning: "useForm instance is not connected to any Form element"
    //   推迟到 Modal 挂载后再 setFieldsValue（useEffect 监听 modalOpen 变化）
    pendingValuesRef.current = {
      // ★ 默认「目录」类型：后台菜单通常先建目录再挂子菜单；
      //   目录不需要 route（route 仅在「菜单」类型时必填），避免误建空 route 菜单。
      menuType: 0,
      scope,
      terminal: 'web',
      isVisible: true,
      isHidden: false,
      alwaysShow: false,
      keepAlive: false,
      showBadge: false,
      routeParams: '',
      showPoster: true,
      hoverLoad: true,
      lazyLoad: false,  // false = 用自动判断（≥3 列开启）
      hoverPreview: true,
      showModelSwitcher: true,
      editable: true,
      modelSwitcherSide: 'right',
      modelSwitcherX: 0,
      modelSwitcherY: 0,
      sortOrder: (flatList.length + 1),
      parentId: parentId ?? null,
      label: { zh: '', en: '' },
    };
  };

  const openEdit = (row: MenuRow) => {
    setEditing(row);
    const cfg = (row.config as Record<string, any>) || {};
    // ★ 2026-08-06 修复（更正）：响应拦截器 transformKeys 递归把后端 JSONB 内 snake_case 全转 camelCase，
    //   所以 row.config 实际是 camelCase 键（cardHeight/modelSwitcherX/renderEngine 等）。
    //   之前我误判为「不转嵌套字段」改成 snake_case，导致永远 undefined。修复：读 camelCase。
    const re = cfg.renderEngine as { engineKey?: string; version?: string; viewerPath?: string } | undefined;
    setEngineKey(re?.engineKey || '');
    setModalOpen(true);
    // ★ 推迟到 Modal 挂载后再 setFieldsValue，避免 antd warning: useForm not connected
    pendingValuesRef.current = {
      ...row,
      // ★ 显式设置 menuType，确保编辑时 Radio.Group 正确回显目录/菜单类型
      menuType: row.menuType ?? (row.children?.length ? 0 : 1),
      label: typeof row.label === 'string' ? { zh: row.label, en: '' } : row.label,
      isVisible: row.isVisible !== false,
      isHidden: row.isHidden || false,
      alwaysShow: row.alwaysShow || false,
      keepAlive: row.keepAlive || false,
      showBadge: row.showBadge || false,
      routeParams: typeof row.routeParams === 'string'
        ? row.routeParams
        : (row.routeParams ? JSON.stringify(row.routeParams, null, 2) : ''),
      // 布局属性（★ 2026-08-06：读 camelCase，因为响应拦截器 transformKeys 已转 JSONB 内 snake→camel）
      galleryLayout: cfg.galleryLayout,
      externalUrl: cfg.externalUrl,
      cardHeight: cfg.cardHeight,
      cardWidth: cfg.cardWidth,
      showPoster: cfg.showPoster !== false,
      hoverLoad: cfg.hoverLoad !== false,
      lazyLoad: cfg.lazyLoad === true,
      hoverPreview: cfg.hoverPreview !== false,
      showModelSwitcher: cfg.showModelSwitcher !== false,
      modelSwitcherSide: cfg.modelSwitcherSide || 'right',
      modelSwitcherX: cfg.modelSwitcherX ?? 0,
      modelSwitcherY: cfg.modelSwitcherY ?? 0,
      // ★ 2026-08-06：面板宽高 + 折叠 + 自动收起
      modelSwitcherWidth: typeof cfg.modelSwitcherWidth === 'number' ? cfg.modelSwitcherWidth : undefined,
      modelSwitcherHeight: typeof cfg.modelSwitcherHeight === 'number' ? cfg.modelSwitcherHeight : undefined,
      modelSwitcherCollapsed: cfg.modelSwitcherCollapsed === true,
      modelSwitcherAutoCollapse: cfg.modelSwitcherAutoCollapse === true,
      defaultModelId: cfg.defaultModelId || '',
      editable: cfg.editable !== false,
      annotationsJson: typeof cfg.annotationsJson === 'string'
        ? cfg.annotationsJson
        : (cfg.annotationsJson ? JSON.stringify(cfg.annotationsJson, null, 2) : ''),
      // 渲染引擎
      engineKey: re?.engineKey || '',
      engineVersion: re?.version || undefined,
      engineViewerPath: re?.viewerPath || '',
    };
  };

  // 构造 snake_case 请求体（axios 请求不转换，必须手写）
  const buildPayload = (values: any) => {
    const configDraft: Record<string, any> = {};
    const setIf = (k: string, v: any) => { if (v !== undefined && v !== null && v !== '') configDraft[k] = v; };

    // 布局属性
    // ★ 2026-08-06 修复：改为「始终写入」，避免「选了保存后改不回来」的体验问题。
    //   此前 show_poster/hover_load/hover_preview/show_model_switcher/editable 用「=== false 才写」，
    //   lazy_load 用「=== true 才写」——导致：把开关设为 false 后想改回 true，payload 不写 → 数据库保留 false → 前端永远 false。
    //   现改为：显式 boolean 一律写入（Form 里 Switch 必有值 true/false），数字字段填了才写、留空清空该键。
    setIf('gallery_layout', values.galleryLayout);
    setIf('external_url', values.externalUrl);
    if (typeof values.cardHeight === 'number') configDraft.card_height = values.cardHeight;
    else delete configDraft.card_height;
    if (typeof values.cardWidth === 'number' && values.cardWidth > 0) configDraft.card_width = values.cardWidth;
    else delete configDraft.card_width;
    // 开关字段：Switch 一定返回 boolean，始终写入，保证「关了能改回开」
    if (typeof values.showPoster === 'boolean') configDraft.show_poster = values.showPoster;
    if (typeof values.hoverLoad === 'boolean') configDraft.hover_load = values.hoverLoad;
    if (typeof values.lazyLoad === 'boolean') configDraft.lazy_load = values.lazyLoad;
    if (typeof values.hoverPreview === 'boolean') configDraft.hover_preview = values.hoverPreview;
    if (typeof values.showModelSwitcher === 'boolean') configDraft.show_model_switcher = values.showModelSwitcher;
    if (values.modelSwitcherSide) configDraft.model_switcher_side = values.modelSwitcherSide;
    if (typeof values.modelSwitcherX === 'number') configDraft.model_switcher_x = values.modelSwitcherX;
    if (typeof values.modelSwitcherY === 'number') configDraft.model_switcher_y = values.modelSwitcherY;
    // ★ 2026-08-06：面板宽高 + 折叠 + 自动收起
    if (typeof values.modelSwitcherWidth === 'number' && values.modelSwitcherWidth > 0) {
      configDraft.model_switcher_width = values.modelSwitcherWidth;
    } else {
      delete configDraft.model_switcher_width;
    }
    if (typeof values.modelSwitcherHeight === 'number' && values.modelSwitcherHeight > 0) {
      configDraft.model_switcher_height = values.modelSwitcherHeight;
    } else {
      delete configDraft.model_switcher_height;
    }
    if (typeof values.modelSwitcherCollapsed === 'boolean') configDraft.model_switcher_collapsed = values.modelSwitcherCollapsed;
    if (typeof values.modelSwitcherAutoCollapse === 'boolean') configDraft.model_switcher_auto_collapse = values.modelSwitcherAutoCollapse;
    if (values.defaultModelId) configDraft.default_model_id = values.defaultModelId;
    else delete configDraft.default_model_id;
    if (typeof values.editable === 'boolean') configDraft.editable = values.editable;
    if (values.annotationsJson && values.annotationsJson.trim()) {
      try {
        JSON.parse(values.annotationsJson);
        configDraft.annotations_json = values.annotationsJson;
      } catch {
        throw new Error('预置标注 JSON 格式错误');
      }
    }
    // 渲染引擎
    if (values.engineKey) {
      configDraft.render_engine = {
        engine_key: values.engineKey,
        version: values.engineVersion || undefined,
        viewer_path: values.engineViewerPath || undefined,
      };
    }

    // 编辑模式：保留 config 中表单未覆盖的其它字段
    // ★ 2026-08-06 修复：editing.config 已被 transformKeys 转成 camelCase，要先转回 snake_case 才能与 configDraft 合并
    if (editing?.config) {
      const camelToSnake = (k: string) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
      for (const [k, v] of Object.entries(editing.config)) {
        const snakeK = camelToSnake(k);
        if (!(snakeK in configDraft)) configDraft[snakeK] = v;
      }
    }

    const isBackendMenu = scope === 'admin';

    // ★ 菜单名称兜底：zh / en / route 三级兜底，保证侧边栏显示名称永不为空
    //   （旧逻辑：用户只填 en 时中文界面 label 为空 → 目录"看不见"）
    const rawLabel = values.label || {};
    const zhText = (typeof rawLabel === 'string' ? rawLabel : rawLabel?.zh || '').trim();
    const enText = (typeof rawLabel === 'string' ? '' : rawLabel?.en || '').trim();
    const fallback = values.route || '未命名菜单';
    const safeLabel = {
      zh: zhText || enText || fallback,
      en: enText || zhText || fallback,
    };

    const payload: Record<string, any> = {
      scope,
      // 后台菜单用表单选的目录/菜单类型；官网导航为扁平结构，强制视为菜单类型(1)
      menu_type: isBackendMenu ? (values.menuType ?? 1) : 1,
      label: safeLabel,
      icon: values.icon || null,
      route: values.route,
      page_title: values.pageTitle || null,
      parent_id: values.parentId || null,
      // 作用域隔离：官网导航不携带后台专属字段，避免数据混淆
      component_key: isBackendMenu ? (values.componentKey || null) : null,
      template_id: values.templateId || null,
      page_component: values.pageComponent || null,
      perms: isBackendMenu ? (values.perms || null) : null,
      terminal: values.terminal || 'web',
      redirect: isBackendMenu ? (values.redirect || null) : null,
      sort_order: values.sortOrder ?? 0,
      is_visible: values.isVisible !== false,
      is_hidden: values.isHidden || false,
      always_show: isBackendMenu ? (values.alwaysShow || false) : false,
      keep_alive: isBackendMenu ? (values.keepAlive || false) : false,
      show_badge: isBackendMenu ? (values.showBadge || false) : false,
      route_params: values.routeParams && values.routeParams.trim()
        ? (() => { try { return JSON.parse(values.routeParams); } catch { return null; } })()
        : null,
    };
    if (Object.keys(configDraft).length > 0) payload.config = configDraft;
    return payload;
  };

  // ★ 防重复提交锁
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (saving) return;  // 防止重复点击
    setSaving(true);
    try {
      const values = await form.validateFields();
      // ★ 路由标准化：去空格 + 小写（与后端一致）；目录类型无需路由
      if (values.route) values.route = values.route.trim().toLowerCase();
      const payload = buildPayload(values);
      let savedId: string | undefined;
      if (editing?.id) {
        await axiosInstance.put(`/nav-menus/${editing.id}`, payload);
        message.success('更新成功');
        savedId = editing.id;
        // ★ 2026-08-11 打通：保存后写 localStorage，使生成页预览立即切换引擎（无需等 API 轮询）
        try {
          const route = (editing.route || '').trim().toLowerCase();
          if (route && payload.config?.render_engine) {
            localStorage.setItem('navmenu:engine:' + route, JSON.stringify(payload.config.render_engine));
          }
        } catch { /* ignore */ }
      } else {
        const res = await axiosInstance.post('/nav-menus', payload);
        message.success('创建成功');
        savedId = res?.data?.data?.id || res?.data?.id;
      }
      invalidateEngineCache();
      // ★ 通知前台 App.tsx 重新拉 navItems，使新引擎绑定/布局立即生效
      window.dispatchEvent(new Event('navmenu:updated'));
      setModalOpen(false);
      await fetchMenus();
      // ★ 保存后自动展开父级链并高亮，确保新/改的节点立刻可见（不再需手动展开排查）
      if (savedId) {
        const node = flatList.find((n) => n.id === savedId);
        if (node?.parentId) {
          setExpandedKeys((prev) => (prev.includes(node.parentId as React.Key) ? prev : [...prev, node.parentId as React.Key]));
        }
      }
    } catch (e: any) {
      // ★ 前端表单校验失败（antd validateFields 抛 errorFields，无 response）：
      //   此时字段已自动标红并显示各自 message，这里给出整体提示避免"点了没反应"
      if (e?.errorFields && Array.isArray(e.errorFields)) {
        const missed = e.errorFields.map((f: any) => f.errors?.[0]).filter(Boolean).join('；');
        message.warning('请先完善标红的必填项：' + (missed || '存在未填项'));
        return;
      }
      // ★ 友好的错误提示：把后端业务错误转成人话，避免"提交后莫名 500 / 用户不知情"
      const isConnError = !e?.response && (e?.code === 'ERR_NETWORK' || e?.message?.includes('Network Error') || e?.message?.includes('connect'));
      if (isConnError) {
        message.error('保存失败：无法连接后端服务（请确认后端已启动，端口 8000）');
        return;
      }
      const status = e?.response?.status;
      const detail = e?.response?.data?.detail;
      // 422 = 后端字段校验失败（前端校验竟漏了）；409/400 = 业务冲突（如路由重复）
      if (status === 422 && Array.isArray(detail)) {
        const first = detail[0];
        const loc = (first?.loc || []).filter((x: any) => x !== 'body').join('.');
        message.error(`字段校验未通过：${loc || ''} ${first?.msg || ''}`.trim());
        return;
      }
      if (status === 409 || status === 400) {
        const text = typeof detail === 'string' ? detail : (detail?.[0]?.msg || '请求被拒绝');
        message.error('保存被拒绝：' + text);
        return;
      }
      if (status === 500) {
        message.error('保存失败：服务器内部错误（请查看后端日志 uvicorn.log 定位）');
        return;
      }
      message.error('保存失败：' + (typeof detail === 'string' ? detail : (e?.message || '')));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await axiosInstance.delete(`/nav-menus/${id}`);
      message.success('删除成功');
      fetchMenus();
    } catch (e: any) {
      message.error('删除失败：' + (e?.message || ''));
    }
  };

  const handleToggleVisible = async (row: MenuRow) => {
    try {
      await axiosInstance.put(`/nav-menus/${row.id}`, { is_visible: !row.isVisible });
      fetchMenus();
    } catch (e: any) {
      message.error('操作失败：' + (e?.message || ''));
    }
  };

  const toggleExpandAll = () => {
    if (expandedKeys.length > 0) {
      setExpandedKeys([]);
    } else {
      setExpandedKeys(flatList.filter((n) => n.children && n.children.length && n.id).map((n) => n.id as React.Key));
    }
  };

  // ★ 收集某节点的所有子孙 id（含自身），用于编辑时禁用「自身 + 子孙」作为父级，避免循环引用
  const collectDescendantIds = useCallback((nodeId: string): Set<string> => {
    const ids = new Set<string>([nodeId]);
    const walk = (id: string) => {
      flatList.forEach((n) => {
        if (n.parentId === id && n.id && !ids.has(n.id)) {
          ids.add(n.id);
          walk(n.id);
        }
      });
    };
    walk(nodeId);
    return ids;
  }, [flatList]);

  const parentOptions = useMemo(() => {
    // 编辑时：禁用自身及子孙；父级只能是同 scope 的「目录类型(menuType=0)」顶级/目录菜单
    const forbidden = editing ? collectDescendantIds(editing.id as string) : new Set<string>();
    const opts: any[] = [{ title: '无（顶级）', value: '', key: '' }];
    flatList.forEach((n) => {
      if (n.scope && n.scope !== scope) return; // 跨 scope 不可互作父级
      // ★ 修复（2026-08-08）：父级只能选「目录类型」(menuType=0)，不能选「菜单」或「按钮」
      //   用户明确要求：父级菜单列表只能是顶级目录列表
      if (n.menuType === 0) {
        opts.push({
          title: typeof n.label === 'string' ? n.label : n.label?.zh,
          value: n.id,
          key: n.id,
          disabled: forbidden.has(n.id || ''), // ★ 自身/子孙禁用，防止循环父级
        });
      }
    });
    return opts;
  }, [flatList, scope, editing, collectDescendantIds]);

  const columns = [
    { title: '序号', width: 60, render: (_: any, __: any, i: number) => i + 1 },
    {
      title: '菜单名称', dataIndex: 'label', key: 'label',
      render: (label: any, row: MenuRow) => {
        const IconComp = row.icon ? iconMap[row.icon] : null;
        const l = typeof label === 'string' ? { zh: label, en: '' } : label || {};
        const txt = l.zh || l.en || row.route || '未命名';
        const hasChildren = !!row.children?.length;
        const isExpanded = expandedKeys.includes(row.id || '');
        // ★ 展开箭头紧贴菜单名称前面（参考 FastAPIAdmin 风格）
        const expandArrow = hasChildren ? (
          <span
            onClick={(e) => {
              e.stopPropagation();
              if (isExpanded) {
                setExpandedKeys(expandedKeys.filter(k => k !== (row.id || '')));
              } else {
                setExpandedKeys([...expandedKeys, row.id || '']);
              }
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: 14,
              height: 14,
              marginRight: 6,
              cursor: 'pointer',
              color: '#8c8c8c',
              fontSize: 10,
              transition: 'transform .2s ease',
              transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
              flexShrink: 0,
            }}
          >
            ▶
          </span>
        ) : <span style={{ width: 20, display: 'inline-block' }} />;
        return <Space style={{ flexWrap: 'nowrap' }}>{expandArrow}{IconComp ? <IconComp /> : null}<span>{txt}</span></Space>;
      },
    },
    { title: '类型', dataIndex: 'menuType', key: 'menuType', width: 90, render: (t: number) => MENU_TYPE_TAG[t as 0 | 1 | 2] },
    { title: '菜单标题', dataIndex: 'pageTitle', key: 'pageTitle', render: (v: string, row: MenuRow) => v || (typeof row.label === 'string' ? row.label : row.label?.zh) },
    { title: '权限标识', dataIndex: 'perms', key: 'perms', render: (v: string) => v || <span style={{ color: '#bbb' }}>-</span> },
    { title: '终端', dataIndex: 'terminal', key: 'terminal', width: 90, render: (t: string) => TERMINAL_TAG[t as 'web' | 'app'] },
    {
      title: '状态', dataIndex: 'isVisible', key: 'isVisible', width: 90,
      render: (v: boolean) => v ? <Tag color="green">启用</Tag> : <Tag color="red">禁用</Tag>,
    },
    { title: '排序', dataIndex: 'sortOrder', key: 'sortOrder', width: 70 },
    { title: '路由名称', dataIndex: 'route', key: 'route', render: (v: string) => <code style={{ fontSize: 12 }}>{v}</code> },
    {
      title: '操作', key: 'action', width: 180,
      render: (_: any, row: MenuRow) => (
        <Space size={4}>
          <Tooltip title="添加子菜单"><Button type="link" size="small" icon={<NodeIndexOutlined />} onClick={() => openCreate(row.id)} /></Tooltip>
          <Tooltip title="编辑"><Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(row)} /></Tooltip>
          <Popconfirm title="确认删除该菜单及其子菜单？" onConfirm={() => handleDelete(row.id!)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />} />
          </Popconfirm>
          <Tooltip title={row.isVisible ? '禁用' : '启用'}>
            <Button type="link" size="small" onClick={() => handleToggleVisible(row)}>{row.isVisible ? '禁用' : '启用'}</Button>
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <div>
      {/* ★ 布局（2026-08-06）：第一行 Tabs（官网导航/后台菜单），第二行 搜索/操作按钮 */}
      <Tabs
        activeKey={scope}
        onChange={(k) => setScope(k as 'admin' | 'website' | 'directory')}
        items={[
          { key: 'website', label: '官网导航' },
          { key: 'admin', label: '后台菜单' },
          { key: 'directory', label: <><FolderOutlined /> 项目目录管理</> },
        ]}
        style={{ marginBottom: 12 }}
      />

      {/* ★ 项目目录管理页签（仅当 scope === 'directory' 时显示） */}
      {scope === 'directory' && <DirectoryManagementPanel />}

      <UnifiedTable
        storageKey="admin_nav_menus"
        sortable={false}
        rowKey="id"
        columns={columns}
        dataSource={filteredData}
        loading={loading}
        pagination={{
          pageSize: 10,
          showSizeChanger: true,
          showQuickJumper: true,
          showTotal: (total: number) => `共 ${total} 个顶层菜单`,
          pageSizeOptions: [10, 20, 50],
          // ★ 树形数据分页按「顶层节点」计数，子节点随父级展开，不会被拆散到不同页
        }}
        expandable={{
          expandedRowKeys: expandedKeys,
          onExpandedRowsChange: (keys) => setExpandedKeys([...keys]),
          defaultExpandAllRows: false,
          // ★ 隐藏默认展开图标（已在菜单名称列 render 中自定义了 ▶ 箭头）
          showExpandColumn: false,
          indentSize: 20,
        }}
        emptyText={<Empty description="暂无菜单，点击右上角『新增』创建" />}
        toolbar={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Input
              placeholder="搜索菜单名称"
              prefix={<SearchOutlined />}
              value={searchName}
              onChange={(e) => setSearchName(e.target.value)}
              style={{ width: 200 }}
              allowClear
            />
            <Select
              placeholder="状态"
              value={searchStatus}
              onChange={(v) => setSearchStatus(v)}
              style={{ width: 120 }}
              allowClear
              options={[{ label: '启用', value: 1 }, { label: '禁用', value: 0 }]}
            />
            <Button onClick={() => { setSearchName(''); setSearchStatus(undefined); }}>重置</Button>
          </div>
        )}
        actions={(
          <Space>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openCreate(null)}>新增</Button>
            <Button icon={<ReloadOutlined />} onClick={fetchMenus}>刷新</Button>
            <Button onClick={toggleExpandAll}>{expandedKeys.length ? '收起' : '展开'}</Button>
          </Space>
        )}
      />

      {/* 新增/编辑弹窗（仿 FastAPIAdmin + 保留原配置页签） */}
      <Modal
        title={editing ? `编辑${scope === 'website' ? '官网导航' : scope === 'directory' ? '项目目录' : '后台菜单'} - ${typeof editing.label === 'string' ? editing.label : editing.label?.zh}` : `新增${scope === 'website' ? '官网导航' : scope === 'directory' ? '项目目录' : '后台菜单'}`}
        open={modalOpen}
        onOk={handleSave}
        onCancel={() => setModalOpen(false)}
        width={720}
        okText="保存"
        cancelText="取消"
        destroyOnHidden
      >
        <Form form={form} layout="vertical" requiredMark>
          <Tabs
            defaultActiveKey="basic"
            size="small"
            items={[
              {
                key: 'basic',
                label: '基础信息',
                children: (
                  <>
                    {/* 菜单类型仅后台菜单有意义（目录/菜单）；官网导航为扁平结构，强制为菜单类型，隐藏此控件避免混淆 */}
                    {scope === 'admin' && (
                      <Form.Item name="menuType" label="菜单类型" rules={[{ required: true }]}>
                        <Radio.Group optionType="button" buttonStyle="solid">
                          <Radio value={0}>目录</Radio>
                          <Radio value={1}>菜单</Radio>
                        </Radio.Group>
                      </Form.Item>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 16px' }}>
                      <Form.Item name={['label', 'zh']} label="菜单名称" rules={[{ required: true, message: '请输入菜单名称' }]}>
                        <Input placeholder="如：模型管理" />
                      </Form.Item>
                      <Form.Item name={['label', 'en']} label="菜单标题(EN)">
                        <Input placeholder="如：Model Management" />
                      </Form.Item>

                      <Form.Item name="icon" label="图标">
                        <IconPicker />
                      </Form.Item>
                      <Form.Item name="parentId" label="父级菜单">
                        <TreeSelect
                          treeData={parentOptions}
                          placeholder="选择父级目录（仅显示目录类型）"
                          allowClear
                          treeDefaultExpandAll
                        />
                      </Form.Item>

                      {/* ★ 路由路径：仅「菜单」类型必填；「目录」类型无需路由（自动隐藏）。
                          用 shouldUpdate 监听 menuType，动态切换 required 与 hidden，避免
                          建目录时被迫填一个无意义的 route（旧逻辑导致空 route 菜单点不开）。 */}
                      <Form.Item noStyle shouldUpdate={(p, c) => p.menuType !== c.menuType}>
                        {({ getFieldValue }) => {
                          const isMenu = getFieldValue('menuType') === 1;
                          return (
                            <Form.Item
                              name="route"
                              label="路由路径"
                              hidden={!isMenu}
                              rules={isMenu ? [{ required: true, message: '请输入路由路径' }] : []}
                            >
                              {/* ★ 用 Space.Compact 替代已废弃的 addonBefore（antd v5 警告）
                                  修饰符 "/" 用 antd Input prefix prop（v5 推荐方式，非废弃），
                                  prefix 不会拦截 form bind，主 Input 仍绑 form 'route' 字段 */}
                              <Input
                                prefix={<span style={{ color: '#999' }}>/</span>}
                                placeholder="admin/models"
                                onBlur={(e) => {
                                  const val = e.target.value.trim();
                                  if (val && !val.startsWith('/')) {
                                    form.setFieldValue('route', '/' + val);
                                  }
                                }}
                              />
                            </Form.Item>
                          );
                        }}
                      </Form.Item>
                      <Form.Item name="pageTitle" label="页面标题">
                        <Input placeholder="浏览器标签页标题" />
                      </Form.Item>

                      {/* ★ 路由渲染字段按作用域分流（消除「后台菜单 + 官网导航」字段混排的杂乱）：
                          后台菜单 → componentKey（动态路由）+ perms + redirect
                          官网导航 → templateId / pageComponent（互斥二选一）
                      */}
                      {scope === 'admin' ? (
                        <>
                          <Form.Item name="componentKey" label="组件注册表 Key"
                            tooltip="可选。先建菜单占位，组件开发完成后再回来绑定。留空则菜单仍可见，页面显示空白占位。">
                            <Select placeholder="可选：稍后绑定组件" options={COMPONENT_KEY_OPTIONS} allowClear showSearch />
                          </Form.Item>
                          <Form.Item name="perms" label="权限标识" tooltip="留空=所有用户可见">
                            <Input placeholder="如：model:review" />
                          </Form.Item>
                        </>
                      ) : (
                        <>
                          {/* ★ 官网导航：templateId 与 pageComponent 互斥二选一（隐式必填）。
                              用 shouldUpdate 监听两者，未填任一则标红 * 并提示，避免提交后存成无效导航却无提示。 */}
                          <Form.Item noStyle shouldUpdate={(p, c) => p.templateId !== c.templateId || p.pageComponent !== c.pageComponent}>
                            {({ getFieldValue }) => {
                              const hasTpl = !!getFieldValue('templateId');
                              const hasComp = !!getFieldValue('pageComponent');
                              const need = !(hasTpl || hasComp);
                              return (
                                <Form.Item
                                  name="templateId"
                                  label="绑定模板"
                                  required={need}
                                  tooltip="官网导航：绑定后使用模板引擎渲染（结构化页面）。与「页面组件」二选一必填"
                                  rules={need ? [{ required: true, message: '请至少填写「绑定模板」或「页面组件」之一' }] : []}
                                >
                                  <Select allowClear placeholder="留空 = 使用遗留页面组件" options={templates.map((t) => ({ value: t.id, label: t.name }))} />
                                </Form.Item>
                              );
                            }}
                          </Form.Item>
                          <Form.Item noStyle shouldUpdate={(p, c) => p.templateId !== c.templateId || p.pageComponent !== c.pageComponent}>
                            {({ getFieldValue }) => {
                              const hasTpl = !!getFieldValue('templateId');
                              const hasComp = !!getFieldValue('pageComponent');
                              const need = !(hasTpl || hasComp);
                              return (
                                <Form.Item
                                  name="pageComponent"
                                  label="页面组件（硬编码）"
                                  required={need}
                                  tooltip={
                                    <span>
                                      选 <strong>官网导航页面</strong>要渲染的 React 组件（Legacy = 来自早期硬编码路由）。
                                      <br />• 与「组件注册表 Key」(componentKey) 不同：这里只能选下面 5 个固定页面（HomePage/GalleryPage/SuperSplatGalleryPage/ShowcasePage/UploadPage）
                                      <br />• componentKey 用 react.lazy 任意新增组件（后台/管理界面用）
                                      <br />• 与「绑定模板」二选一必填（留空 = 不指定，走默认路由或外部链接）
                                    </span>
                                  }
                                  rules={need ? [{ required: true, message: '请至少填写「绑定模板」或「页面组件」之一' }] : []}
                                >
                                  <Select allowClear placeholder="选择硬编码页面（HomePage/GalleryPage/ShowcasePage 等）" options={PAGE_COMPONENT_OPTIONS} showSearch />
                                </Form.Item>
                              );
                            }}
                          </Form.Item>
                        </>
                      )}

                      <Form.Item name="sortOrder" label="排序">
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                      <Form.Item name="isVisible" label="状态" rules={[{ required: true }]}>
                        <Radio.Group>
                          <Radio value={true}>启用</Radio>
                          <Radio value={false}>禁用</Radio>
                        </Radio.Group>
                      </Form.Item>
                    </div>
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
                              <Form.Item
                                name="galleryLayout"
                                label="Gallery 布局"
                                tooltip="仅对画廊类页面生效。选中的布局 key 存储在 config.gallery_layout"
                              >
                                <Select allowClear placeholder="默认：使用全局画廊布局"
                                  options={galleryLayoutOptions.map((o) => ({ value: o.key, label: `${o.name} (${o.key})` }))} />
                              </Form.Item>

                              <Form.Item
                                name="externalUrl"
                                label="外部链接 URL"
                                tooltip="填了则点击导航直接整页跳转，不经过 React 渲染。优先级高于路由渲染。存储在 config.external_url"
                              >
                                <Input placeholder="如 /app/streamed-sog/（留空 = 用内部路由渲染）" />
                              </Form.Item>
                            </>
                          ),
                        },
                        {
                          key: 'sog',
                          label: '3D-SOG 实验室',
                          children: (
                            <>
                              <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                                控制 SOG 实验室页面的卡片尺寸和加载策略。
                              </div>

                              <Row gutter={16}>
                                <Col span={12}>
                                  <Form.Item name="cardHeight" label="卡片高度 (px)" tooltip="SOG 实验室每个模型卡片的高度，默认 260。范围 160~600">
                                    <InputNumber min={160} max={600} step={20} placeholder="260" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={12}>
                                  <Form.Item name="cardWidth" label="卡片宽度 (px)" tooltip="SOG 实验室每个模型卡片的宽度，留空 = 自适应（网格列宽）。范围 160~800">
                                    <InputNumber min={160} max={800} step={20} placeholder="自适应" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                              </Row>

                              <Row gutter={16}>
                                <Col span={8}>
                                  <Form.Item name="showPoster" label="显示海报占位" valuePropName="checked" tooltip="未加载完成前显示海报图（默认开）">
                                    <Switch />
                                  </Form.Item>
                                </Col>
<Col span={8}>
                                <Form.Item name="hoverLoad" label="悬浮才加载" valuePropName="checked" tooltip="鼠标移上去才加载 iframe，避免多 WebGL 同开卡死（默认开）">
                                  <Switch />
                                </Form.Item>
                              </Col>
                              <Col span={8}>
                                <Form.Item name="lazyLoad" label="滚动懒加载" valuePropName="checked"
                                  tooltip="基于 IntersectionObserver：3+ 列布局默认开启，2- 列默认关闭。开启后页面顶部出现「全部加载」按钮">
                                  <Switch />
                                </Form.Item>
                              </Col>
                              <Col span={8}>
                                <Form.Item name="hoverPreview" label="悬浮显示预览按钮" valuePropName="checked" tooltip="鼠标悬浮在 SOG 模型卡片上时，是否显示「全屏预览」按钮（默认开）">
                                  <Switch />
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
                                控制页面右侧/左侧可切换模型的侧边栏。Gallery 页面和 3D-SOG 实验室均生效。
                              </div>

                              <Row gutter={16}>
                                <Col span={12}>
                                  <Form.Item name="showModelSwitcher" label="显示模型切换面板" valuePropName="checked"
                                    tooltip="是否显示可切换模型的侧边栏。Gallery 页面和 3D-SOG 实验室均生效。">
                                    <Switch />
                                  </Form.Item>
                                </Col>
                                <Col span={12}>
                                  <Form.Item name="modelSwitcherSide" label="面板位置" tooltip="模型切换面板显示在哪一侧。默认右侧。">
                                    <Select placeholder="默认：右侧"
                                      options={[{ value: 'right', label: '右侧 (right)' }, { value: 'left', label: '左侧 (left)' }]} />
                                  </Form.Item>
                                </Col>
                              </Row>

                              <Row gutter={16}>
                                <Col span={11}>
                                  <Form.Item name="modelSwitcherX" label="面板 X 坐标 (px)" tooltip="模型切换面板相对默认位置的横向偏移。正数向右，负数向左。默认 0。">
                                    <InputNumber step={10} placeholder="0" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={11}>
                                  <Form.Item name="modelSwitcherY" label="面板 Y 坐标 (px)" tooltip="模型切换面板相对默认位置的纵向偏移。正数向下，负数向上。默认 0。">
                                    <InputNumber step={10} placeholder="0" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={2} style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: 8 }}>
                                  <Tooltip title="新窗口打开对应官网页面，保存本对话框后可立即看到面板坐标效果">
                                    <Button
                                      size="small"
                                      icon={<ExportOutlined />}
                                      disabled={!editing?.route}
                                      onClick={() => {
                                        if (editing?.route) {
                                          window.open(editing.route, '_blank', 'noopener,noreferrer');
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
                                  <Form.Item name="modelSwitcherWidth" label="面板宽度 (px)" tooltip="默认 220。范围 120~600">
                                    <InputNumber min={120} max={600} step={20} placeholder="220" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={8}>
                                  <Form.Item name="modelSwitcherHeight" label="面板高度 (px)" tooltip="默认 0 = 自适应占满父容器。>0 时固定像素">
                                    <InputNumber min={0} max={2000} step={50} placeholder="0 (自适应)" style={{ width: '100%' }} />
                                  </Form.Item>
                                </Col>
                                <Col span={4}>
                                  <Form.Item name="modelSwitcherCollapsed" label="默认折叠" valuePropName="checked"
                                    tooltip="开启后进入页面时面板自动收起，只显示一条触发条；hover 触发条可展开">
                                    <Switch />
                                  </Form.Item>
                                </Col>
                                <Col span={4}>
                                  <Form.Item name="modelSwitcherAutoCollapse" label="空闲自动收起" valuePropName="checked"
                                    tooltip="开启后 1.5s 无操作自动折叠回去，需先开启默认折叠才生效">
                                    <Switch />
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

                              <Form.Item name="defaultModelId" label="默认模型ID" tooltip="标注编辑器默认加载的模型ID。留空则使用第一个可用模型。存储在 config.default_model_id">
                                <Input placeholder="如 3d-butterfly（留空 = 第一个可用模型）" />
                              </Form.Item>

                              <Form.Item name="editable" label="允许编辑标注" valuePropName="checked" tooltip="是否允许用户在编辑器里添加/编辑/删除标注。关闭则只读展示标注。默认开启。">
                                <Switch />
                              </Form.Item>

                              <Form.Item name="annotationsJson" label="预置标注 JSON"
                                tooltip='可选。JSON 数组，预置标注。每个标注：{title, description, position:[x,y,z], color}。'>
                                <Input.TextArea rows={4} placeholder='[{"title":"示例标注","description":"描述内容","position":[0,0.3,0],"color":"#22c55e"}]' />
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
                        <Form.Item name="engineKey" label="渲染引擎" tooltip="列出后台已注册的所有引擎（stable/beta 可绑定，disabled/archived 不可选）。留空 = 跟随全局策略。">
                          <Select allowClear placeholder="留空 = 跟随全局 stable 策略"
                            onChange={(v?: string) => { setEngineKey(v || ''); form.setFieldsValue({ engineVersion: undefined }); }}
                            options={Array.from(new Set(engines.map((e) => e.engineKey))).map((k) => {
                              const byKey = engines.filter((e) => e.engineKey === k);
                              const first = byKey[0];
                              // 优先取 stable 版本的 displayName（fallback 到 first/beta，最后到 engine_key）
                              const stableOne = byKey.find((e) => e.status === 'stable');
                              const disp = stableOne?.displayName || first?.displayName || k;
                              // ★ stable 和 beta 都可绑定；仅 disabled/archived 不可选
                              const isBindable = !!stableOne || first?.status === 'beta';
                              const bestStatus = stableOne ? 'stable' : (first?.status || 'unknown');
                              const tagColor = stableOne ? 'green' : (first?.status === 'beta' ? 'blue' : 'default');
                              return {
                                value: k,
                                disabled: !isBindable,
                                label: (
                                  <span>
                                    {disp === k ? k : `${disp}（${k}）`}
                                    <Tag color={tagColor} style={{ marginLeft: 6, fontSize: 11 }}>{bestStatus}</Tag>
                                  </span>
                                ),
                              };
                            })} />
                        </Form.Item>
                      </Col>
                      <Col span={12}>
                        <Form.Item name="engineVersion" label="锁定版本"
                          tooltip="留空 = 自动使用该引擎优先级最高的 stable 版本。锁定后若该版本被下架，前端会自动回退。">
                          <Select allowClear disabled={!engineKey} placeholder={engineKey ? '留空 = 自动用最新 stable' : '请先选择引擎'}
                            options={engines.filter((e) => e.engineKey === engineKey).sort((a, b) => b.priority - a.priority)
                              .map((e) => ({
                                value: e.version,
                                disabled: e.status === 'disabled' || e.status === 'archived',
                                label: (
                                  <span>
                                    {e.version}（{e.engineKind} · priority {e.priority}）
                                    {e.status !== 'stable' && <Tag color={e.status === 'beta' ? 'blue' : 'default'} style={{ marginLeft: 6, fontSize: 11 }}>{e.status}</Tag>}
                                  </span>
                                ),
                              }))} />
                        </Form.Item>
                      </Col>
                    </Row>

                    <Form.Item name="engineViewerPath" label="自定义 Viewer 路径（高级兜底）"
                      tooltip={
                        <span>
                          <strong>仅当版本表中没有「渲染引擎」所选 engine_key 时</strong>才会采用此路径。
                          通常留空即可，让后台按 engine_key + version 自动从版本表解析。
                          必须以 / 开头或为完整 http(s) 地址。
                        </span>
                      }
                      rules={[{ validator: (_: any, v?: string) => {
                        if (!v || !v.trim()) return Promise.resolve();
                        const s = v.trim();
                        if (s.startsWith('/') || /^https?:\/\//i.test(s)) return Promise.resolve();
                        return Promise.reject(new Error('必须以 / 开头，或为完整 http(s):// 地址'));
                      } }]}>
                      <Input placeholder="通常留空，由版本表自动解析（兜底场景：自定义外部引擎）" />
                    </Form.Item>

                    {engines.length === 0 && (
                      <Tag color="warning">未获取到 stable 引擎版本，请先在「渲染引擎管理」中发布版本</Tag>
                    )}
                  </>
                ),
              },
              {
                key: 'advanced',
                label: '高级设置',
                children: (
                  <>
                    <div style={{ marginBottom: 12, fontSize: 12, color: '#888' }}>
                      以下字段已存入数据库（nav_menus 表对应列），但前端渲染管线暂未消费。
                      保留用于将来扩展（如多租户隔离、动态路由参数等），目前仅作数据占位。
                    </div>

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8' }}>侧边栏 / 路由表现</Divider>

                    <Row gutter={16}>
                      <Col span={8}>
                        <Form.Item name="isHidden" label="侧边栏隐藏" tooltip="数据库字段 is_hidden：前端菜单组件暂未按此字段过滤，存值仅为后续扩展准备">
                          <Radio.Group>
                            <Radio value={false}>显示</Radio>
                            <Radio value={true}>隐藏</Radio>
                          </Radio.Group>
                        </Form.Item>
                      </Col>
                      {/* 以下字段仅后台菜单(admin)有效：官网导航为扁平结构，无目录/子菜单概念，隐藏避免数据混淆 */}
                      {scope === 'admin' && (
                        <Col span={8}>
                          <Form.Item name="alwaysShow" label="始终显示根节点" tooltip="数据库字段 always_show：有子菜单时是否始终显示自身，暂未消费">
                            <Radio.Group>
                              <Radio value={false}>否</Radio>
                              <Radio value={true}>是</Radio>
                            </Radio.Group>
                          </Form.Item>
                        </Col>
                      )}
                      {scope === 'admin' && (
                        <Col span={8}>
                          <Form.Item name="keepAlive" label="缓存页面 (keep-alive)" tooltip="数据库字段 keep_alive：前端路由未启用 keep-alive，存值仅为后续扩展准备">
                            <Radio.Group>
                              <Radio value={false}>关闭</Radio>
                              <Radio value={true}>开启</Radio>
                            </Radio.Group>
                          </Form.Item>
                        </Col>
                      )}
                    </Row>

                    {/* 红点角标仅后台菜单有效 */}
                    {scope === 'admin' && (
                      <Row gutter={16}>
                        <Col span={8}>
                          <Form.Item name="showBadge" label="红点角标" tooltip="数据库字段 show_badge：前端菜单未渲染红点角标，存值仅为后续扩展准备">
                            <Radio.Group>
                              <Radio value={false}>否</Radio>
                              <Radio value={true}>是</Radio>
                            </Radio.Group>
                          </Form.Item>
                        </Col>
                      </Row>
                    )}

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8', marginTop: 8 }}>终端 / 重定向</Divider>

                    <Row gutter={16}>
                      <Col span={12}>
                        <Form.Item name="terminal" label="终端" tooltip="数据库字段 terminal：web=PC 端，app=移动端。但前端目前未按 terminal 区分渲染目标，存值仅为后续扩展">
                          <Select options={[{ label: 'Web (PC)', value: 'web' }, { label: 'App (移动)', value: 'app' }]} />
                        </Form.Item>
                      </Col>
                      {/* 重定向仅后台菜单(admin)目录类型可用；官网导航扁平结构，隐藏 */}
                      {scope === 'admin' && (
                        <Col span={12}>
                          <Form.Item name="redirect" label="重定向" tooltip="数据库字段 redirect：目录类型菜单的重定向地址，仅后台菜单目录类型可用，官网导航留空">
                            <Input placeholder="如 /admin/models（目录类型常用）" />
                          </Form.Item>
                        </Col>
                      )}
                    </Row>

                    <Divider orientation="left" style={{ fontSize: 13, color: '#7f92b8', marginTop: 8 }}>路由参数 (route_params)</Divider>

                    <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                      可选。JSON 对象，绑定到路由的动态参数（如 <code>{"{\"id\":\"123\"}"}</code>），目前前端路由层暂未消费。
                    </div>
                    <Form.Item name="routeParams" tooltip="数据库字段 route_params：JSON 对象，预留给后续动态路由参数">
                      <Input.TextArea rows={3} placeholder='如：{"id":"123"}' />
                    </Form.Item>
                  </>
                ),
              },
            ]}
          />
        </Form>
      </Modal>
    </div>
  );
};

// ===== 项目目录管理面板（可视化目录规范） =====
const DirectoryManagementPanel: React.FC = () => {
  // ★ 目录元数据（基于项目实际结构 + 开源社区最佳实践）
  const [searchDir, setSearchDir] = useState('');
  const [selectedDir, setSelectedDir] = useState<string | null>(null);

  interface DirMeta {
    name: string;
    path: string;
    size: string;           // 显示大小（如 "2.2 GB"）
    importance: 'must' | 'should' | 'optional' | 'danger';  // 必须备份 / 建议备份 / 可重建 / 必须排除
    description: string;
    source?: string;        // 来源/原地址
    tags: string[];         // 标签
    children?: DirMeta[];
    fileCount?: number;
    containsModels?: boolean;
  }

  const directoryData: DirMeta[] = [
    {
      name: 'backend/', path: 'backend/', size: '2.2 GB', importance: 'must',
      description: 'Python 后端服务（FastAPI），含 API、数据库、AI 模型推理',
      tags: ['Python', 'FastAPI', 'API'],
      children: [
        { name: 'app/', path: 'backend/app/', size: '180 MB', importance: 'must', description: '核心应用代码：API 路由、业务逻辑、数据库模型', tags: ['核心代码'] },
        { name: 'models/', path: 'backend/models/', size: '857 MB', importance: 'danger', description: '⚠️ AI 模型文件（大体积，不纳入版本控制）', tags: ['模型文件'], containsModels: true },
        { name: 'tests/', path: 'backend/tests/', size: '5.4 MB', importance: 'should', description: '单元测试和集成测试', tags: ['测试'] },
      ],
    },
    {
      name: 'src/web-frontend/', path: 'src/web-frontend/', size: '860 MB', importance: 'must',
      description: 'React 前端应用（Vite + TypeScript + Ant Design）',
      tags: ['React', 'TypeScript', 'Ant Design'],
      children: [
        { name: 'src/', path: 'src/web-frontend/src/', size: '50 MB', importance: 'must', description: '前端源码：组件、页面、状态管理', tags: ['核心代码'] },
        { name: 'node_modules/', path: 'src/web-frontend/node_modules/', size: '810 MB', importance: 'danger', description: '⚠️ npm 依赖包（通过 package.json 可重建）', tags: ['依赖包'] },
      ],
    },
    {
      name: 'src/supersplat/', path: 'src/supersplat/', size: '389 MB', importance: 'must',
      description: 'SuperSplat 编辑器源码（3D 高斯溅射编辑器，Fork 自开源项目）',
      tags: ['3D GS', 'SuperSplat', '开源'],
      source: 'https://github.com/antimatter15/supersplat',
    },
    {
      name: 'src/supersplat-viewer/', path: 'src/supersplat-viewer/', size: '247 MB', importance: 'must',
      description: 'SuperSplat Viewer 查看器（3D 高斯溅射渲染引擎）',
      tags: ['3D GS', 'Viewer', '渲染引擎'],
      source: 'https://github.com/antimatter15/supersplat',
    },
    {
      name: 'services/splat-convert-service/', path: 'services/splat-convert-service/', size: '239 MB', importance: 'optional',
      description: 'Node.js 高斯 Splat 格式转换微服务（PLY→SPZ/SOG/GLB/LOD）',
      tags: ['Node.js', 'Splat', '格式转换'],
    },
    {
      name: 'configs/', path: 'configs/', size: '1.2 MB', importance: 'must',
      description: '环境配置文件（.env、docker-compose 等）',
      tags: ['配置'],
    },
    {
      name: 'node_modules/', path: 'node_modules/', size: '258 MB', importance: 'danger',
      description: '⚠️ 根目录 npm 依赖（monorepo 工具链等）',
      tags: ['依赖包'],
    },
    {
      name: '.venv312/', path: '.venv312/', size: '2.2 GB', importance: 'danger',
      description: '⚠️ Python 虚拟环境（279 个包，可通过 requirements.txt 重建）',
      tags: ['虚拟环境', 'Python'],
    },
    {
      name: 'docs/', path: 'docs/', size: '5 MB', importance: 'should',
      description: '项目文档（需求/设计/技术/开发/部署文档）',
      tags: ['文档'],
    },
    {
      name: 'scripts/', path: 'scripts/', size: '2.4 MB', importance: 'should',
      description: '管理脚本（启动/停止/备份/检查等）',
      tags: ['脚本', '自动化'],
    },
    {
      name: 'miniprogram/', path: 'miniprogram/', size: '30 MB', importance: 'should',
      description: '微信小程序客户端（鸿蒙系统支持）',
      tags: ['小程序', '鸿蒙'],
    },
    {
      name: 'mobile-apps/capacitor-app/', path: 'mobile-apps/capacitor-app/', size: '48 MB', importance: 'should',
      description: 'Capacitor 移动端应用（iOS/Android）',
      tags: ['移动端', 'Capacitor'],
    },
    {
      name: 'vendors/', path: 'vendors/', size: '2.5 GB', importance: 'danger',
      description: '⚠️ 第三方源码学习库（libtorch.zip 等大文件，纯参考不构建）',
      tags: ['第三方', '源码学习'],
    },
    {
      name: 'previews/', path: 'previews/', size: '120 MB', importance: 'optional',
      description: '预览图缓存（可自动重新生成）',
      tags: ['缓存'],
    },
    {
      name: 'uploads/', path: 'uploads/', size: '500 MB+', importance: 'optional',
      description: '用户上传文件（视频抽帧结果、临时文件）',
      tags: ['用户数据', '临时文件'],
    },
    {
      name: 'oldfile/', path: 'oldfile/', size: '10 MB', importance: 'optional',
      description: '已归档的旧版文档（历史记录）',
      tags: ['归档'],
    },
    {
      name: 'artifacts/', path: 'artifacts/', size: '80 MB', importance: 'optional',
      description: '构建产物（PPTX、图片等生成物）',
      tags: ['产物'],
    },
  ];

  // 统计
  const stats = useMemo(() => {
    let must = 0, should = 0, optional = 0, danger = 0, totalSize = 0;
    const count = (d: DirMeta[]) => d.forEach(item => {
      if (item.importance === 'must') must++;
      else if (item.importance === 'should') should++;
      else if (item.importance === 'optional') optional++;
      else danger++;
      totalSize += item.children ? item.children.length : 1;
      if (item.children) count(item.children);
    });
    count(directoryData);
    return { must, should, optional, danger, total: directoryData.length };
  }, []);

  // 过滤
  const filteredData = useMemo(() => {
    if (!searchDir) return directoryData;
    const q = searchDir.toLowerCase();
    return directoryData.filter(d =>
      d.name.toLowerCase().includes(q) || d.description.toLowerCase().includes(q) ||
      d.tags.some(t => t.toLowerCase().includes(q)) ||
      (d.children?.some(c => c.name.toLowerCase().includes(q)) ?? false)
    );
  }, [searchDir]);

  // 重要性颜色映射
  const impColor: Record<string, string> = {
    must: '#16a34a',     // 绿 - 必须备份
    should: '#2563eb',   // 蓝 - 建议备份
    optional: '#ca8a04', // 黄 - 可重建
    danger: '#dc2626',   // 红 - 必须排除
  };
  const impLabel: Record<string, string> = {
    must: '必须备份', should: '建议备份', optional: '可重建', danger: '必须排除',
  };

  const selectedMeta = selectedDir
    ? [...directoryData.flatMap(d => [d, ...(d.children || [])])].find(d => d.path === selectedDir)
    : null;

  return (
    <div style={{ padding: '0 4px' }}>
      {/* 顶部统计卡片 */}
      <Row gutter={12} style={{ marginBottom: 16 }}>
        <Col span={6}>
          <Card size="small" bordered style={{ background: '#f0fdf4', borderColor: '#86efac' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#16a34a' }}>{stats.total}</div>
            <div style={{ fontSize: 12, color: '#666' }}>总目录数</div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" bordered style={{ background: '#f0fdf4', borderColor: '#86efac' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#16a34a' }}>{stats.must} 项</div>
            <div style={{ fontSize: 12, color: '#666' }}>必须备份</div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" bordered style={{ background: '#fef2f2', borderColor: '#fca5a5' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#dc2626' }}>{stats.danger} 项</div>
            <div style={{ fontSize: 12, color: '#666' }}>必须排除</div>
          </Card>
        </Col>
        <Col span={6}>
          <Card size="small" bordered style={{ background: '#fefce8', borderColor: '#fde047' }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: '#ca8a04' }}>{stats.optional} 项</div>
            <div style={{ fontSize: 12, color: '#666' }}>可重建 / 缓存等</div>
          </Card>
        </Col>
      </Row>

      <Row gutter={16}>
        {/* 左侧：目录树 */}
        <Col span={9}>
          <Card
            size="small"
            title={<><FolderOpenOutlined /> 目录树</>}
            extra={
              <Input
                placeholder="搜索目录、功能..."
                prefix={<SearchOutlined />}
                value={searchDir}
                onChange={(e) => setSearchDir(e.target.value)}
                allowClear
                style={{ width: 180 }}
              />
            }
          >
            <div style={{ maxHeight: 520, overflowY: 'auto' }}>
              {filteredData.map(dir => (
                <div key={dir.path} style={{ marginBottom: 4 }}>
                  {/* 一级目录 */}
                  <div
                    onClick={() => setSelectedDir(selectedDir === dir.path ? null : dir.path)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                      borderRadius: 6, cursor: 'pointer', transition: 'all 0.2s',
                      background: selectedDir === dir.path ? '#eff6ff' : 'transparent',
                      borderLeft: `3px solid ${impColor[dir.importance]}`,
                    }}
                    onMouseEnter={(e) => { if (selectedDir !== dir.path) e.currentTarget.style.background = '#f8fafc'; }}
                    onMouseLeave={(e) => { if (selectedDir !== dir.path) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <Tag color={impColor[dir.importance]} style={{ margin: 0, fontSize: 11 }}>
                      {impLabel[dir.importance]}
                    </Tag>
                    <span style={{ fontWeight: 600, flex: 1 }}>{dir.name}</span>
                    <span style={{ fontSize: 11, color: '#94a3b8' }}>{dir.size}</span>
                  </div>
                  {/* 子目录 */}
                  {dir.children?.map(child => (
                    <div
                      key={child.path}
                      onClick={() => setSelectedDir(selectedDir === child.path ? null : child.path)}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px 6px 28px',
                        borderRadius: 4, cursor: 'pointer', transition: 'all 0.2s',
                        background: selectedDir === child.path ? '#eff6ff' : 'transparent',
                        borderLeft: `2px solid ${impColor[child.importance]}`,
                        fontSize: 13,
                      }}
                    >
                      <Tag color={impColor[child.importance]} style={{ margin: 0, fontSize: 10 }}>
                        {child.importance === 'danger' ? '✕' : '○'}
                      </Tag>
                      <span style={{ flex: 1 }}>{child.name}</span>
                      <span style={{ fontSize: 11, color: '#94a3b8' }}>{child.size}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </Card>
        </Col>

        {/* 右侧：详情面板 */}
        <Col span={15}>
          {selectedMeta ? (
            <Card
              size="small"
              title={
                <Space>
                  <FolderOutlined style={{ color: impColor[selectedMeta.importance], fontSize: 18 }} />
                  <span>{selectedMeta.name}</span>
                  <Tag color={impColor[selectedMeta.importance]}>{impLabel[selectedMeta.importance]}</Tag>
                </Space>
              }
            >
              <Row gutter={[16, 12]}>
                <Col span={12}>
                  <Statistic title="大小" value={selectedMeta.size} />
                </Col>
                <Col span={12}>
                  <Statistic
                    title="重要性"
                    value={`${selectedMeta.importance === 'danger' ? '排除' : selectedMeta.importance === 'must' ? '必须' : selectedMeta.importance === 'should' ? '建议' : '可选'}/100`}
                    suffix={<Progress percent={selectedMeta.importance === 'must' ? 90 : selectedMeta.importance === 'should' ? 70 : selectedMeta.importance === 'optional' ? 40 : 0}
                      strokeColor={impColor[selectedMeta.importance]} showInfo={false} size="small" style={{ width: 80 }} />}
                  />
                </Col>
                <Col span={24}>
                  <Divider orientation="left" plain>作用描述</Divider>
                  <p style={{ color: '#334155', lineHeight: 1.8 }}>{selectedMeta.description}</p>
                </Col>
                {selectedMeta.source && (
                  <Col span={24}>
                    <Divider orientation="left" plain><LinkOutlined /> 来源信息</Divider>
                    <a href={selectedMeta.source} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>
                      {selectedMeta.source}
                    </a>
                  </Col>
                )}
                <Col span={24}>
                  <Divider orientation="left" plain><TagsOutlined /> 标签</Divider>
                  <Space wrap>
                    {selectedMeta.tags.map(t => <Tag key={t}>{t}</Tag>)}
                  </Space>
                </Col>
                <Col span={24}>
                  <Divider orientation="left" plain>操作</Divider>
                  <Space>
                    <Button icon={<FolderOpenOutlined />} size="small">打开文件夹</Button>
                    <Button icon={<CopyOutlined />} size="small">复制路径</Button>
                    {selectedMeta.containsModels && (
                      <Alert type="warning" banner message="此目录包含 AI 模型文件，体积较大，不建议纳入 Git 版本控制" style={{ marginLeft: 8 }} />
                    )}
                    {selectedMeta.importance === 'danger' && (
                      <Alert type="error" banner message="此目录已被排除在备份范围之外（依赖包/模型/缓存可重建）" style={{ marginLeft: 8 }} />
                    )}
                  </Space>
                </Col>
              </Row>
            </Card>
          ) : (
            <Card size="small">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="点击左侧目录查看详细信息"
              >
                <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>
                  💡 绿色=必须备份 | 蓝色=建议备份 | 黄色=可重建 | 红色=必须排除
                </p>
              </Empty>
            </Card>
          )}
        </Col>
      </Row>

      {/* 底部说明 */}
      <Alert
        type="info"
        showIcon
        style={{ marginTop: 16 }}
        message="项目目录管理规范"
        description={
          <div style={{ fontSize: 12 }}>
            <p>基于开源社区项目目录最佳实践整理。打包备份时使用 <code>scripts/backup-project.ps1</code>，
              自动按上述规则排除 <code>.venv312/ node_modules/ models/ vendors/ uploads/ previews/</code> 等目录。</p>
            <p style={{ marginTop: 4 }}>完整设计方案见：<code>docs/04-开发文档/组件依赖管理功能设计方案-v1.0.md</code></p>
          </div>
        }
      />
    </div>
  );
};

export default AdminMenuManagement;
