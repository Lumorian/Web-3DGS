/**
 * 看板模板库（DSH-EChart 产品线 · 后台入口 MVP）
 *
 * 功能：
 *  - 网格展示从 100 套中精选的 10 套大屏模板（海报 + 名称 + 布局风格标签）。
 *  - 点击任一卡片 → 右侧抽屉，含 3 个页签：
 *      ① 连接跳转：直接打开模板原生 index.html（新窗口 + 弹窗内预览 iframe）。
 *      ② 插件    ：预览该模板「资产化」后会生成的插件清单 JSON（对接 DSH-EChart 设计）。
 *      ③ 编辑器  ：前往可视化搭建器（/editor/:id），后续把静态模板资产化为可编辑 PageSchema。
 *
 * 数据：见同目录 dashboardTemplates.ts。模板静态资源由后端 /app 挂载提供。
 */
import React, { useMemo, useState } from 'react';
import {
  Card,
  Row,
  Col,
  Image,
  Tag,
  Tabs,
  Drawer,
  Button,
  Typography,
  Space,
  Empty,
  Segmented,
  Tooltip,
} from 'antd';
import {
  EyeOutlined,
  ApiOutlined,
  EditOutlined,
  ExportOutlined,
  AppstoreOutlined,
} from '@ant-design/icons';
import {
  DASHBOARD_TEMPLATES,
  templateIndexUrl,
  templatePosterUrl,
  type DashboardTemplate,
} from './dashboardTemplates';

const { Title, Paragraph, Text } = Typography;

/** 生成「资产化插件清单」预览（对接 DSH-EChart 动态数据看板设计 v1.0） */
function buildPluginManifest(t: DashboardTemplate) {
  return {
    id: `template.${t.id}`,
    name: t.name,
    category: 'template',
    version: '1.0.0',
    thumbnail: templatePosterUrl(t),
    source: `dashboard-templates/${t.folder}/index.html`,
    tags: [t.category],
    // 资产化后产物（后续由编辑器/AI 生成）
    layout: 'layout.json（版式树，待资产化）',
    theme: 'theme.json（皮肤变量，待资产化）',
    // 复用现有编辑器组件：容器/标题/KPI 牌/图表，不每套重写
    reusedComponents: ['layout.container', 'basic-ui.title-block', 'custom.kpi-card', 'chart.echart-*'],
  };
}

const CategoryColors: Record<string, string> = {
  指挥中心: 'magenta',
  地图可视化: 'red',
  通用监控: 'volcano',
  通用模版: 'orange',
  设备监测: 'gold',
  交通管控: 'lime',
  车联网: 'green',
  统计中心: 'cyan',
  北斗地图: 'blue',
  农业指挥: 'geekblue',
};

