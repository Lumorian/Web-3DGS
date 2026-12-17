/**
 * OfficialReposManagement - PlayCanvas 官方开源套件同步清单（备份说明）
 *
 * 引擎中心「官方套件」页签：记录每个官方仓库的本地路径 / 实际版本 / commit / 同步日期 / 状态。
 * 数据源：GET/POST/PUT/DELETE /api/v1/official-repos（保持 snake_case，与 rendered 海报页一致）。
 *
 * 用于实验界面后续选用官方最新版时参考。
 */
import { useState, useEffect, useCallback } from 'react';
import { Button, Input, Select, Modal, Alert, Popconfirm, Space, Tag } from 'antd';
import { message } from '@/shared/message';
import { ReloadOutlined, PlusOutlined } from '@ant-design/icons';
import UnifiedTable from '@/admin/components/UnifiedTable';

// 与 EngineVersionManagement.tsx 同源的 apiFetch（原生 fetch 保持 snake_case）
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

const REPO_STATUS_COLOR: Record<string, string> = {
  synced: 'green',
  outdated: 'orange',
  untracked: 'default',
};

interface OfficialRepo {
  id: string;
  repo_key: string;
  display_name: string;
  upstream?: string;
  repo_type?: string;
  local_path?: string;
  version?: string;
  commit?: string;
  branch?: string;
  synced_at?: string;
  status?: string;
  note?: string;
  created_at?: string;
}

