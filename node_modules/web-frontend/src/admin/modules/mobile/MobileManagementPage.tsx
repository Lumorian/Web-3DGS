/**
 * 手机端管理页面（需求⑤：后台维护手机端数据 + 手机端菜单）
 *
 * 三个 Tab：
 *  1. 数据源区分 —— 模型列表按 data_source(official/mobile) 区分官网与手机端数据
 *  2. 手机端菜单 —— 维护 scope='mobile' 的导航菜单（手机端 App 消费的菜单）
 *  3. 同步概览 —— 两端数据量统计 + 离线优先/联网同步架构说明
 *
 * 设计要点：
 *  - 与 NavMenuManagement 同构的 apiFetch（原生 fetch + token，避免 axios 驼峰转换）
 *  - 所有写操作成功后派发 window 事件 'navmenu:updated' / 'mobile:updated'，联动侧边栏刷新
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  Tabs,
  Table,
  Tag,
  Button,
  Space,
  Card,
  Row,
  Col,
  Statistic,
  Modal,
  Form,
  Input,
  Select,
  Switch,
  Popconfirm,
  Alert,
  message,
  type TableColumnsType,
  type TabsProps,
} from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  ReloadOutlined,
  MobileOutlined,
  CloudSyncOutlined,
} from '@ant-design/icons';

const API_BASE = '/api/v1';

// ===== 原生 fetch（带 token，避免 axios 拦截器对 key 做 camelCase 转换）=====
async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const fullUrl = `${API_BASE}${url}`;
  const res = await fetch(fullUrl, {
    ...options,
    headers: { ...headers, ...((options?.headers as Record<string, string>) || {}) },
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

// ===== 类型 =====
interface MobileModel {
  id: string;
  name: string;
  format: string;
  category: string;
  status: string;
  data_source: string;
  created_at: string;
  thumbnail_url?: string | null;
  model_url?: string | null;
}

interface MobileNavMenu {
  id: string;
  parent_id: string | null;
  label: Record<string, string> | string;
  icon: string | null;
  route: string;
  page_title: string | null;
  scope: string;
  menu_type: number;
  component_key: string | null;
  is_visible: boolean;
  sort_order: number;
}

function labelText(label: any): { zh: string; en: string } {
  if (typeof label === 'string') {
    try {
      const o = JSON.parse(label);
      return { zh: o.zh || o.en || label, en: o.en || o.zh || label };
    } catch {
      return { zh: label, en: label };
    }
  }
  if (label && typeof label === 'object') return { zh: label.zh || '', en: label.en || '' };
  return { zh: '', en: '' };
}

function dataSourceTag(ds: string) {
  if (ds === 'mobile') return <Tag color="purple">手机端</Tag>;
  return <Tag color="blue">官网</Tag>;
}

function statusTag(s: string) {
  const map: Record<string, string> = {
    approved: 'green',
    pending: 'gold',
    rejected: 'red',
    archived: 'default',
    disabled: 'default',
  };
  return <Tag color={map[s] || 'default'}>{s}</Tag>;
}

// ===== 主组件 =====
export const MobileManagementPage: React.FC = () => {
  // ---- 模型 Tab 状态 ----
  const [models, setModels] = useState<MobileModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [dsFilter, setDsFilter] = useState<'all' | 'official' | 'mobile'>('all');
  const [modelPage, setModelPage] = useState(1);
  const [modelPageSize, setModelPageSize] = useState(20);
  const [modelTotal, setModelTotal] = useState(0);

  // ---- 手机端菜单 Tab 状态 ----
  const [menus, setMenus] = useState<MobileNavMenu[]>([]);
  const [menusLoading, setMenusLoading] = useState(false);
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MobileNavMenu | null>(null);
  const [savingMenu, setSavingMenu] = useState(false);
  const [form] = Form.useForm();

  // ---- 概览 Tab 状态 ----
  const [stats, setStats] = useState({ official: 0, mobile: 0, mobileMenus: 0 });

  // ===== 拉取模型（服务端分页） =====
  const fetchModels = useCallback(async (page: number, pageSize: number) => {
    setModelsLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      if (dsFilter !== 'all') params.set('data_source', dsFilter);
      const resp = await apiFetch<{ data: MobileModel[]; total: number }>(
        `/models?${params.toString()}`
      );
      setModels(resp.data || []);
      setModelTotal(resp.total || 0);
    } catch (err: any) {
      message.error('获取模型列表失败: ' + (err?.message || ''));
    } finally {
      setModelsLoading(false);
    }
  }, [dsFilter]);

  // ===== 拉取手机端菜单 =====
  const fetchMobileMenus = useCallback(async () => {
    setMenusLoading(true);
    try {
      const resp = await apiFetch<{ data: MobileNavMenu[] }>(
        `/nav-menus/flat?scope=mobile`
      );
      setMenus(resp.data || []);
    } catch (err: any) {
      message.error('获取手机端菜单失败: ' + (err?.message || ''));
    } finally {
      setMenusLoading(false);
    }
  }, []);

  // ===== 拉取概览统计 =====
  const fetchStats = useCallback(async () => {
    try {
      const [official, mobile, mobileMenus] = await Promise.all([
        apiFetch<{ total: number }>(`/models?page=1&page_size=1&data_source=official`),
        apiFetch<{ total: number }>(`/models?page=1&page_size=1&data_source=mobile`),
        apiFetch<{ data: MobileNavMenu[] }>(`/nav-menus/flat?scope=mobile`),
      ]);
      setStats({
        official: official.total || 0,
        mobile: mobile.total || 0,
        mobileMenus: (mobileMenus.data || []).length,
      });
    } catch {
      /* 静默 */
    }
  }, []);

  useEffect(() => {
    // 切换筛选时重置到第一页
    setModelPage(1);
    fetchModels(1, modelPageSize);
  }, [dsFilter, fetchModels]);

  const handleModelTableChange = (pagination: any) => {
    const { current, pageSize } = pagination;
    setModelPage(current);
    setModelPageSize(pageSize);
    fetchModels(current, pageSize);
  };

  useEffect(() => {
    fetchMobileMenus();
    fetchStats();
  }, [fetchMobileMenus, fetchStats]);

  // ===== 菜单新建/编辑 =====
  const openCreateMenu = () => {
    setEditingMenu(null);
    form.resetFields();
    form.setFieldsValue({ menu_type: 1, is_visible: true, terminal: 'app' });
    setMenuModalOpen(true);
  };

  const openEditMenu = (m: MobileNavMenu) => {
    setEditingMenu(m);
    const lb = labelText(m.label);
    form.setFieldsValue({
      zh: lb.zh,
      en: lb.en,
      icon: m.icon,
      route: m.route,
      component_key: m.component_key,
      menu_type: m.menu_type,
      is_visible: m.is_visible,
    });
    setMenuModalOpen(true);
  };

  const submitMenu = async () => {
    setSavingMenu(true);
    try {
      const v = await form.validateFields();
      const label = { zh: v.zh || v.en, en: v.en || v.zh };
      const payload: Record<string, any> = {
        label,
        icon: v.icon || null,
        route: v.route,
        scope: 'mobile',
        terminal: 'app',
        menu_type: v.menu_type,
        is_visible: v.is_visible,
        component_key: v.component_key || null,
      };
      if (editingMenu) {
        await apiFetch(`/nav-menus/${editingMenu.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        message.success('手机端菜单已更新');
      } else {
        await apiFetch(`/nav-menus`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        message.success('手机端菜单已创建');
      }
      setMenuModalOpen(false);
      await fetchMobileMenus();
      await fetchStats();
      window.dispatchEvent(new Event('navmenu:updated'));
      window.dispatchEvent(new Event('mobile:updated'));
    } catch (err: any) {
      message.error('保存失败: ' + (err?.message || ''));
    } finally {
      setSavingMenu(false);
    }
  };

  const deleteMenu = async (id: string) => {
    try {
      await apiFetch(`/nav-menus/${id}`, { method: 'DELETE' });
      message.success('已删除');
      await fetchMobileMenus();
      await fetchStats();
      window.dispatchEvent(new Event('navmenu:updated'));
    } catch (err: any) {
      message.error('删除失败: ' + (err?.message || ''));
    }
  };

  // ===== 模型表列 =====
  const modelColumns: TableColumnsType<MobileModel> = [
    { title: '名称', dataIndex: 'name', key: 'name', ellipsis: true },
    {
      title: '格式',
      dataIndex: 'format',
      key: 'format',
      width: 110,
      render: (f: string) => <Tag>{f}</Tag>,
    },
    {
      title: '数据来源',
      dataIndex: 'data_source',
      key: 'data_source',
      width: 100,
      render: (ds: string) => dataSourceTag(ds),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (s: string) => statusTag(s),
    },
    { title: '分类', dataIndex: 'category', key: 'category', width: 110 },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 180,
      render: (t: string) => (t ? new Date(t).toLocaleString('zh-CN') : '-'),
    },
    {
      title: '操作',
      key: 'action',
      width: 100,
      render: (_: any, row: MobileModel) => (
        <Button
          type="link"
          size="small"
          onClick={() => {
            if (row.model_url) window.open(row.model_url, '_blank');
            else message.info('该模型暂无可访问的模型文件地址');
          }}
        >
          查看
        </Button>
      ),
    },
  ];

  // ===== 手机端菜单表列 =====
  const menuColumns: TableColumnsType<MobileNavMenu> = [
    {
      title: '名称',
      key: 'name',
      render: (_: any, row: MobileNavMenu) => {
        const lb = labelText(row.label);
        return (
          <Space>
            <span>{row.icon || '•'}</span>
            <span>
              {lb.zh}
              {lb.en && lb.en !== lb.zh ? <span style={{ color: '#999' }}> / {lb.en}</span> : null}
            </span>
          </Space>
        );
      },
    },
    { title: '路由', dataIndex: 'route', key: 'route', ellipsis: true },
    {
      title: '类型',
      dataIndex: 'menu_type',
      key: 'menu_type',
      width: 100,
      render: (t: number) => (
        <Tag color={t === 0 ? 'default' : t === 2 ? 'orange' : 'blue'}>
          {t === 0 ? '目录' : t === 2 ? '按钮' : '菜单'}
        </Tag>
      ),
    },
    {
      title: '组件',
      dataIndex: 'component_key',
      key: 'component_key',
      width: 160,
      render: (k: string | null) => (k ? <Tag color="geekblue">{k}</Tag> : <span style={{ color: '#bbb' }}>-</span>),
    },
    {
      title: '可见',
      dataIndex: 'is_visible',
      key: 'is_visible',
      width: 80,
      render: (v: boolean) => (v ? <Tag color="green">是</Tag> : <Tag>否</Tag>),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      render: (_: any, row: MobileNavMenu) => (
        <Space>
          <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEditMenu(row)}>
            编辑
          </Button>
          <Popconfirm title="确认删除该手机端菜单？" onConfirm={() => deleteMenu(row.id)}>
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const tabItems: TabsProps['items'] = [
    {
      key: 'models',
      label: (
        <span>
          <MobileOutlined /> 数据源区分
        </span>
      ),
      children: (
        <Card>
          <Space style={{ marginBottom: 16 }} wrap>
            <span>数据来源筛选：</span>
            <Select
              value={dsFilter}
              style={{ width: 160 }}
              onChange={(v) => setDsFilter(v)}
              options={[
                { value: 'all', label: '全部' },
                { value: 'official', label: '官网 (official)' },
                { value: 'mobile', label: '手机端 (mobile)' },
              ]}
            />
            <Button icon={<ReloadOutlined />} onClick={() => fetchModels(modelPage, modelPageSize)}>
              刷新
            </Button>
            <Alert
              type="info"
              showIcon
              style={{ marginLeft: 8 }}
              message="官网与手机端数据通过 data_source 字段区分 ID，避免两端数据混淆"
            />
          </Space>
          <Table
            rowKey="id"
            loading={modelsLoading}
            columns={modelColumns}
            dataSource={models}
            pagination={{
              current: modelPage,
              pageSize: modelPageSize,
              total: modelTotal,
              showSizeChanger: true,
              showTotal: (t) => `共 ${t} 条`,
            }}
            onChange={handleModelTableChange}
            size="middle"
          />
        </Card>
      ),
    },
    {
      key: 'menus',
      label: (
        <span>
          <MobileOutlined /> 手机端菜单
        </span>
      ),
      children: (
        <Card>
          <Space style={{ marginBottom: 16 }} wrap>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreateMenu}>
              新增手机端菜单
            </Button>
            <Button icon={<ReloadOutlined />} onClick={fetchMobileMenus}>
              刷新
            </Button>
            <Alert
              type="success"
              showIcon
              style={{ marginLeft: 8 }}
              message="此处维护 scope=mobile 的导航菜单，手机端 App 启动后从 /api/v1/nav-menus?scope=mobile 拉取并渲染"
            />
          </Space>
          <Table
            rowKey="id"
            loading={menusLoading}
            columns={menuColumns}
            dataSource={menus}
            pagination={{ pageSize: 20, showTotal: (t) => `共 ${t} 条` }}
            size="middle"
          />
        </Card>
      ),
    },
    {
      key: 'sync',
      label: (
        <span>
          <CloudSyncOutlined /> 同步概览
        </span>
      ),
      children: (
        <div>
          <Row gutter={16} style={{ marginBottom: 16 }}>
            <Col span={8}>
              <Card>
                <Statistic title="官网模型数 (official)" value={stats.official} valueStyle={{ color: '#1677ff' }} />
              </Card>
            </Col>
            <Col span={8}>
              <Card>
                <Statistic title="手机端模型数 (mobile)" value={stats.mobile} valueStyle={{ color: '#722ed1' }} />
              </Card>
            </Col>
            <Col span={8}>
              <Card>
                <Statistic title="手机端菜单数 (scope=mobile)" value={stats.mobileMenus} valueStyle={{ color: '#52c41a' }} />
              </Card>
            </Col>
          </Row>
          <Alert
            type="info"
            showIcon
            message="离线优先 + 联网同步架构"
            description={
              <div style={{ lineHeight: 1.8 }}>
                <p>1. 手机端 App 内置 SQLite 真库（@capacitor-community/sqlite），离线时模型海报/镜头等数据先写入本地，重装 App 不丢失。</p>
                <p>2. 联网后通过本地同步队列（sync_queue 表）将待回写数据 POST 回后端 <code>/models/{'{id}'}/thumbnail</code> 与 <code>/models/{'{id}'}/camera</code>。</p>
                <p>3. 手机端创建的模型在写入后端时标记 <code>data_source='mobile'</code>，与官网模型（<code>data_source='official'</code>）在 ID/来源上明确区分，便于两端分别维护与审计。</p>
              </div>
            }
          />
        </div>
      ),
    },
  ];

  return (
    <div>
      <div style={{ marginBottom: 16 }}>
        <h2 style={{ margin: 0 }}>
          <MobileOutlined /> 手机端管理
        </h2>
        <p style={{ color: '#888', marginTop: 4 }}>
          维护手机端 App 数据来源区分与手机端导航菜单（需求⑤）
        </p>
      </div>
      <Tabs items={tabItems} />
      <Modal
        title={editingMenu ? '编辑手机端菜单' : '新增手机端菜单'}
        open={menuModalOpen}
        onOk={submitMenu}
        confirmLoading={savingMenu}
        onCancel={() => setMenuModalOpen(false)}
        destroyOnClose
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="zh" label="中文名称" rules={[{ required: true, message: '请输入中文名称' }]}>
            <Input placeholder="如：首页" />
          </Form.Item>
          <Form.Item name="en" label="英文名称">
            <Input placeholder="如：Home" />
          </Form.Item>
          <Form.Item name="icon" label="图标（emoji 或图标名）">
            <Input placeholder="如：🏠 或 MobileOutlined" />
          </Form.Item>
          <Form.Item name="route" label="路由" rules={[{ required: true, message: '请输入路由' }]}>
            <Input placeholder="如：/mobile/home" />
          </Form.Item>
          <Form.Item name="component_key" label="组件 Key（对应前端注册表）">
            <Input placeholder="如：HomePage（可空）" />
          </Form.Item>
          <Form.Item name="menu_type" label="菜单类型" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 0, label: '目录（仅分组，不跳转）' },
                { value: 1, label: '菜单（可点击页面）' },
                { value: 2, label: '按钮（操作权限）' },
              ]}
            />
          </Form.Item>
          <Form.Item name="is_visible" label="侧边栏可见" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
};

export default MobileManagementPage;
