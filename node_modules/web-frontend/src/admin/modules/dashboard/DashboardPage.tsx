/**
 * Web3D Admin - 仪表盘页面
 */

import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Row, Col, Statistic, Tag, Button, Typography } from 'antd';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { axiosInstance } from '@/admin/core/providers';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import {
  UserOutlined,
  BoxPlotOutlined,
  AppstoreOutlined,
  RiseOutlined,
  ArrowRightOutlined,
  FileImageOutlined,
  SettingOutlined,
  BarsOutlined,
  ClusterOutlined,
} from '@ant-design/icons';

dayjs.extend(relativeTime);

const { Text, Title } = Typography;

interface AuditLogItem {
  id: number;
  username?: string;
  action: string;
  target_type: string;
  target_id?: string;
  target_name?: string;
  status?: string;
  created_at?: string;
}

const actionTextMap: Record<string, string> = {
  upload: '上传了新模型',
  approve: '审核通过',
  reject: '审核驳回',
  update: '更新了模型',
  delete: '删除了模型',
  review: '审核模型',
  publish: '发布到官网',
};

const Dashboard: React.FC = () => {
  const navigate = useNavigate();
  const [activities, setActivities] = useState<AuditLogItem[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  useEffect(() => {
    setActivityLoading(true);
    axiosInstance
      .get('/audit-logs/recent', { params: { limit: 10, days: 7 } })
      .then((res: any) => {
        setActivities(res?.data || []);
      })
      .catch(() => {
        // 审计日志接口失败时不阻断仪表盘展示
        setActivities([]);
      })
      .finally(() => setActivityLoading(false));
  }, []);

  // 统计数据（接入真实数据后可替换为 API 返回值）
  const statsData = [
    {
      title: '总用户数',
      value: 128,
      icon: <UserOutlined />,
      color: '#3b82f6',
      trend: '+12%',
    },
    {
      title: '模型总数',
      value: 456,
      icon: <BoxPlotOutlined />,
      color: '#52c41a',
      trend: '+8%',
    },
    {
      title: '模板总数',
      value: 32,
      icon: <AppstoreOutlined />,
      color: '#faad14',
      trend: '+5%',
    },
    {
      title: '今日访问',
      value: 1893,
      icon: <RiseOutlined />,
      color: '#ff4d4f',
      trend: '+23%',
    },
  ];

  // 快捷入口
  const quickEntries = [
    { label: '模型列表', icon: <BoxPlotOutlined />, route: '/admin/models', color: '#3b82f6' },
    { label: '引擎中心', icon: <ClusterOutlined />, route: '/admin/templates', color: '#722ed1' },
    { label: '官网套件', icon: <FileImageOutlined />, route: '/admin/templates/official', color: '#13c2c2' },
    { label: '菜单管理', icon: <BarsOutlined />, route: '/admin/templates/nav-menus', color: '#fa8c16' },
    { label: '系统设置', icon: <SettingOutlined />, route: '/admin/settings/api-keys', color: '#595959' },
  ];

  const columns = [
    {
      title: '用户',
      dataIndex: 'username',
      key: 'username',
      width: 100,
      render: (username?: string) => username || '系统',
    },
    {
      title: '操作',
      dataIndex: 'action',
      key: 'action',
      width: 130,
      render: (action: string) => actionTextMap[action] || action,
    },
    {
      title: '对象',
      dataIndex: 'target_name',
      key: 'target_name',
      render: (name: string, record: AuditLogItem) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          onClick={() => {
            if (record.target_type === 'model' && record.target_id) {
              navigate(`/admin/models?highlight=${record.target_id}`);
            }
          }}
        >
          {name || '-'}
        </Button>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status?: string) => {
        const config: Record<string, { color: string; text: string }> = {
          pending: { color: 'gold', text: '待审核' },
          approved: { color: 'green', text: '已通过' },
          rejected: { color: 'red', text: '已驳回' },
          published: { color: 'blue', text: '已发布' },
        };
        const { color, text } = config[status || ''] || { color: 'default', text: status || '-' };
        return <Tag color={color}>{text}</Tag>;
      },
    },
    {
      title: '时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 120,
      render: (time?: string) => (time ? dayjs(time).fromNow() : '-'),
    },
  ];

  return (
    <div>
      <Title level={4} style={{ marginBottom: 20 }}>仪表盘</Title>

      {/* 统计卡片 */}
      <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
        {statsData.map((stat, index) => (
          <Col xs={24} sm={12} lg={6} key={index}>
            <Card hoverable styles={{ body: { padding: 20 } }}>
              <Statistic
                title={stat.title}
                value={stat.value}
                prefix={
                  <span style={{ color: stat.color, marginRight: 8, fontSize: 18 }}>
                    {stat.icon}
                  </span>
                }
                suffix={
                  <span style={{ fontSize: 13, color: '#52c41a', marginLeft: 8 }}>
                    {stat.trend}
                  </span>
                }
              />
            </Card>
          </Col>
        ))}
      </Row>

      {/* 快捷入口 */}
      <Card title="快捷入口" variant="borderless" style={{ marginBottom: 24 }}>
        <Row gutter={[16, 16]}>
          {quickEntries.map((entry) => (
            <Col xs={12} sm={8} md={6} lg={4} key={entry.route}>
              <Card
                hoverable
                onClick={() => navigate(entry.route)}
                styles={{ body: { padding: 16, textAlign: 'center' } }}
              >
                <div style={{ color: entry.color, fontSize: 24, marginBottom: 8 }}>
                  {entry.icon}
                </div>
                <Text strong>{entry.label}</Text>
              </Card>
            </Col>
          ))}
        </Row>
      </Card>

      {/* 最近活动 */}
      <Card title="最近活动" variant="borderless">
        <UnifiedTable
          storageKey="admin_dashboard_activity"
          rowKey="id"
          dataSource={activities}
          columns={columns}
          loading={activityLoading}
          pagination={false}
          size="small"
          toolbar={<Text type="secondary">最近 10 条系统操作记录</Text>}
          actions={(
            <Button type="link" size="small" onClick={() => navigate('/admin/models')}>
              查看全部 <ArrowRightOutlined />
            </Button>
          )}
        />
      </Card>
    </div>
  );
};

export default Dashboard;