export default function OfficialReposManagement() {
  const [repos, setRepos] = useState<OfficialRepo[]>([]);
  const [loading, setLoading] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editing, setEditing] = useState<OfficialRepo | null>(null);
  const [form, setForm] = useState<Record<string, any>>({});

  const loadRepos = useCallback(async () => {
    setLoading(true);
    try {
      const json = await apiFetch('/official-repos');
      setRepos((json.data as OfficialRepo[]) || []);
    } catch (e: any) {
      message.error(`加载官方套件失败: ${e.message || e}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadRepos(); }, [loadRepos]);

  const setField = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));

  const openCreate = () => {
    setEditing(null);
    setForm({
      repo_key: '', display_name: '', upstream: '', repo_type: 'toolkit', local_path: '',
      version: '', commit: '', status: 'synced', note: '',
    });
    setEditOpen(true);
  };
  const openEdit = (r: OfficialRepo) => {
    setEditing(r);
    setForm({ ...r });
    setEditOpen(true);
  };
  const submit = async () => {
    if (!form.repo_key || !form.display_name) {
      message.warning('repo_key 和 display_name 必填');
      return;
    }
    try {
      if (editing) {
        await apiFetch(`/official-repos/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
        message.success('已更新');
      } else {
        await apiFetch('/official-repos', { method: 'POST', body: JSON.stringify(form) });
        message.success('已新增');
      }
      setEditOpen(false);
      loadRepos();
    } catch (e: any) {
      message.error(`保存失败: ${e.message || e}`);
    }
  };
  const removeRepo = async (r: OfficialRepo) => {
    try {
      await apiFetch(`/official-repos/${r.id}`, { method: 'DELETE' });
      message.success('已删除');
      loadRepos();
    } catch (e: any) {
      message.error(`删除失败: ${e.message || e}`);
    }
  };

  const columns = [
    {
      key: 'display_name',
      title: '套件',
      render: (_: unknown, r: OfficialRepo) => (
        <div>
          <div style={{ fontWeight: 600 }}>{r.display_name}</div>
          {r.created_at && <div style={{ fontSize: 11, color: '#999' }}>创建: {r.created_at}</div>}
        </div>
      ),
    },
    { key: 'repo_key', title: 'repo_key', width: 130, render: (_: unknown, r: OfficialRepo) => <Tag>{r.repo_key}</Tag> },
    { key: 'repo_type', title: '类型', width: 100, render: (_: unknown, r: OfficialRepo) => <Tag color="blue">{r.repo_type || '-'}</Tag> },
    { key: 'local_path', title: '本地路径', width: 180, render: (_: unknown, r: OfficialRepo) => <code style={{ fontSize: 11 }}>{r.local_path || '-'}</code> },
    { key: 'version', title: '版本', width: 100, render: (_: unknown, r: OfficialRepo) => <b>{r.version || '-'}</b> },
    { key: 'commit', title: 'commit', width: 110, render: (_: unknown, r: OfficialRepo) => <code style={{ fontSize: 11 }}>{r.commit ? r.commit.slice(0, 8) : '-'}</code> },
    { key: 'synced_at', title: '同步日期', width: 120, render: (_: unknown, r: OfficialRepo) => r.synced_at ? r.synced_at.slice(0, 10) : '-' },
    {
      key: 'status',
      title: '状态',
      width: 100,
      render: (_: unknown, r: OfficialRepo) => (
        <Tag color={REPO_STATUS_COLOR[r.status || ''] || 'default'}>{r.status || 'untracked'}</Tag>
      ),
    },
    {
      key: 'note',
      title: '备注',
      width: 220,
      render: (_: unknown, r: OfficialRepo) => (
        <div style={{ fontSize: 12, color: '#666', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.note}>
          {r.note || '-'}
        </div>
      ),
    },
    {
      key: 'actions',
      title: '操作',
      width: 140,
      render: (_: unknown, r: OfficialRepo) => (
        <Space size={4}>
          <Button size="small" onClick={() => openEdit(r)}>编辑</Button>
          <Popconfirm title="确定删除该同步记录？" onConfirm={() => removeRepo(r)}>
            <Button size="small" danger>删除</Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="PlayCanvas 官方开源套件同步清单（备份说明）— 记录本地 vendors/ 与 src/ 中各官方仓库的实际同步版本，供后续实验界面选用官方最新版。"
      />
      <UnifiedTable<OfficialRepo>
        storageKey="admin_official_repos"
        loading={loading}
        rowKey="id"
        dataSource={repos}
        pagination={{ pageSize: 20 }}
        columns={columns}
        toolbar={<div />}
        actions={(
          <Space>
            <Button icon={<ReloadOutlined />} onClick={loadRepos} loading={loading}>刷新</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>新增官方套件</Button>
          </Space>
        )}
        emptyText="暂无官方套件记录"
      />

      <Modal
        title={editing ? `编辑官方套件 ${editing.repo_key}` : '新增官方套件'}
        open={editOpen} onOk={submit} onCancel={() => setEditOpen(false)}
        okText="保存" cancelText="取消" destroyOnHidden width={560}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="small">
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><label>repo_key（唯一）</label><Input value={form.repo_key} disabled={!!editing} onChange={(e) => setField('repo_key', e.target.value)} placeholder="supersplat" /></div>
            <div style={{ flex: 1 }}><label>展示名</label><Input value={form.display_name} onChange={(e) => setField('display_name', e.target.value)} placeholder="SuperSplat 编辑器" /></div>
          </div>
          <div><label>上游仓库</label><Input value={form.upstream} onChange={(e) => setField('upstream', e.target.value)} placeholder="https://github.com/playcanvas/..." /></div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><label>类型</label>
              <Select style={{ width: '100%' }} value={form.repo_type} onChange={(v) => setField('repo_type', v)}
                options={['editor', 'viewer', 'toolkit', 'engine'].map((t) => ({ value: t, label: t }))} />
            </div>
            <div style={{ flex: 1 }}><label>本地路径</label><Input value={form.local_path} onChange={(e) => setField('local_path', e.target.value)} placeholder="vendors/supersplat" /></div>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><label>版本</label><Input value={form.version} onChange={(e) => setField('version', e.target.value)} placeholder="v2.32.3" /></div>
            <div style={{ flex: 1 }}><label>commit</label><Input value={form.commit} onChange={(e) => setField('commit', e.target.value)} placeholder="b9e3cb6" /></div>
            <div style={{ flex: 1 }}><label>同步日期</label><Input value={form.synced_at} onChange={(e) => setField('synced_at', e.target.value)} placeholder="2026-08-05" /></div>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><label>状态</label>
              <Select style={{ width: '100%' }} value={form.status} onChange={(v) => setField('status', v)}
                options={['synced', 'outdated', 'untracked'].map((t) => ({ value: t, label: t }))} />
            </div>
            <div style={{ flex: 2 }}><label>备注</label><Input value={form.note} onChange={(e) => setField('note', e.target.value)} placeholder="备份说明" /></div>
          </div>
        </Space>
      </Modal>
    </div>
  );
}
