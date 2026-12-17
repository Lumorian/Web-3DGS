/**
 * AI 管理 — 聚合入口页
 *
 * 后台「AI管理」菜单（route=/admin/ai/tools）的真实落地页。
 * 把现有分散的 AI 能力聚合为一个入口：3D 生成、OpenSplat 训练、LLM 智能体对话。
 * 卡片点击跳转到已注册的前端路由，避免重复实现功能。
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Col, Row, Typography, Space } from 'antd';
import {
  ExperimentOutlined,
  RadarChartOutlined,
  RobotOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';

const { Title, Paragraph } = Typography;

interface AiToolCard {
  key: string;
  title: string;
  desc: string;
  icon: React.ReactNode;
  route: string;
  color: string;
}

const AI_TOOLS: AiToolCard[] = [
  {
    key: '3d-generation',
    title: 'AI 3D 生成',
    desc: '图像 / 文本生成 3D 模型，支持多厂商生成引擎。',
    icon: <ExperimentOutlined />,
    route: '/admin/experimental/generation',
    color: '#3b82f6',
  },
  {
    key: 'opensplat',
    title: 'OpenSplat 训练',
    desc: '基于 COLMAP 重建结果的 3DGS 训练与续训。',
    icon: <RadarChartOutlined />,
    route: '/admin/opensplat/generation',
    color: '#10b981',
  },
  {
    key: 'llm-agent',
    title: 'LLM 智能体',
    desc: '与 AI 智能体对话，执行命令总线与工具调用。',
    icon: <RobotOutlined />,
    route: '/admin/experimental/generation',
    color: '#8b5cf6',
  },
];

const AiToolsPage: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div style={{ padding: 24, maxWidth: 1080, margin: '0 auto' }}>
      <Space align="center" style={{ marginBottom: 8 }}>
        <AppstoreOutlined style={{ fontSize: 22, color: '#3b82f6' }} />
        <Title level={3} style={{ margin: 0 }}>
          AI 管理
        </Title>
      </Space>
      <Paragraph type="secondary">
        聚合平台内所有 AI 能力入口。点击卡片进入对应功能模块。
      </Paragraph>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        {AI_TOOLS.map((tool) => (
          <Col xs={24} sm={12} md={8} key={tool.key}>
            <Card
              hoverable
              onClick={() => navigate(tool.route)}
              styles={{ body: { padding: 20 } }}
            >
              <Space direction="vertical" size={12} style={{ width: '100%' }}>
                <div
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 10,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    background: `${tool.color}1a`,
                    color: tool.color,
                    fontSize: 22,
                  }}
                >
                  {tool.icon}
                </div>
                <Title level={5} style={{ margin: 0 }}>
                  {tool.title}
                </Title>
                <Paragraph type="secondary" style={{ margin: 0, minHeight: 44 }}>
                  {tool.desc}
                </Paragraph>
              </Space>
            </Card>
          </Col>
        ))}
      </Row>
    </div>
  );
};

export default AiToolsPage;
