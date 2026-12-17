/**
 * 阶段 5-①：渲染引擎版本管理
 * --------------------------------------------------------------------------
 * 对应方案《OK渲染引擎插件化与后台版本控制-可行性技术方案》§3.11 资产中心「引擎版本」页签。
 *
 * 能力：
 *  1. 列出所有引擎版本（按 engine_kind / status 过滤）
 *  2. 注册新引擎版本（POST /api/v1/render-engines）
 *  3. 状态机：beta → stable → disabled / archived（PUT /api/v1/render-engines/:id）
 *  4. 一键设「全局稳定版」：将某版本置为 stable 且 priority 最高（同类 kind 中最低）
 *  5. 一键回滚：将当前 stable 降级为 beta，仅记录，不删历史
 *  6. 下线版本（DELETE /api/v1/render-engines/:id）
 *  7. 每次写操作后 invalidateEngineCache()，使前端 resolveViewer 缓存立即失效（§3.8.2 验收点）
 *
 * 复用 NavMenuManagement 的 apiFetch（原生 fetch，避免 axios camelCase 转换打乱后端字段）。
 */
import React, { useState, useEffect, useCallback } from 'react';
import { Button, Space, Tag, Input, Select, InputNumber, Modal, Popconfirm, Tooltip, Alert, Switch, Tabs } from 'antd';
import { message } from '@/shared/message';
import {
  PlusOutlined, ReloadOutlined, EditOutlined, DeleteOutlined,
  StarOutlined, RollbackOutlined, HistoryOutlined, CopyOutlined, InfoCircleOutlined,
  LinkOutlined,
} from '@ant-design/icons';
import { invalidateEngineCache } from '@/core/template/resolveViewer';
import UnifiedTable from '@/admin/components/UnifiedTable';
import ViewerParamsForm from '../components/ViewerParamsForm';
import type { ViewerParams } from '@/types/render-config';

const API_BASE = '/api/v1';

async function apiFetch(url: string, options: RequestInit = {}) {
  const fullUrl = `${API_BASE}${url}`;
  const res = await fetch(fullUrl, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail || detail; } catch { /* ignore */ }
    throw new Error(`${res.status} ${detail}`);
  }
  return res.json();
}

interface RenderEngineRecord {
  id: string;
  engine_key: string;
  version: string;
  engine_kind: string;
  viewer_path: string;
  status: string;
  priority: number;
  display_name?: string;
  alias?: string;
  gpu_tier?: string;
  max_file_size?: number;
  entry_params?: Record<string, any>;
  checksum?: string;
  created_at?: string;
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
  created_at?: string;
  updated_at?: string;
}

const STATUS_COLOR: Record<string, string> = {
  stable: 'green',
  beta: 'blue',
  disabled: 'default',
  archived: 'red',
};

// ⚠ 关键：engine_key（引擎产品名，如 viewer26/unity）与 engine_kind（渲染技术栈，如 iframe/spark）
//    是两个不同维度，必须分开。engine_kind 的枚举必须与后端 VALID_ENGINE_KIND 完全一致，
//    否则 POST 会被后端 _check_kind 拒绝（422）。此前误将两者混用同一组 viewer26/... 值，已修正。
// 与后端 app/api/v1/render_engines.py 的 VALID_ENGINE_KIND 保持一致（6 个技术栈）
const ENGINE_KINDS = ['iframe', 'spark', 'threepipe', 'aholo', 'mkkellogg', 'playcanvas'];
const VALID_STATUS = ['stable', 'beta', 'disabled', 'archived'];
const th: React.CSSProperties = { padding: '8px 12px', fontWeight: 600, borderBottom: '2px solid #e8e8e8' };
const td: React.CSSProperties = { padding: '8px 12px' };

const safeAlias = (row: RenderEngineRecord) => (row as any).alias || '';

function pickLabel(label: Record<string, string> | undefined): string {
  if (!label) return '';
  return label['zh-CN'] || label['en-US'] || label['zh'] || label['en'] || Object.values(label)[0] || '';
}

function flattenMenus(menus: NavMenuItem[]): NavMenuItem[] {
  const out: NavMenuItem[] = [];
  const walk = (list: NavMenuItem[]) => {
    for (const m of list) {
      out.push(m);
      if (m.children?.length) walk(m.children);
    }
  };
  walk(menus);
  return out;
}

