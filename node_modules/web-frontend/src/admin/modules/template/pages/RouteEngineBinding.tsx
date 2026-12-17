/**
 * 路由绑定页（★2026-08-05 新增）
 * --------------------------------------------------------------------------
 * 让管理员一眼看到：
 *   1. 当前注册了哪些渲染引擎（display_name 可读名）
 *   2. 官网导航菜单路由 ↔ 引擎绑定关系
 *   3. 路由绑定缺失时会高亮警告（"跟随全局策略"可能导致生产事故）
 *
 * 数据来源：
 *   - GET /api/v1/render-engines?page_size=100 —— 引擎版本
 *   - GET /api/v1/nav-menus/flat —— 菜单（config.render_engine 字段）
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Card, Col, Empty, Row, Space, Spin, Table, Tag, Tooltip, Typography, Popover } from 'antd';
import { ReloadOutlined, LinkOutlined, AppstoreOutlined, MenuOutlined, ApiOutlined } from '@ant-design/icons';

const { Title, Paragraph, Text } = Typography;

// ===== 类型 =====
interface RenderEngineRecord {
  id: string;
  engine_key: string;
  version: string;
  engine_kind: string;
  viewer_path: string | null;
  status: string;
  priority: number;
  display_name?: string | null;
}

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
  config: { render_engine?: { engine_key: string; version?: string; viewer_path?: string } } | null;
  children?: NavMenuItem[];
}

// 复用 NavMenuManagement 同样的本地 fetch 工具（避免引入跨模块依赖）
async function apiFetch<T>(url: string): Promise<T> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('access_token') : null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`/api/v1${url}`, { headers });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { const body = await res.json(); if (body?.detail) detail = body.detail; } catch {}
    throw new Error(detail);
  }
  return res.json();
}

function pickLabel(label: Record<string, string> | undefined): string {
  if (!label) return '';
  return label['zh-CN'] || label['en-US'] || label['zh'] || label['en'] || Object.values(label)[0] || '';
}

const STATUS_COLOR: Record<string, string> = {
  stable: 'green',
  beta: 'gold',
  disabled: 'default',
  archived: 'red',
};

export default function RouteEngineBinding() {
  const [engines, setEngines] = useState<RenderEngineRecord[]>([]);
  const [menus, setMenus] = useState<NavMenuItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eng, men] = await Promise.all([
        apiFetch<{ data: RenderEngineRecord[] }>('/render-engines?page_size=100'),
        apiFetch<{ data: NavMenuItem[] }>('/nav-menus/flat'),
      ]);
      setEngines(Array.isArray(eng?.data) ? eng.data : []);
      setMenus(Array.isArray(men?.data) ? men.data : []);
    } catch (e: any) {
      setError(e?.message || '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const flattenedMenus = useMemo(() => flattenMenus(menus), [menus]);

  // ★ 每个引擎被绑定的菜单详情（用于展开子列表）
  const engineBoundMenus = useMemo(() => {
    const map = new Map<string, NavMenuItem[]>();
    for (const m of flattenedMenus) {
      const re = m.config?.render_engine;
      if (re?.engine_key) {
        if (!map.has(re.engine_key)) map.set(re.engine_key, []);
        map.get(re.engine_key)!.push(m);
      }
    }
    return map;
  }, [flattenedMenus]);

  if (loading && engines.length === 0 && menus.length === 0) {
    return <div style={{ padding: 24, textAlign: 'center' }}><Spin /></div>;
  }

  return (
    <div>
      {/* ★ 权威编辑入口说明 */}
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="本页只读监测，不提供编辑入口"
        description={
          <>
            引擎绑定的权威编辑入口是 <a href="/admin/templates/nav-menus" target="_self"><b>导航菜单管理</b></a>。
            编辑任意菜单 → 切到「渲染引擎」Tab → 选择引擎 + 锁定版本（可选）+ 自定义 viewer_path（可选）→ 保存。
            本页用于：① 一眼看清引擎被几个菜单绑定；② 发现「跟随全局」的高风险菜单并快速跳过去改。
          </>
        }
      />

      {/* 错误提示 */}
      {error && (
        <Alert
          type="error"
          showIcon
          message="加载失败"
          description={error}
          action={<Button size="small" onClick={load}>重试</Button>}
          style={{ marginBottom: 16 }}
        />
      )}

      <Space style={{ marginBottom: 16 }}>
        <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
        <Text type="secondary">
          共 <Text strong>{engines.length}</Text> 个引擎版本，
          <Text strong>{flattenedMenus.length}</Text> 个菜单（含子菜单），
          其中 <Text strong>{flattenedMenus.filter(m => m.config?.render_engine).length}</Text> 个已绑定引擎
        </Text>
      </Space>

      {/* 第一区：引擎版本清单 */}
      <Card title={<span><ApiOutlined /> 已注册引擎版本</span>} size="small" style={{ marginBottom: 16 }}>
        {engines.length === 0 ? (
          <Empty description="暂无引擎版本" />
        ) : (
          <Table
            size="small"
            rowKey="id"
            dataSource={engines}
            pagination={false}
            columns={[
              {
                title: '可读名称',
                dataIndex: 'display_name',
                render: (_, r) => (
                  <Space direction="vertical" size={0}>
                    <Text strong>{r.display_name || `${r.engine_key}@${r.version}`}</Text>
                    {r.display_name && <Text type="secondary" style={{ fontSize: 11 }}>{r.engine_key}@{r.version}</Text>}
                  </Space>
                ),
              },
              { title: '类型', dataIndex: 'engine_kind', render: (k) => <Tag>{k}</Tag>, width: 90 },
              {
                title: '状态',
                dataIndex: 'status',
                render: (s) => <Tag color={STATUS_COLOR[s]}>{s}</Tag>,
                width: 90,
              },
              { title: '优先级', dataIndex: 'priority', width: 80 },
              {
                title: 'viewer 路径',
                dataIndex: 'viewer_path',
                render: (p) => p ? <code style={{ fontSize: 11 }}>{p}</code> : <Text type="secondary">-</Text>,
              },
              {
                title: '绑定菜单',
                key: 'boundMenus',
                width: 220,
                render: (_, r) => {
                  const bound = engineBoundMenus.get(r.engine_key) || [];
                  if (bound.length === 0) {
                    return <Tag color="default">未绑定</Tag>;
                  }
                  // 使用 Popover 展示绑定的菜单详情
                  const content = (
                    <div style={{ maxWidth: 360 }}>
                      <Text strong style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                        <MenuOutlined style={{ marginRight: 4 }} />
                        共 {bound.length} 个菜单使用此引擎
                      </Text>
                      {bound.map(m => {
                        const re = m.config?.render_engine;
                        return (
                          <div
                            key={m.id}
                            style={{
                              padding: '4px 0',
                              borderBottom: '1px solid #f0f0f0',
                              fontSize: 12,
                            }}
                          >
                            <Space direction="vertical" size={2} style={{ width: '100%' }}>
                              <Space>
                                <Text strong style={{ fontSize: 12 }}>{pickLabel(m.label)}</Text>
                                {m.is_visible ? (
                                  <Tag color="green" style={{ fontSize: 10, margin: 0 }}>可见</Tag>
                                ) : (
                                  <Tag color="default" style={{ fontSize: 10, margin: 0 }}>隐藏</Tag>
                                )}
                              </Space>
                              <Space size={4}>
                                <code style={{ fontSize: 11, background: '#f5f5f5', padding: '1px 4px' }}>{m.route}</code>
                                {re?.version && (
                                  <Tag color="blue" style={{ fontSize: 10, margin: 0 }}>v{re.version}</Tag>
                                )}
                              </Space>
                              <a
                                href={`/admin/templates/nav-menus?menuId=${m.id}`}
                                target="_self"
                                style={{ fontSize: 11 }}
                              >
                                编辑此菜单 →
                              </a>
                            </Space>
                          </div>
                        );
                      })}
                    </div>
                  );
                  return (
                    <Popover
                      title={`${r.display_name || r.engine_key} — 绑定菜单`}
                      content={content}
                      trigger="click"
                      placement="bottomLeft"
                    >
                      <Tag
                        color="blue"
                        style={{ cursor: 'pointer' }}
                      >
                        <MenuOutlined style={{ marginRight: 4 }} />
                        {bound.length} 个菜单
                      </Tag>
                    </Popover>
                  );
                },
              },
            ]}
          />
        )}
      </Card>

      {/* 第二区：菜单 → 引擎 绑定关系 */}
      <Card title={<span><LinkOutlined /> 菜单路由 ↔ 引擎绑定</span>} size="small">
        {flattenedMenus.length === 0 ? (
          <Empty description="暂无菜单" />
        ) : (
          <Table
            size="small"
            rowKey="id"
            dataSource={flattenedMenus}
            pagination={false}
            columns={[
              {
                title: '菜单',
                dataIndex: 'label',
                width: 200,
                render: (_, r) => (
                  <Space>
                    <Text strong>{pickLabel(r.label)}</Text>
                    {!r.is_visible && <Tag color="default">隐藏</Tag>}
                  </Space>
                ),
              },
              {
                title: '路由',
                dataIndex: 'route',
                render: (rt) => <code style={{ fontSize: 11 }}>{rt}</code>,
              },
              {
                title: '组件',
                dataIndex: 'page_component',
                width: 160,
                render: (c) => c ? <Text style={{ fontSize: 12 }}>{c}</Text> : <Text type="secondary">-</Text>,
              },
              {
                title: '绑定引擎',
                key: 'engine',
                width: 280,
                render: (_, r) => {
                  const re = r.config?.render_engine;
                  if (!re?.engine_key) {
                    return (
                      <Tooltip title="未绑定：跟随全局 stable 策略（resolveViewer 兜底）。建议显式绑定以避免升级事故。">
                        <Tag color="warning" icon={<AppstoreOutlined />}>跟随全局</Tag>
                      </Tooltip>
                    );
                  }
                  const eng = engines.find(e => e.engine_key === re.engine_key);
                  const dispName = eng?.display_name || re.engine_key;
                  const version = re.version || `最新 stable`;
                  const status = eng?.status || 'unknown';
                  return (
                    <Space size={4}>
                      <Tag color={STATUS_COLOR[status] || 'default'}>{status}</Tag>
                      <Text strong>{dispName}</Text>
                      <Text type="secondary">@{version}</Text>
                      {re.viewer_path && (
                        <Tooltip title={`自定义路径：${re.viewer_path}`}>
                          <Tag color="magenta">自定义路径</Tag>
                        </Tooltip>
                      )}
                    </Space>
                  );
                },
              },
              {
                title: '编辑入口',
                key: 'edit',
                width: 120,
                render: (_, r) => (
                  <a
                    href={`/admin/templates/nav-menus?menuId=${r.id}`}
                    target="_self"
                    style={{ fontSize: 12 }}
                  >
                    前往编辑菜单 →
                  </a>
                ),
              },
            ]}
          />
        )}
      </Card>

      {/* 第三区：路由清单（前后端路由对照） */}
      <Card title={<span><LinkOutlined /> 前后端路由入口</span>} size="small" style={{ marginTop: 16 }}>
        <Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 8 }}>
          前端路由（src/web-frontend/src/admin/core/menu/registry.ts）+ 后端路由（backend/app/main.py）的入口清单。点击跳转测试。
        </Paragraph>
        <Row gutter={8}>
          <Col span={12}>
            <Title level={5}>前端后台路由</Title>
            {[
              { path: '/admin/templates', component: 'AssetCenter', desc: '统一资产中心（引擎/路由/模板/组件）' },
              { path: '/admin/templates/nav-menus', component: 'NavMenuManagement', desc: '导航菜单 + 引擎绑定' },
              { path: '/admin/templates/official', component: 'OfficialTemplateManagement', desc: '官网模板（Gallery/Showcase）' },
            ].map(r => (
              <Card size="small" key={r.path} style={{ marginBottom: 6, background: '#fafafa' }}>
                <code style={{ fontSize: 12 }}>{r.path}</code>
                <div style={{ fontSize: 11, color: '#666' }}>→ {r.component} · {r.desc}</div>
              </Card>
            ))}
          </Col>
          <Col span={12}>
            <Title level={5}>官网前台入口（菜单绑定引擎生效）</Title>
            {flattenedMenus.filter(m => m.is_visible && !m.parent_id).slice(0, 12).map(m => {
              const re = m.config?.render_engine;
              return (
                <Card size="small" key={m.id} style={{ marginBottom: 6, background: '#fafafa' }}>
                  <Space>
                    <code style={{ fontSize: 12 }}>{m.route}</code>
                    {re?.engine_key
                      ? <Tag color="blue">{re.engine_key}{re.version ? `@${re.version}` : ''}</Tag>
                      : <Tag color="default">跟随全局</Tag>}
                  </Space>
                  <div style={{ fontSize: 11, color: '#666' }}>{pickLabel(m.label)}</div>
                </Card>
              );
            })}
          </Col>
        </Row>
      </Card>
    </div>
  );
}

// ===== 工具：展平菜单树 =====
function flattenMenus(menus: NavMenuItem[]): NavMenuItem[] {
  const out: NavMenuItem[] = [];
  const walk = (list: NavMenuItem[]) => {
    for (const m of list) {
      out.push(m);
      if (m.children?.length) walk(m.children);
    }
  };
  walk(menus);
  return out.sort((a, b) => a.sort_order - b.sort_order);
}