const DashboardTemplatesPage: React.FC = () => {
  const [active, setActive] = useState<DashboardTemplate | null>(null);
  const [filter, setFilter] = useState<string>('全部');

  const categories = useMemo(() => {
    const set = new Set(DASHBOARD_TEMPLATES.map((t) => t.category));
    return ['全部', ...Array.from(set)];
  }, []);

  const list = useMemo(() => {
    if (filter === '全部') return DASHBOARD_TEMPLATES;
    return DASHBOARD_TEMPLATES.filter((t) => t.category === filter);
  }, [filter]);

  return (
    <div style={{ padding: 24, minHeight: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <Title level={3} style={{ margin: 0 }}>
            <AppstoreOutlined /> 看板模板库
          </Title>
          <Paragraph type="secondary" style={{ marginBottom: 0, marginTop: 4 }}>
            从 100 套 HTML5 大屏模板中精选 {DASHBOARD_TEMPLATES.length} 套，后续可批量资产化为可编辑模板插件。
          </Paragraph>
        </div>
        <Segmented
          options={categories}
          value={filter}
          onChange={(v) => setFilter(v as string)}
        />
      </div>

      {list.length === 0 ? (
        <Empty description="该分类暂无模板" style={{ marginTop: 80 }} />
      ) : (
        <Row gutter={[20, 20]} style={{ marginTop: 20 }}>
          {list.map((t) => (
            <Col key={t.id} xs={24} sm={12} md={8} lg={6} xl={4}>
              <Card
                hoverable
                onClick={() => setActive(t)}
                styles={{ body: { padding: 12 } }}
                cover={
                  <div style={{ height: 150, overflow: 'hidden', background: '#0b1d3a', position: 'relative' }}>
                    <Image
                      src={templatePosterUrl(t)}
                      alt={t.name}
                      height={150}
                      width="100%"
                      preview={false}
                      style={{ objectFit: 'cover' }}
                      fallback="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100' height='80'%3E%3Crect width='100' height='80' fill='%230b1d3a'/%3E%3Ctext x='50' y='45' fill='%2388a' font-size='10' text-anchor='middle'%3E海报加载中%3C/text%3E%3C/svg%3E"
                    />
                  </div>
                }
              >
                <Card.Meta
                  title={
                    <Tooltip title={t.name}>
                      <span style={{ fontSize: 14 }}>{t.name}</span>
                    </Tooltip>
                  }
                  description={
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Tag color={CategoryColors[t.category] ?? 'default'}>{t.category}</Tag>
                      <Text type="secondary" ellipsis style={{ fontSize: 12 }}>
                        {t.description}
                      </Text>
                    </Space>
                  }
                />
              </Card>
            </Col>
          ))}
        </Row>
      )}

      <Drawer
        title={active ? active.name : ''}
        width={760}
        open={!!active}
        onClose={() => setActive(null)}
        destroyOnClose
        extra={
          <Button
            type="link"
            icon={<ExportOutlined />}
            href={active ? templateIndexUrl(active) : undefined}
            target="_blank"
          >
            新窗口打开
          </Button>
        }
      >
        {active && (
          <Tabs
            defaultActiveKey="jump"
            items={[
              {
                key: 'jump',
                label: (
                  <span>
                    <EyeOutlined /> 连接跳转
                  </span>
                ),
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Paragraph type="secondary">
                      直接加载模板原生 <Text code>index.html</Text>（含内置 CSS/JS/图片），
                      所见即买来的原始大屏效果。
                    </Paragraph>
                    <Button
                      type="primary"
                      icon={<EyeOutlined />}
                      href={templateIndexUrl(active)}
                      target="_blank"
                    >
                      在浏览器新页面打开大屏
                    </Button>
                    <div
                      style={{
                        border: '1px solid #2a3b5c',
                        borderRadius: 8,
                        overflow: 'hidden',
                        background: '#000',
                        height: 420,
                      }}
                    >
                      <iframe
                        title={active.name}
                        src={templateIndexUrl(active)}
                        style={{ width: '100%', height: '100%', border: 'none', background: '#000' }}
                      />
                    </div>
                  </Space>
                ),
              },
              {
                key: 'plugin',
                label: (
                  <span>
                    <ApiOutlined /> 插件
                  </span>
                ),
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Paragraph type="secondary">
                      按《DSH-EChart 动态数据看板设计 v1.0》，该静态模板资产化后会注册为一个「模板插件」，
                      由编辑器一键套用。以下为预览清单（layout/theme 待在编辑器内生成）：
                    </Paragraph>
                    <pre
                      style={{
                        background: '#0f1830',
                        color: '#9fd0ff',
                        padding: 16,
                        borderRadius: 8,
                        fontSize: 12,
                        overflowX: 'auto',
                        maxHeight: 360,
                      }}
                    >
                      {JSON.stringify(buildPluginManifest(active), null, 2)}
                    </pre>
                    <Tooltip title="资产化流水线（AI 反解 HTML→layout.json/theme.json）将在后续版本开放">
                      <Button icon={<ApiOutlined />} disabled>
                        注册为模板插件（待开发）
                      </Button>
                    </Tooltip>
                  </Space>
                ),
              },
              {
                key: 'editor',
                label: (
                  <span>
                    <EditOutlined /> 编辑器
                  </span>
                ),
                children: (
                  <Space direction="vertical" size={12} style={{ width: '100%' }}>
                    <Paragraph type="secondary">
                      已接入可视化编辑器（<Text code>/admin/dashboard-templates/edit/:id</Text>）。
                      该静态模板已资产化为可编辑版式树（layout/theme），进入后可直接拖拽改造布局、改文字、换肤、预览。
                    </Paragraph>
                    <Button
                      type="primary"
                      icon={<EditOutlined />}
                      onClick={() => {
                        // 内部路由跳转，复用后台布局与鉴权，不新开窗口
                        window.location.href = `/admin/dashboard-templates/edit/${active.id}`;
                      }}
                    >
                      进入模板编辑器
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Drawer>
    </div>
  );
};

export default DashboardTemplatesPage;
