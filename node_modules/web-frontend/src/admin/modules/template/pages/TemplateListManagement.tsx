/**
 * 模板列表管理页面
 * Template List Management Page - Admin UI
 */
import React, { useState, useEffect, useCallback } from 'react';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { Button, Space, Tag, Card, Tooltip, Popconfirm, Modal, Input, Select, Form, type TableColumnsType,  } from 'antd';
import { message } from '@/shared/message';
import {
  DeleteOutlined, ReloadOutlined,
  AppstoreOutlined, CheckCircleOutlined, StopOutlined, FileAddOutlined,
} from '@ant-design/icons';
import { axiosInstance } from '@/admin/core/providers';
import { EditOutlined } from '@ant-design/icons';

interface TemplateItem {
  id: string;
  name: string;
  description: string | null;
  category: string;
  layout_type: string;
  status: string;
  version: string;
  is_default: boolean;
  created_by: string;
  createdAt: string | null;
  updatedAt: string | null;
  /** 阶段 6：模板级渲染引擎轻量引用（axios interceptor 转 camel → engineKey） */
  renderEngine?: { engineKey: string; version?: string } | null;
}

const STATUS_MAP: Record<string, { color: string; label: string }> = {
  draft: { color: 'default', label: '草稿' },
  published: { color: 'green', label: '已发布' },
  archived: { color: 'red', label: '已归档' },
};

const LAYOUT_TYPE_LABELS: Record<string, string> = {
  single_column: '单列',
  two_columns: '双列',
  sidebar_left: '左侧栏',
  sidebar_right: '右侧栏',
  dashboard: '仪表盘',
  custom: '自定义',
};

const CATEGORY_LABELS: Record<string, string> = {
  full_page: '整页模板',
  section: '区块模板',
  component: '单组件模板',
};

