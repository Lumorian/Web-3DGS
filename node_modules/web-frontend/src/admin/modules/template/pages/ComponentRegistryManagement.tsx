/**
 * 阶段 5-③：组件注册表管理
 * --------------------------------------------------------------------------
 * 对应方案《OK渲染引擎插件化与后台版本控制-可行性技术方案》§3.11 资产中心「组件」页签。
 *
 * 功能：
 *  1. 注册组件清单展示（按 category 过滤：layout/content/media/navigation/data）
 *  2. 展示组件类型、是否内置、是否激活
 *  3. 展示该组件「当前全局稳定引擎」参考
 *  4. 支持动态新增、编辑（非内置）、删除（非内置）、激活/停用开关
 *  5. 子列表展示组件使用位置，点击可快速跳转
 */
import { useState, useEffect, useCallback } from 'react';
import {
  Button, Tag, Select, Space, Switch, Modal, Form, Input, Popconfirm,
} from 'antd';
import { message } from '@/shared/message';
import {
  ReloadOutlined, AppstoreOutlined, PlusOutlined, EditOutlined, DeleteOutlined,
} from '@ant-design/icons';
import { invalidateEngineCache } from '@/core/template/resolveViewer';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { axiosInstance } from '@/admin/core/providers';

const API_BASE = '/api/v1';

