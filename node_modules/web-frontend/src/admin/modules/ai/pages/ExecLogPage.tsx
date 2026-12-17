/**
 * ExecLogPage —— 执行日志页（AI管理 → 执行日志 子菜单，UI-2 全量审计）
 * ------------------------------------------------------------------
 * 数据源：后端 AuditLog 表（resource 网关每次执行自动落库 + 系统其它审计）
 *   GET /api/v1/audit-logs/recent?limit=100
 * 能力：全量列表（时间/用户/动作/类型/目标/状态/详情）+ 手动刷新 + 状态筛选
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Card, Table, Tag, Typography } from 'antd';
import { ApartmentOutlined, ReloadOutlined } from '@ant-design/icons';
import axiosInstance from '../../../core/providers/axios';

const { Title, Text } = Typography;

interface AuditRow {
  id: number;
  username?: string;
  action: string;
  targetType?: string;
  targetName?: string;
  status?: string;
  detail?: string;
  createdAt?: string;
}

const STATUS_COLOR: Record<string, string> = {
  success: 'green',
  denied: 'red',
  blocked: 'orange',
  failed: 'red',
  pending: 'blue',
};

export const ExecLogPage: React.FC = () => {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await axiosInstance.get<AuditRow[]>('/audit-logs/recent', {
        params: { limit: 100 },
      });
      setRows(data);
    } catch {
      /* 拦截器已提示 */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const columns = [
    { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 170, render: (v?: string) => (v ? new Date(v).toLocaleString() : '—') },
    { title: '用户', dataIndex: 'username', key: 'username', width: 110, render: (v?: string) => v || '—' },
    { title: '动作', dataIndex: 'action', key: 'action', width: 140 },
    { title: '类型', dataIndex: 'targetType', key: 'targetType', width: 100 },
    { title: '目标', dataIndex: 'targetName', key: 'targetName', ellipsis: true, render: (v?: string) => v || '—' },
    {
      title: '状态', dataIndex: 'status', key: 'status', width: 90,
      render: (v?: string) => (v ? <Tag color={STATUS_COLOR[v] || 'default'}>{v}</Tag> : '—'),
    },
    { title: '详情', dataIndex: 'detail', key: 'detail', ellipsis: true, render: (v?: string) => v || '—' },
  ];

  return (
    <div style={{ padding: 24, maxWidth: 1200, margin: '0 auto' }}>
      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div>
            <Title level={4} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: 0 }}>
              <ApartmentOutlined style={{ color: '#4F46E5' }} /> 执行日志
            </Title>
            <Text type="secondary">全量行为审计：资源网关每次执行自动落库（含 denied/blocked 拦截记录），可追溯、可复核</Text>
          </div>
          <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
        </div>

        <Alert
          type="info" showIcon style={{ marginBottom: 16 }}
          message="主界面「AI 智能助手」右上角提供最近 100 条实时日志抽屉；本页为服务端全量审计（跨会话/跨页面，与资源网关联动）。"
        />

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          dataSource={rows}
          columns={columns}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          locale={{ emptyText: '暂无审计记录，先在「AI 智能助手」发送指令触发资源执行' }}
        />
      </Card>
    </div>
  );
};

export default ExecLogPage;