export default function EngineVersionManagement() {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<RenderEngineRecord[]>([]);
  const [kindFilter, setKindFilter] = useState<string | undefined>(undefined);
  const [statusFilter, setStatusFilter] = useState<string | undefined>(undefined);

  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<RenderEngineRecord | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});
  const [entryParams, setEntryParams] = useState<ViewerParams>({});
  const [editTab, setEditTab] = useState('basic');

  // 阶段 6：配置快照 / 一键回滚
  const [snapOpen, setSnapOpen] = useState(false);
  const [snapshots, setSnapshots] = useState<any[]>([]);
  const [snapLoading, setSnapLoading] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);

  // ★ 复制引擎（物理隔离副本）：给某菜单路由作为独立渲染实例
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [cloneSrc, setCloneSrc] = useState<RenderEngineRecord | null>(null);
  const [cloneForm, setCloneForm] = useState<{
    engine_key: string; display_name: string; alias: string; version: string; direct_root: boolean;
  }>({
    engine_key: '', display_name: '', alias: '', version: '', direct_root: false,
  });

  // ★ viewer 路径健康检查：engine_key@version -> { status, detail }，用于列表标红/绿
  const [healthMap, setHealthMap] = useState<Record<string, { status: string; detail: string }>>({});

  // ★ 路由绑定：菜单 → 引擎对应关系（用于引擎版本展开子列表）
  const [menus, setMenus] = useState<NavMenuItem[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (kindFilter) params.set('engine_kind', kindFilter);
      if (statusFilter) params.set('status', statusFilter);
      const [json, menuJson] = await Promise.all([
        apiFetch(`/render-engines?${params.toString()}`),
        apiFetch('/nav-menus/flat').catch(() => ({ data: [] })),
      ]);
      setMenus(Array.isArray(menuJson?.data) ? menuJson.data : []);
      let list = (json.data as RenderEngineRecord[]) || [];
      // ★ 默认排序：有绑定菜单的引擎排在前面（同绑定时 stable 优先、priority 高优先）
      //   用户手动点过列排序后，以用户排序为准（持久化恢复）
      try {
        const raw = localStorage.getItem('unified_table_sort_admin_engine_version_v2');
        if (raw) {
          const ps = JSON.parse(raw);
          if (ps?.order && ps.field) {
            const dir = ps.order === 'asc' ? 1 : -1;
            list = [...list].sort((a: any, b: any) => {
              const av = a[ps.field]; const bv = b[ps.field];
              if (av === bv) return 0; if (av == null) return -dir; if (bv == null) return dir;
              if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
              return String(av).localeCompare(String(bv)) * dir;
            });
          } else {
            // 无用户排序 → 应用默认排序：绑定数降序 → stable优先 → priority降序
            list = [...list].sort((a: any, b: any) => {
              // 此处需等 menus 加载后才能算绑定数，先按 status+priority 排，load 结束后再二次排
              const statusOrder: Record<string, number> = { stable: 0, beta: 1, disabled: 2, archived: 3 };
              const sa = statusOrder[a.status] ?? 99; const sb = statusOrder[b.status] ?? 99;
              if (sa !== sb) return sa - sb;
              return (b.priority ?? 0) - (a.priority ?? 0);
            });
          }
        } else {
          // 同上默认排序
          const statusOrder: Record<string, number> = { stable: 0, beta: 1, disabled: 2, archived: 3 };
          list = [...list].sort((a: any, b: any) => {
            const sa = statusOrder[a.status] ?? 99; const sb = statusOrder[b.status] ?? 99;
            if (sa !== sb) return sa - sb;
            return (b.priority ?? 0) - (a.priority ?? 0);
          });
        }
      } catch { /* ignore */ }

      // ★ 菜单加载后二次排序：把有绑定的引擎提到前面（在已有排序基础上稳定排序）
      //   注意：menus 在 Promise.all 中已并行加载，此时 flattenedMenus 尚未计算（依赖 setState）
      //   所以这里用 menuJson 原始数据做初步排序，expandedRowRender 用 state 版本
      const flatMenuList = Array.isArray(menuJson?.data) ? flattenMenus(menuJson.data) : [];
      setData(list); // 先设数据触发渲染
      // 延迟应用绑定排序（等 menus state 更新后 boundMenus 才准）
      setTimeout(() => {
        setData((prev) => {
          const boundCounts = new Map<string, number>();
          for (const m of flatMenuList) {
            const re = m.config?.render_engine;
            if (re?.engine_key) boundCounts.set(re.engine_key, (boundCounts.get(re.engine_key) || 0) + 1);
          }
          return [...prev].sort((a, b) => {
            const ca = boundCounts.get(a.engine_key) || 0; const cb = boundCounts.get(b.engine_key) || 0;
            if (ca !== cb) return cb - ca; // 绑定多的在前
            return 0; // 保持其他排序不变
          });
        });
      }, 0);

      // 并行拉取健康检查，构建 engine_key@version -> status 映射
      try {
        const health = await apiFetch('/render-engines/health');
        const map: Record<string, { status: string; detail: string }> = {};
        (health.data as any[] || []).forEach((h: any) => {
          map[`${h.engine_key}@${h.version}`] = { status: h.status, detail: h.detail };
        });
        setHealthMap(map);
      } catch (e: any) {
        // 健康检查失败不阻塞列表展示（旧后端可能不支持该接口）
        console.warn('健康检查接口不可用（忽略）:', e.message);
      }
    } catch (e: any) {
      message.error(`加载引擎版本失败：${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [kindFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);

  // 写操作后统一：刷新 + 失效缓存（满足 §3.8.2「后台操作立即全站生效」）
  const afterWrite = useCallback(async (okMsg: string) => {
    invalidateEngineCache();
    message.success(okMsg);
    await load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setEditTab('basic');
    setForm({
      engine_key: 'viewer26', engine_kind: 'iframe', version: '',
      viewer_path: '/app/supersplat-viewer26/index.html', // ★ 与实际 seed 路径对齐
      status: 'beta', priority: 100, gpu_tier: 'high', max_file_size: 157286400,
      display_name: '', alias: '',
    });
    setEntryParams({});
    setEditOpen(true);
  };

  const openEdit = (row: RenderEngineRecord) => {
    setEditing(row);
    setEditTab('basic');
    // ★ 2026-08-06 修正：EngineVersionManagement 用 apiFetch（原生 fetch）拉数据，**不走 axios 拦截器**，
    //   所以 row 是后端原始 snake_case（不是 camelCase）。读 snake_case：
    setForm({
      engine_key: row.engine_key, version: row.version, engine_kind: row.engine_kind,
      viewer_path: row.viewer_path, status: row.status, priority: row.priority,
      gpu_tier: row.gpu_tier || 'high', max_file_size: row.max_file_size || 157286400,
      // ★ 2026-08-06 修复：apiFetch 用 fetch（不走 axios），所以 row.display_name 保持 snake_case
      display_name: (row as any).display_name || '',
      alias: (row as any).alias || '',
    });
    setEntryParams(row.entry_params || {});
    setEditOpen(true);
  };

  const submitForm = async () => {
    if (!form.engine_key || !form.version || !form.viewer_path) {
      message.warning('engine_key / version / viewer_path 为必填');
      return;
    }
    try {
      if (editing) {
        await apiFetch(`/render-engines/${editing.id}`, {
          method: 'PUT', body: JSON.stringify({
            status: form.status, priority: Number(form.priority),
            viewer_path: form.viewer_path, gpu_tier: form.gpu_tier,
            max_file_size: Number(form.max_file_size),
            display_name: form.display_name || null,
            alias: form.alias || null,
            version: form.version || null,  // ★ 2026-08-25 允许编辑版本号
            entry_params: entryParams || {},
          }),
        });
        await afterWrite('引擎版本已更新');
      } else {
        await apiFetch(`/render-engines`, {
          method: 'POST', body: JSON.stringify({
            engine_key: form.engine_key, version: form.version, engine_kind: form.engine_kind,
            viewer_path: form.viewer_path, status: form.status, priority: Number(form.priority),
            gpu_tier: form.gpu_tier, max_file_size: Number(form.max_file_size),
            display_name: form.display_name || null,
            alias: form.alias || null,
            entry_params: entryParams || {},
          }),
        });
        await afterWrite('引擎版本已注册');
      }
      setEditOpen(false);
    } catch (e: any) {
      message.error(`保存失败：${e.message}`);
    }
  };

  // 一键设稳定版：同类 kind 中置为 stable 且 priority 取「当前最高 + 1」（priority 越大越优先）
  // ★ 修复：此前误设 priority=0（最低优先级），导致「全局稳定版」反而成为同类中优先级最低，
  //   resolveViewer 的 pickStable/pickGlobalStable 按 priority 降序取最高，晋升后可能仍选中旧版本。
  const promoteStable = async (row: RenderEngineRecord) => {
    try {
      // 同类 kind 中最高 priority + 1，确保晋升后成为最高优先（但留 1 个增量，避免覆盖为 0）
      const sameKind = data.filter((e) => e.engine_kind === row.engine_kind);
      const maxPri = sameKind.reduce((m, e) => Math.max(m, e.priority ?? 0), 0);
      const newPri = Math.max(maxPri + 1, 1);
      await apiFetch(`/render-engines/${row.id}`, {
        method: 'PUT', body: JSON.stringify({ status: 'stable', priority: newPri }),
      });
      await afterWrite(`「${row.engine_key}@${row.version}」已设为全局稳定版（priority ${newPri}）`);
    } catch (e: any) {
      message.error(`晋升失败：${e.message}`);
    }
  };

  // 一键回滚：当前 stable 降级为 beta（保留历史，不删）
  const rollback = async (row: RenderEngineRecord) => {
    try {
      await apiFetch(`/render-engines/${row.id}`, {
        method: 'PUT', body: JSON.stringify({ status: 'beta' }),
      });
      await afterWrite(`「${row.engine_key}@${row.version}」已回滚至 beta`);
    } catch (e: any) {
      message.error(`回滚失败：${e.message}`);
    }
  };

  const remove = async (row: RenderEngineRecord) => {
    try {
      await apiFetch(`/render-engines/${row.id}`, { method: 'DELETE' });
      await afterWrite(`「${row.engine_key}@${row.version}」已下线`);
    } catch (e: any) {
      message.error(`下线失败：${e.message}`);
    }
  };

  // 阶段 6：打开配置快照面板并加载列表
  const openSnapshots = async () => {
    setSnapOpen(true);
    setSnapLoading(true);
    try {
      const json = await apiFetch(`/render-snapshots`);
      setSnapshots((json.data as any[]) || []);
    } catch (e: any) {
      message.error(`加载快照失败：${e.message}`);
    } finally {
      setSnapLoading(false);
    }
  };

  // 阶段 6：一键回滚到指定快照（恢复 render_engines + render_strategy）
  const restoreSnapshot = async (id: string, createdAt: string) => {
    setRestoring(id);
    try {
      await apiFetch(`/render-snapshots/${id}/restore`, { method: 'POST' });
      invalidateEngineCache();
      message.success(`已回滚到快照 ${createdAt}`);
      setSnapOpen(false);
      await load();
    } catch (e: any) {
      message.error(`回滚失败：${e.message}`);
    } finally {
      setRestoring(null);
    }
  };

  const setField = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  // ★ 路由绑定：引擎 key → 菜单列表（含嵌套子菜单）— 提前定义，供 handleSortChange 引用
  const flattenedMenus = React.useMemo(() => flattenMenus(menus), [menus]);
  const boundMenus = React.useMemo(() => {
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

  // 统一排序：UnifiedTable 仅负责排序指示器与持久化，实际数据重排在此客户端完成
  // （render-engines 接口未支持服务端排序，故前端按列 key 重排）
  const handleSortChange = useCallback((field: string, order: 'asc' | 'desc' | null) => {
    if (!order) return; // 取消排序：恢复默认排序（绑定优先）
    setData((prev) => {
      const arr = [...prev];
      const dir = order === 'asc' ? 1 : -1;
      arr.sort((a: any, b: any) => {
        // ★ bound_menus 特殊处理：从 boundMenus Map 取值
        if (field === 'bound_menus') {
          const ca = boundMenus.get(a.engine_key)?.length || 0;
          const cb = boundMenus.get(b.engine_key)?.length || 0;
          return (ca - cb) * dir;
        }
        const av = a[field]; const bv = b[field];
        if (av === bv) return 0; if (av == null) return -dir; if (bv == null) return dir;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });
      return arr;
    });
  }, [boundMenus]);

  const expandedRowRender = useCallback((row: RenderEngineRecord) => {
    const menusForKey = boundMenus.get(row.engine_key) || [];
    return (
      <div style={{ margin: '8px 16px 16px' }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>
          路由绑定：{menusForKey.length ? `${menusForKey.length} 个菜单` : '未绑定任何菜单'}
        </div>
        {menusForKey.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="当前引擎版本未绑定到任何菜单"
            description="未绑定的引擎不会被任何页面使用。如需使用，请到「菜单管理 → 渲染引擎」Tab 进行绑定。"
          />
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: '#fafafa', textAlign: 'left' }}>
                <th style={th}>菜单名称</th>
                <th style={th}>路由</th>
                <th style={th}>绑定时间</th>
                <th style={th}>锁定版本</th>
                <th style={th}>操作</th>
              </tr>
            </thead>
            <tbody>
              {menusForKey.map((m) => (
                <tr key={m.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                  <td style={td}>{pickLabel(m.label) || m.page_title || '-'}</td>
                  <td style={td}><code>{m.route || '-'}</code></td>
                  <td style={td}>{m.updated_at ? new Date(m.updated_at).toLocaleString() : (m.created_at ? new Date(m.created_at).toLocaleString() : '-')}</td>
                  <td style={td}>{m.config?.render_engine?.version || <Tag color="default">跟随全局</Tag>}</td>
                  <td style={td}>
                    <Button
                      type="link"
                      size="small"
                      href={`/admin/templates/nav-menus?menuId=${m.id}`}
                    >
                      去菜单编辑
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    );
  }, [boundMenus]);

  // ★ 复制引擎：打开命名弹窗
  const openClone = (row: RenderEngineRecord) => {
    setCloneSrc(row);
    // 默认新 key = 源引擎 key + -copy；若已有则后端自动去重
    setCloneForm({
      engine_key: `${row.engine_key}-copy`,
      display_name: `${(row as any).display_name || `${row.engine_key}@${row.version}`} 副本`,
      alias: (row as any).alias || '',
      version: row.version,
      direct_root: false,
    });
    setCloneOpen(true);
  };

  // ★ 复制引擎：提交（POST /render-engines/:id/clone）
  const cloneSubmit = async () => {
    if (!cloneSrc) return;
    if (!cloneForm.engine_key.trim()) {
      message.warning('新引擎 key 不能为空');
      return;
    }
    setCloning(true);
    try {
      const json = await apiFetch(`/render-engines/${cloneSrc.id}/clone`, {
        method: 'POST',
        body: JSON.stringify({
          new_engine_key: cloneForm.engine_key.trim(),
          new_display_name: cloneForm.display_name.trim() || null,
          new_alias: cloneForm.alias.trim() || null,
          new_version: cloneForm.version.trim() || null,
          direct_root: cloneForm.direct_root,
        }),
      });
      const dirCopied = json?.dir_copied;
      invalidateEngineCache();
      message.success(
        dirCopied
          ? `已复制引擎「${cloneSrc.engine_key}」→ ${json.data.engine_key}（含 viewer 目录物理副本）`
          : `已复制引擎记录「${cloneSrc.engine_key}」→ ${json.data.engine_key}`,
      );
      setCloneOpen(false);
      await load();
    } catch (e: any) {
      message.error(`复制引擎失败：${e.message}`);
    } finally {
      setCloning(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 180px)' }}>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'hidden' }}>
        <UnifiedTable
          storageKey="admin_engine_version_v2"
          loading={loading}
          rowKey="id"
          dataSource={data}
          pagination={{ pageSize: 20 }}
          scroll={{ y: 'calc(100vh - 300px)', x: 1190 }}
          toolbar={(
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Select
                allowClear placeholder="按技术栈(engine_kind)" style={{ width: 180 }}
                value={kindFilter} onChange={setKindFilter}
                options={ENGINE_KINDS.map((k) => ({ value: k, label: k }))}
              />
              <Select
                allowClear placeholder="按状态" style={{ width: 140 }}
                value={statusFilter} onChange={setStatusFilter}
                options={VALID_STATUS.map((s) => ({ value: s, label: s }))}
              />
            </div>
          )}
          actions={(
            <Space>
              <Button icon={<ReloadOutlined />} onClick={load} loading={loading}>刷新</Button>
              <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>注册引擎版本</Button>
              <Button icon={<HistoryOutlined />} onClick={openSnapshots}>配置快照 / 一键回滚</Button>
            </Space>
          )}
          resizableColumns
          sortable
          onSortChange={handleSortChange}
          expandable={{
            expandedRowRender,
            rowExpandable: () => true,
          }}
        columns={[
          {
            key: 'display_name',
            title: '可读名称',
            dataIndex: 'display_name',
            width: 160,
            fixed: 'left',
            render: (_: any, row: RenderEngineRecord) => (
              <div>
                <div style={{ fontWeight: 600 }}>{(row as any).display_name || row.engine_key}</div>
                <div style={{ fontSize: 11, color: '#999' }}>{row.engine_key}</div>
              </div>
            ),
          },
          {
            key: 'version_info',
            title: '版本',
            width: 130,
            render: (_: any, row: RenderEngineRecord) => (
              <div>
                <span>{row.version || '—'}</span>
                <Tag color={STATUS_COLOR[row.status] || 'default'} style={{ marginLeft: 6, fontSize: 11 }}>{row.status}</Tag>
              </div>
            ),
          },
          { key: 'engine_kind', title: '类型', dataIndex: 'engine_kind', width: 90, render: (v: string) => <Tag>{v}</Tag> },
          {
            key: 'alias',
            title: '别名',
            dataIndex: 'alias',
            width: 100,
            defaultHidden: true, // 别名大多为空，默认隐藏，用户可开启
            render: (_: any, row: RenderEngineRecord) => (
              <span style={{ color: safeAlias(row) ? undefined : '#999' }}>{safeAlias(row) || '—'}</span>
            ),
          },
          {
            key: 'viewer_path',
            title: 'viewer路径',
            dataIndex: 'viewer_path',
            width: 240,
            render: (_: any, row: RenderEngineRecord) => {
              const h = healthMap[`${row.engine_key}@${row.version}`];
              return (
                <div>
                  <div><code style={{ fontSize: 12 }}>{row.viewer_path || '(npm包渲染)'}</code></div>
                  {!row.viewer_path ? (
                    <Tag color="green" style={{ marginTop: 2, fontSize: 11 }}>npm</Tag>
                  ) : h ? (
                    h.status === 'OK' ? (
                      <Tag color="green" style={{ marginTop: 2, fontSize: 11 }}>viewer正常</Tag>
                    ) : (
                      <Tooltip title={h.detail}>
                        <Tag color="red" style={{ marginTop: 2, fontSize: 11 }}>viewer缺失</Tag>
                      </Tooltip>
                    )
                  ) : null}
                </div>
              );
            },
          },
          {
            key: 'bound_menus',
            title: '绑定菜单',
            width: 100,
            sorter: true,
            render: (_: any, row: RenderEngineRecord) => {
              const count = boundMenus.get(row.engine_key)?.length || 0;
              return count > 0 ? (
                <Tag color="blue" icon={<LinkOutlined />}>{count} 个菜单</Tag>
              ) : (
                <Tag color="default">未绑定</Tag>
              );
            },
          },
          {
            key: 'priority',
            title: '优先级',
            dataIndex: 'priority',
            sorter: true,
            width: 80,
          },
          {
            key: 'created_at',
            title: '创建时间',
            dataIndex: 'created_at',
            width: 150,
            sorter: true,
            render: (v: string | undefined) =>
              v ? new Date(v).toLocaleString() : <span style={{ color: '#999' }}>—</span>,
          },
          {
            key: 'action',
            title: '操作',
            width: 200,
            fixed: 'right',
            render: (_: any, row: RenderEngineRecord) => (
              <Space size={4} wrap>
                <Tooltip title="复制为独立引擎（物理隔离 viewer 目录，供某菜单专用）">
                  <Button size="small" icon={<CopyOutlined />} onClick={() => openClone(row)} />
                </Tooltip>
                <Tooltip title="设为全局稳定版"><Button size="small" icon={<StarOutlined />} onClick={() => promoteStable(row)} disabled={row.status === 'stable'} /></Tooltip>
                <Tooltip title="回滚至 beta"><Button size="small" icon={<RollbackOutlined />} onClick={() => rollback(row)} disabled={row.status !== 'stable'} /></Tooltip>
                <Button size="small" icon={<EditOutlined />} onClick={() => openEdit(row)} />
                <Popconfirm title="确认下线该引擎版本？" onConfirm={() => remove(row)}>
                  <Button size="small" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]}
        locale={{ emptyText: '暂无引擎版本' }}
      />
      </div>

      <Modal
        title={editing ? `编辑引擎版本 ${editing.engine_key}@${editing.version}` : '注册新引擎版本'}
        open={editOpen} onOk={submitForm} onCancel={() => setEditOpen(false)}
        okText="保存" cancelText="取消" destroyOnHidden width={640}
      >
        <Tabs activeKey={editTab} onChange={setEditTab} items={[
          {
            key: 'basic',
            label: '基础',
            children: (
              <Space direction="vertical" style={{ width: '100%' }} size="middle">
                <div><label>引擎产品名(engine_key)</label><Input value={form.engine_key} disabled={!!editing} onChange={(e) => setField('engine_key', e.target.value)} placeholder="如 viewer27" /></div>
                <div><label>可读名称(display_name，用于后台/菜单下拉展示)</label><Input value={form.display_name} onChange={(e) => setField('display_name', e.target.value)} placeholder="如 官网稳定版 / SOG实验版" /></div>
                <div><label>别名（用途标注：渲染/编辑/标注/转换引擎）</label><Input value={form.alias} onChange={(e) => setField('alias', e.target.value)} placeholder="如 渲染引擎" /></div>
                <div>
                  <label>版本 <Tooltip title="编辑时可修改版本号（如 beta → v1.1.0-beta），用于区分同一引擎的不同迭代"><InfoCircleOutlined style={{ color: '#999' }} /></Tooltip></label>
                  <Input value={form.version} onChange={(e) => setField('version', e.target.value)} placeholder="如 1.0.0 / beta / v2.0.0-rc1" />
                </div>
                <div><label>技术栈(engine_kind)</label>
                  <Select style={{ width: '100%' }} value={form.engine_kind} disabled={!!editing}
                    onChange={(v) => setField('engine_kind', v)} options={ENGINE_KINDS.map((k) => ({ value: k, label: k }))} />
                </div>
                <div><label>viewer路径</label><Input value={form.viewer_path} onChange={(e) => setField('viewer_path', e.target.value)} placeholder="/viewers/xxx/index.html" /></div>
                <div><label>状态</label>
                  <Select style={{ width: '100%' }} value={form.status} onChange={(v) => setField('status', v)}
                    options={VALID_STATUS.map((s) => ({ value: s, label: s }))} />
                </div>
                <div style={{ display: 'flex', gap: 16 }}>
                  <div style={{ flex: 1 }}><label>优先级</label><InputNumber style={{ width: '100%' }} min={0} value={form.priority} onChange={(v) => setField('priority', v)} /></div>
                  <div style={{ flex: 1 }}><label>GPU档位</label>
                    <Select style={{ width: '100%' }} value={form.gpu_tier} onChange={(v) => setField('gpu_tier', v)}
                      options={['high', 'mid', 'low'].map((t) => ({ value: t, label: t }))} />
                  </div>
                </div>
              </Space>
            ),
          },
          {
            key: 'props',
            label: '属性',
            children: (
              <div style={{ paddingTop: 8 }}>
                <div style={{ color: '#666', fontSize: 13, marginBottom: 12 }}>
                  设置该引擎版本的默认 viewer 参数，可被菜单/模型的局部配置覆盖。
                </div>
                <ViewerParamsForm value={entryParams} onChange={setEntryParams} />
              </div>
            ),
          },
        ]} />
      </Modal>

      <Modal
        title="配置快照 / 一键回滚"
        open={snapOpen} onCancel={() => setSnapOpen(false)}
        footer={null} width={680} destroyOnHidden
      >
        <p style={{ color: '#888', marginTop: 0 }}>
          每次「注册 / 更新 / 下线引擎版本」或「创建策略」都会自动记录快照。
          选择一个历史快照即可将渲染配置（引擎版本 + 策略）整体回滚，官网刷新后立即生效。
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', background: '#fafafa' }}>
              <th style={th}>快照时间</th><th style={th}>触发原因</th>
              <th style={th}>引擎/策略</th><th style={th}>操作</th>
            </tr>
          </thead>
          <tbody>
            {snapshots.map((s) => {
              const eng = (s.snapshot?.engines || []).length;
              const strat = (s.snapshot?.strategies || []).length;
              return (
                <tr key={s.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                  <td style={td}>{s.created_at ? new Date(s.created_at).toLocaleString() : '-'}</td>
                  <td style={td}>{s.reason || '-'}</td>
                  <td style={td}>{eng} 引擎 / {strat} 策略</td>
                  <td style={td}>
                    <Popconfirm
                      title="确认回滚到该快照？当前渲染配置将被覆盖。"
                      onConfirm={() => restoreSnapshot(s.id, s.created_at)}
                    >
                      <Button size="small" icon={<RollbackOutlined />} loading={restoring === s.id}>回滚</Button>
                    </Popconfirm>
                  </td>
                </tr>
              );
            })}
            {snapshots.length === 0 && !snapLoading && (
              <tr><td colSpan={4} style={{ ...td, textAlign: 'center', color: '#999' }}>暂无快照记录</td></tr>
            )}
          </tbody>
        </table>
        {snapLoading && <div style={{ textAlign: 'center', padding: 12, color: '#999' }}>加载中…</div>}
      </Modal>

      {/* ★ 复制引擎 Modal：物理隔离副本，供某菜单路由作为独立渲染实例 */}
      <Modal
        title={`复制引擎：${cloneSrc ? `${cloneSrc.engine_key}@${cloneSrc.version}` : ''}`}
        open={cloneOpen}
        onOk={cloneSubmit}
        onCancel={() => setCloneOpen(false)}
        okText="复制引擎" cancelText="取消"
        confirmLoading={cloning}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          icon={<InfoCircleOutlined />}
          style={{ marginBottom: 16 }}
          message="复制为独立渲染实例"
          description={
            cloneSrc?.viewer_path && !cloneSrc.viewer_path.startsWith('http')
              ? `将把静态目录「${cloneSrc.viewer_path}」物理复制为新目录，作为新引擎的独立 viewer 路径。`
                + ' 之后菜单可绑定新引擎，获得与真身完全隔离的渲染代码实例，真身升级不影响此副本。'
              : '该引擎无本站 viewer 目录（可能为外部或非 iframe 引擎），将仅复制引擎记录（引用同一渲染方式）。'
          }
        />
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <div>
            <label>新引擎 Key（唯一标识，小写字母/数字/连字符）</label>
            <Input
              value={cloneForm.engine_key}
              onChange={(e) => setCloneForm({ ...cloneForm, engine_key: e.target.value.replace(/[^a-zA-Z0-9-]/g, '').toLowerCase() })}
              placeholder={`如 ${cloneSrc?.engine_key}-copy`}
            />
            <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>
              仅允许小写字母/数字/连字符，以字母或数字开头；重复时会自动追加 -1/-2 去重。
            </div>
          </div>
          <div>
            <label>可读名称（后台/菜单下拉展示）</label>
            <Input value={cloneForm.display_name} onChange={(e) => setCloneForm({ ...cloneForm, display_name: e.target.value })} placeholder="如 官网稳定版副本" />
          </div>
          <div>
            <label>别名（用途标注：渲染/编辑/标注/转换引擎）</label>
            <Input value={cloneForm.alias} onChange={(e) => setCloneForm({ ...cloneForm, alias: e.target.value })} placeholder="如 渲染引擎" />
          </div>
          <div>
            <label>新版本号（可选，默认沿用源版本）</label>
            <Input value={cloneForm.version} onChange={(e) => setCloneForm({ ...cloneForm, version: e.target.value })} placeholder="如 1.0.0" />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label style={{ margin: 0 }}>复制到 static 根目录（独立顶层 viewer）</label>
            <Switch
              checked={cloneForm.direct_root}
              onChange={(checked) => setCloneForm({ ...cloneForm, direct_root: checked })}
              checkedChildren="/app/{key}"
              unCheckedChildren="/app/_clones/{key}"
            />
          </div>
          <div style={{ fontSize: 12, color: '#888' }}>
            复制后的引擎默认 status=stable、priority 设为最低（1），<strong>不抢占全局 stable 策略</strong>，
            需在「菜单 → 渲染引擎」中显式绑定到具体菜单才会被该菜单使用。
          </div>
        </Space>
      </Modal>
    </div>
  );
}