async function apiFetch(url: string) {
  const res = await fetch(`${API_BASE}${url}`);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

interface RegisteredComponentRecord {
  id: string;
  component_type: string;
  display_name: string;
  description?: string;
  icon?: string;
  category: string;
  is_builtin: boolean;
  is_active: boolean;
  created_at?: string;
}

interface EngineRef { engine_key: string; version: string; status: string; }
interface StableEngineMap { [kind: string]: EngineRef | null; }
const REF_KINDS = ['iframe', 'spark', 'threepipe', 'aholo', 'mkkellogg', 'playcanvas'];

const CATEGORIES = ['layout', 'content', 'media', 'navigation', 'data'];

interface UsageEntry { label: string; route: string; scope?: string }

const USAGE_MAP: Record<string, UsageEntry[]> = {
  'hero-3d-carousel': [{ label: '官网首页 Hero 轮播', route: '/admin/templates/official', scope: 'hero' }],
  'model-card-grid': [{ label: '官网 Gallery 画廊', route: '/admin/templates/official', scope: 'gallery' }],
  'model-detail-view': [{ label: '模型详情页', route: '/admin/models' }],
  'three-viewer': [{ label: '独立模型查看页', route: '/admin/models' }],
  'image-block': [{ label: '官网内容页', route: '/admin/templates' }],
  'text-block': [{ label: '官网内容页', route: '/admin/templates' }],
  'workshop-3d': [{ label: '数字孪生 / 工业场景页', route: '/admin/templates' }],
};

function getUsages(type: string): UsageEntry[] {
  return USAGE_MAP[type] || [];
}

export default function ComponentRegistryManagement() {
  const [loading, setLoading] = useState(false);
  const [comp, setComp] = useState<RegisteredComponentRecord[]>([]);
  const [stable, setStable] = useState<StableEngineMap>({});
  const [catFilter, setCatFilter] = useState<string | undefined>(undefined);

  // 编辑 / 新增弹窗
  const [formVisible, setFormVisible] = useState(false);
  const [editingRecord, setEditingRecord] = useState<RegisteredComponentRecord | null>(null);
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [compJson, enginesJson] = await Promise.all([
        apiFetch('/components'),
        apiFetch('/render-engines?status=stable'),
      ]);
      const list = (compJson.data || compJson) as RegisteredComponentRecord[];
      setComp(list);
      const engines = ((enginesJson.data || []) as any[]).filter((e: any) => e.status === 'stable');
      const map: StableEngineMap = {};
      for (const kind of REF_KINDS) {
        const found = engines
          .filter((e) => e.engine_kind === kind)
          .sort((a: any, b: any) => (b.priority ?? 0) - (a.priority ?? 0))[0];
        map[kind] = found ? { engine_key: found.engine_key, version: found.version, status: found.status } : null;
      }
      setStable(map);
    } catch (e: any) {
      message.error(`加载失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const refreshEngine = async () => {
    invalidateEngineCache();
    await load();
    message.success('已刷新组件绑定引擎参考');
  };

  const shown = catFilter ? comp.filter((c) => c.category === catFilter) : comp;

  const refText = REF_KINDS
    .filter((k) => stable[k])
    .map((k) => `${k}=${stable[k]!.engine_key}@${stable[k]!.version}`)
    .join('；') || '—';

  const handleToggleActive = async (record: RegisteredComponentRecord, checked: boolean) => {
    try {
      await axiosInstance.put(`/components/${record.id}`, { is_active: checked });
      message.success(`${record.display_name} 已${checked ? '激活' : '停用'}`);
      load();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '操作失败');
    }
  };

  const handleDelete = async (record: RegisteredComponentRecord) => {
    try {
      await axiosInstance.delete(`/components/${record.id}`);
      message.success(`${record.display_name} 已删除`);
      load();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '删除失败');
    }
  };

  const openCreate = () => {
    setEditingRecord(null);
    form.resetFields();
    form.setFieldsValue({ is_active: true, category: 'content' });
    setFormVisible(true);
  };

  const openEdit = (record: RegisteredComponentRecord) => {
    setEditingRecord(record);
    form.setFieldsValue({
      display_name: record.display_name,
      description: record.description,
      icon: record.icon,
      category: record.category,
      is_active: record.is_active,
    });
    setFormVisible(true);
  };

  const handleSubmit = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      if (editingRecord) {
        await axiosInstance.put(`/components/${editingRecord.id}`, values);
        message.success('组件信息已更新');
      } else {
        await axiosInstance.post('/components', values);
        message.success('组件已创建');
      }
      setFormVisible(false);
      load();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '保存失败');
    } finally {
      setSubmitting(false);
    }
  };

  const expandedRowRender = useCallback((record: RegisteredComponentRecord) => {
    const usages = getUsages(record.component_type);
    return (
      <div style={{ margin: '8px 16px 16px' }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>
          组件使用位置：{usages.length ? `${usages.length} 处` : '未登记'}
        </div>
        {usages.length === 0 ? (
          <div style={{ color: '#888', fontSize: 13 }}>
            未在已知页面中找到该组件的使用记录。如需使用，请在「模板 / 官网套件」中配置对应区块。
          </div>
        ) : (
          <Space size={8} wrap>
            {usages.map((u) => (
              <Tag key={u.route + u.label} color="blue">
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0, height: 'auto' }}
                  href={u.scope ? `${u.route}?scope=${u.scope}` : u.route}
                >
                  {u.label}
                </Button>
              </Tag>
            ))}
          </Space>
        )}
      </div>
    );
  }, []);

  return (
    <div>
      <UnifiedTable<RegisteredComponentRecord>
        storageKey="admin_component_registry"
        loading={loading}
        rowKey="id"
        dataSource={shown}
        pagination={{ pageSize: 20, showSizeChanger: true }}
        scroll={{ x: 960 }}
        expandable={{
          expandedRowRender,
          rowExpandable: () => true,
        }}
        toolbar={(
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Select
              allowClear placeholder="按分类" style={{ width: 160 }}
              value={catFilter} onChange={setCatFilter}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
            <span style={{ color: '#888', fontSize: 12 }}>
              当前稳定引擎参考：{refText}
            </span>
          </div>
        )}
        actions={(
          <Space size={8}>
            <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
            <Button icon={<AppstoreOutlined />} onClick={refreshEngine}>刷新绑定引擎</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新增组件</Button>
          </Space>
        )}
        columns={[
          { key: 'component_type', title: '组件类型', width: 180, render: (_, c) => <code>{c.component_type}</code> },
          { key: 'display_name', title: '显示名', width: 160, dataIndex: 'display_name' },
          { key: 'category', title: '分类', width: 110, render: (_, c) => <Tag color="geekblue">{c.category}</Tag> },
          { key: 'description', title: '说明', width: 220, render: (_, c) => c.description || '—' },
          {
            key: 'is_builtin', title: '内置', width: 90,
            render: (_, c) => c.is_builtin ? <Tag color="purple">内置</Tag> : <Tag>自定义</Tag>,
          },
          {
            key: 'is_active', title: '激活', width: 90, align: 'center' as const,
            render: (_, c) => (
              <Switch
                size="small"
                checked={c.is_active}
                onChange={(checked) => handleToggleActive(c, checked)}
              />
            ),
          },
          {
            key: 'actions', title: '操作', width: 140, fixed: 'right' as const,
            render: (_, c) => (
              <Space size={4}>
                <Button type="link" size="small" icon={<EditOutlined />} onClick={() => openEdit(c)}>
                  编辑
                </Button>
                {!c.is_builtin && (
                  <Popconfirm
                    title={`删除组件 ${c.display_name}？`}
                    description="删除后使用该组件的模板可能无法渲染，且不可恢复。"
                    onConfirm={() => handleDelete(c)}
                  >
                    <Button type="link" size="small" danger icon={<DeleteOutlined />}>删除</Button>
                  </Popconfirm>
                )}
              </Space>
            ),
          },
        ]}
        emptyText="暂无组件"
      />

      <Modal
        title={editingRecord ? '编辑组件' : '新增组件'}
        open={formVisible}
        onOk={handleSubmit}
        onCancel={() => setFormVisible(false)}
        confirmLoading={submitting}
        okText="保存"
        width={560}
      >
        <Form form={form} layout="vertical" style={{ marginTop: 16 }}>
          {!editingRecord && (
            <Form.Item
              name="component_type"
              label="组件类型"
              rules={[{ required: true, message: '请输入组件类型' }, { pattern: /^[a-z0-9-]+$/, message: '仅允许小写字母、数字、连字符' }]}
              tooltip="唯一标识，创建后不可修改，如 hero-3d-carousel"
            >
              <Input placeholder="如 hero-3d-carousel" />
            </Form.Item>
          )}
          <Form.Item
            name="display_name"
            label="显示名称"
            rules={[{ required: true, message: '请输入显示名称' }]}
          >
            <Input placeholder="如 Hero 3D 轮播" />
          </Form.Item>
          <Form.Item name="category" label="分类" rules={[{ required: true }]}>
            <Select options={CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Form.Item>
          <Form.Item name="description" label="说明">
            <Input.TextArea rows={3} placeholder="组件用途说明" />
          </Form.Item>
          <Form.Item name="icon" label="图标">
            <Input placeholder="如 🧊 或 emoji" />
          </Form.Item>
          <Form.Item name="is_active" label="激活状态" valuePropName="checked">
            <Switch checkedChildren="激活" unCheckedChildren="停用" />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
