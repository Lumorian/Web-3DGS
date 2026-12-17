/**
 * ModelConfigPage —— 模型管理页（AI管理 → 模型管理 子菜单）
 * ------------------------------------------------------------------
 * 对接后端 /api/v1/llm/models（Key 加密存储、返回脱敏）：
 * 列表 / 新增（6 厂商预设）/ 编辑（API Key 留空=保留）/ 删除（确认）
 * 表单逻辑抽取至共享组件 ModelFormModal（与 AI 助手「配置中心」抽屉复用）
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import axiosInstance from '../../../core/providers/axios';
import { ModelFormModal } from '../components/ModelFormModal';
import type { ModelConfig } from '../types';

const { Title, Text } = Typography;

export const ModelConfigPage: React.FC = () => {
  const [list, setList] = useState<ModelConfig[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ModelConfig | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axiosInstance.get<ModelConfig[]>('/llm/models');
      setList(data);
    } catch {
      /* 拦截器已提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleDelete = async (m: ModelConfig) => {
    try {
      await axiosInstance.delete(`/llm/models/${m.id}`);
      await load();
    } catch {
      /* 拦截器已提示 */
    }
  };

  const columns = [
    { title: '配置名称', dataIndex: 'name', key: 'name', render: (v: string, r: ModelConfig) => (
      <Space><Text strong>{v}</Text>{r.has_key && <Tag color="green">已配 Key</Tag>}</Space>
    )},
    { title: 'Base URL', dataIndex: 'base_url', key: 'base_url', ellipsis: true },
    { title: '模型 ID', dataIndex: 'model_id', key: 'model_id' },
    { title: '温度', dataIndex: 'temperature', key: 'temperature', width: 70 },
    { title: '状态', dataIndex: 'is_active', key: 'is_active', width: 80, render: (v: boolean) => (
      <Tag color={v ? 'success' : 'default'}>{v ? '启用' : '停用'}</Tag>
    )},
    { title: '操作', key: 'ops', width: 140, render: (_: unknown, r: ModelConfig) => (
      <Space>
        <Button type="link" size="small" onClick={() => { setEditing(r); setModalOpen(true); }}>编辑</Button>
        <Popconfirm title="删除该模型配置？" okText="删除" okButtonProps={{ danger: true }} onConfirm={() => handleDelete(r)}>
          <Button type="link" size="small" danger>删除</Button>
        </Popconfirm>
      </Space>
    )},
  ];

  return (
    <div style={{ padding: 24, maxWidth: 1080, margin: '0 auto' }}>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <Title level={4} style={{ margin: 0 }}>模型管理</Title>
            <Text type="secondary">当前使用：<Tag color="purple" style={{ marginLeft: 4 }}>系统默认</Tag></Text>
          </div>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditing(null); setModalOpen(true); }}>新增模型</Button>
        </div>

        <Alert
          type="info" showIcon style={{ marginBottom: 16 }}
          message="支持 OpenAI、DeepSeek、通义千问、Moonshot、智谱、Ollama 等任何 OpenAI 兼容服务；API Key 后端加密存储，列表仅展示脱敏值。"
        />

        <Table
          rowKey="id"
          loading={loading}
          dataSource={list}
          columns={columns}
          pagination={false}
          locale={{ emptyText: '暂无模型配置，点击右上角「新增模型」添加' }}
        />
      </Card>

      <ModelFormModal
        open={modalOpen}
        editing={editing}
        okText="新增"
        onClose={() => setModalOpen(false)}
        onSaved={() => load()}
      />
    </div>
  );
};

export default ModelConfigPage;