export const TemplateListManagement: React.FC = () => {
  const [templates, setTemplates] = useState<TemplateItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [form] = Form.useForm();

  // 阶段 6：编辑 Modal + stable 引擎版本下拉
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editing, setEditing] = useState<TemplateItem | null>(null);
  const [editLoading, setEditLoading] = useState(false);
  const [engineOptions, setEngineOptions] = useState<{ value: string; label: string }[]>([]);
  const [editForm] = Form.useForm();

  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await axiosInstance.get('website-templates', {
        params: { page: 1, page_size: 100 },
      });
      setTemplates(resp.data.data || []);
    } catch (err: any) {
      message.error('获取模板列表失败: ' + (err?.message || ''));
    } finally {
      setLoading(false);
    }
  }, []);

  // 阶段 6：加载 stable 引擎版本供下拉（只列稳定版，符合 §3.9.5 稳定性原则）
  const fetchStableEngines = useCallback(async () => {
    try {
      const resp = await axiosInstance.get('render-engines', { params: { status: 'stable' } });
      const list = resp.data?.data || resp.data || [];
      setEngineOptions(
        (list as any[]).map((e) => ({
          // ★ axios interceptor 转 snake→camel，后端 engine_key 在前端是 engineKey
          value: `${e.engineKey}@${e.version}`,
          label: `${e.engineKey}@${e.version}`,
        }))
      );
    } catch {
      /* 引擎列表失败不阻断模板管理 */
    }
  }, []);

  useEffect(() => { fetchTemplates(); fetchStableEngines(); }, [fetchTemplates, fetchStableEngines]);

  const handleCreate = async () => {
    try {
      const values = await form.validateFields();
      setCreateLoading(true);
      const payload = {
        name: values.name,
        description: values.description || null,
        category: values.category || 'full_page',
        layout_type: values.layout_type || 'single_column',
        layout_config: { sections: [] },
        theme_config: { cssVariables: {} },
        meta_info: {},
      };
      await axiosInstance.post('website-templates', payload);
      message.success('模板已创建');
      setCreateModalOpen(false);
      form.resetFields();
      fetchTemplates();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error('创建失败: ' + (err?.message || ''));
    } finally {
      setCreateLoading(false);
    }
  };

  const handlePublish = async (id: string) => {
    try {
      await axiosInstance.post(`website-templates/${id}/publish`);
      message.success('模板已发布');
      fetchTemplates();
    } catch (err: any) {
      message.error('发布失败: ' + (err?.message || ''));
    }
  };

  const handleArchive = async (id: string) => {
    try {
      await axiosInstance.put(`website-templates/${id}`, { status: 'archived' });
      message.success('模板已归档');
      fetchTemplates();
    } catch (err: any) {
      message.error('归档失败: ' + (err?.message || ''));
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await axiosInstance.delete(`website-templates/${id}`);
      message.success('模板已删除');
      fetchTemplates();
    } catch (err: any) {
      message.error('删除失败: ' + (err?.message || ''));
    }
  };

  // 阶段 6：打开编辑 Modal，回填已绑定的渲染引擎
  const openEdit = (record: TemplateItem) => {
    setEditing(record);
    const bound = record.renderEngine?.engineKey && record.renderEngine?.version
      ? `${record.renderEngine.engineKey}@${record.renderEngine.version}`
      : undefined;
    editForm.setFieldsValue({ render_engine: bound });
    setEditModalOpen(true);
  };

  const handleEditSave = async () => {
    if (!editing) return;
    try {
      const values = await editForm.validateFields();
      setEditLoading(true);
      // render_engine 存轻量引用 {engine_key, version}（下拉值形如 "engine_key@version"）
      const renderEngine = values.render_engine
        ? (() => {
            const s = String(values.render_engine);
            const at = s.lastIndexOf('@'); // 取最后一段为 version，兼容 engine_key 内含 @ 的极端情况
            const engineKey = at === -1 ? s : s.slice(0, at);
            const version = at === -1 ? undefined : s.slice(at + 1);
            return { engineKey: engineKey, version: version || undefined };
          })()
        : null;
      // ★ 请求体必须 snake_case：axios 拦截器只对"响应"做 snake→camel，请求体保持原样
      await axiosInstance.put(`website-templates/${editing.id}`, { render_engine: renderEngine });
      message.success('模板绑定引擎已更新');
      setEditModalOpen(false);
      fetchTemplates();
    } catch (err: any) {
      if (err?.errorFields) return;
      message.error('更新失败: ' + (err?.message || ''));
    } finally {
      setEditLoading(false);
    }
  };

  const columns: TableColumnsType<TemplateItem> = [
    {
      title: '名称', dataIndex: 'name', key: 'name', width: 200,
      render: (v: string, record) => (
        <Space>
          <span>{v}</span>
          {record.is_default && <Tag color="blue">默认</Tag>}
        </Space>
      ),
    },
    {
      title: '分类', dataIndex: 'category', key: 'category', width: 100,
      render: (v: string) => CATEGORY_LABELS[v] || v,
    },
    {
      title: '布局', dataIndex: 'layout_type', key: 'layout_type', width: 100,
      render: (v: string) => LAYOUT_TYPE_LABELS[v] || v,
    },
    {
      title: '状态', dataIndex: 'status', key: 'status', width: 80,
      render: (v: string) => {
        const s = STATUS_MAP[v] || { color: 'default', label: v };
        return <Tag color={s.color}>{s.label}</Tag>;
      },
    },
    {
      title: '版本', dataIndex: 'version', key: 'version', width: 80,
    },
    {
      title: '绑定引擎', key: 'render_engine', width: 160,
      render: (_: unknown, record) =>
        record.renderEngine?.engineKey
          ? <Tag color="geekblue">{`${record.renderEngine.engineKey}@${record.renderEngine.version || 'stable'}`}</Tag>
          : <Tag>全局默认</Tag>,
    },
    {
      title: '创建时间', dataIndex: 'createdAt', key: 'createdAt', width: 170,
      render: (v: string | null) => v ? new Date(v).toLocaleString('zh-CN') : '-',
    },
    {
      title: '操作', key: 'actions', width: 230, fixed: 'right' as const,
      render: (_, record) => (
        <Space size="small">
          <Tooltip title="绑定引擎">
            <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(record)} />
          </Tooltip>
          {record.status === 'draft' && (
            <Tooltip title="发布">
              <Button size="small" type="primary" icon={<CheckCircleOutlined />}
                onClick={() => handlePublish(record.id)} />
            </Tooltip>
          )}
          {record.status === 'published' && (
            <Tooltip title="归档">
              <Button size="small" icon={<StopOutlined />}
                onClick={() => handleArchive(record.id)} />
            </Tooltip>
          )}
          <Popconfirm title="确定删除此模板？" onConfirm={() => handleDelete(record.id)}>
            <Tooltip title="删除">
              <Button size="small" danger icon={<DeleteOutlined />} />
            </Tooltip>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Card size="small" bordered styles={{ body: { padding: '12px 16px' } }}>
        <UnifiedTable
          storageKey="admin_template_list"
          columns={columns}
          dataSource={templates}
          rowKey="id"
          loading={loading}
          scroll={{ x: 900 }}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            showQuickJumper: true,
            showTotal: (total: number) => `共 ${total} 条`,
            pageSizeOptions: [10, 20, 50],
          }}
          toolbar={(
            <Space><AppstoreOutlined /> <span style={{ fontWeight: 600, fontSize: 16 }}>模板列表管理</span></Space>
          )}
          actions={(
            <Space>
              <Tooltip title="刷新"><Button icon={<ReloadOutlined />} onClick={fetchTemplates} size="small" /></Tooltip>
              <Button type="primary" icon={<FileAddOutlined />} onClick={() => setCreateModalOpen(true)} size="small">新建模板</Button>
            </Space>
          )}
        />
      </Card>

      <Modal
        title="新建模板"
        open={createModalOpen}
        onOk={handleCreate}
        onCancel={() => setCreateModalOpen(false)}
        confirmLoading={createLoading}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="模板名称" rules={[{ required: true, message: '请输入模板名称' }]}>
            <Input placeholder="如：首页模板" />
          </Form.Item>
          <Form.Item name="description" label="描述">
            <Input.TextArea rows={3} placeholder="模板用途说明" />
          </Form.Item>
          <Form.Item name="category" label="分类" initialValue="full_page">
            <Select options={[
              { value: 'full_page', label: '整页模板' },
              { value: 'section', label: '区块模板' },
              { value: 'component', label: '单组件模板' },
            ]} />
          </Form.Item>
          <Form.Item name="layout_type" label="布局类型" initialValue="single_column">
            <Select options={[
              { value: 'single_column', label: '单列' },
              { value: 'two_columns', label: '双列' },
              { value: 'sidebar_left', label: '左侧栏' },
              { value: 'sidebar_right', label: '右侧栏' },
              { value: 'dashboard', label: '仪表盘' },
              { value: 'custom', label: '自定义' },
            ]} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 阶段 6：编辑模板绑定的渲染引擎 */}
      <Modal
        title={`绑定渲染引擎 — ${editing?.name || ''}`}
        open={editModalOpen}
        onOk={handleEditSave}
        onCancel={() => setEditModalOpen(false)}
        confirmLoading={editLoading}
        okText="保存"
        cancelText="取消"
      >
        <Form form={editForm} layout="vertical">
          <Form.Item name="render_engine" label="渲染引擎（仅列稳定版）">
            <Select
              allowClear
              placeholder="不绑定 = 使用全局默认 stable"
              options={engineOptions}
              showSearch
            />
          </Form.Item>
          <p style={{ color: '#888', fontSize: 12, marginTop: -8 }}>
            绑定后该模板内所有 3D 渲染将优先使用此引擎（优先级：菜单 &gt; 模板 &gt; 全局 stable）。
          </p>
        </Form>
      </Modal>
    </div>
  );
};

export default TemplateListManagement;
