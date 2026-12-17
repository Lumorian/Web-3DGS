/**
 * OpenSplat 模型列表页签
 * 展示所有已生成的 OpenSplat 高斯模型（扫描 models/opensplat/*.ply）。
 * 每个模型含：预览(PLY)、开始/结束时间、大小、编辑入口。
 *
 * 可靠性设计：
 *   - 自动重试（最多 3 次，指数退避）
 *   - 降级机制：getApiBase() 失败时自动回退到同域代理路径
 *   - 解决 "Failed to fetch" 因 localStorage 存储不可达旧地址导致的问题
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Card, Table, Tag, Button, Space, Typography, Empty, Spin, Alert, Drawer, Tooltip, Switch, Modal, InputNumber, Popconfirm, Divider } from 'antd';
import { message } from '@/shared/message';
import {
  EyeOutlined, DeleteOutlined, ExperimentOutlined, ClockCircleOutlined, ReloadOutlined,
  ThunderboltOutlined, FolderOpenOutlined, CheckCircleOutlined, WarningOutlined,
  ClearOutlined,
} from '@ant-design/icons';
import { buildApiUrl } from '../../../utils/apiConfig';
import { UniversalGaussianCardV3 } from '../../../components/3d';

const { Text } = Typography;

/** 最大重试次数 */
const MAX_RETRIES = 3;
/** 重试延迟基数(ms) */
const RETRY_BASE_DELAY = 800;

export interface OpenSplatModelsProps {
  /** 点击「导入精修」时回调，传入模型行数据 */
  onImportRefine?: (model: any) => void;
}

export const OpenSplatModels: React.FC<OpenSplatModelsProps> = ({ onImportRefine }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [models, setModels] = useState<any[]>([]);
  const [previewModel, setPreviewModel] = useState<any | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const retryCountRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  // ★ 是否显示精修中间检查点（默认关闭，避免列表被大量中间产物污染）
  const [showCheckpoints, setShowCheckpoints] = useState(false);
  // ★ 删除操作状态
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);
  // ★ 清理天数选择（默认1天，用户可调）
  const [cleanupDays, setCleanupDays] = useState<number>(1);
  // ★ v2.28 批量删除
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  // ★ v2.32 续训资源页签：消费 resume-resources 接口，显示阶段保全 + 抢救入口
  const [activeTab, setActiveTab] = useState<'models' | 'resume'>('models');
  const [resumeData, setResumeData] = useState<any[]>([]);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [includeBlocked, setIncludeBlocked] = useState(true); // 默认显示不可续训（含可抢救）
  const [rescuingUid, setRescuingUid] = useState<string | null>(null);

  /** ★ v2.28 批量删除选中模型（含关联资源：work_dir、log、meta） */
  const handleBatchDelete = async () => {
    if (selectedRowKeys.length === 0) { message.warning('请先选择要删除的模型'); return; }
    Modal.confirm({
      title: `批量删除 ${selectedRowKeys.length} 个模型`,
      width: 480,
      content: (
        <div style={{ paddingTop: 8, color: '#4b5563', fontSize: 13 }}>
          <p>将删除以下模型及其<strong>所有关联资源</strong>：</p>
          <ul style={{ paddingLeft: 18, marginBottom: 8 }}>
            <li>.ply 模型文件 + .meta.json</li>
            <li>_work_opensplat_*/ 工作目录（原图、COLMAP 中间产物）</li>
            <li>*.log 训练日志</li>
            <li>_stop_*.flag 早停标志</li>
          </ul>
          <p style={{ color: '#dc2626' }}>此操作<strong>不可撤销</strong>，请确认！</p>
        </div>
      ),
      okText: `确认删除 (${selectedRowKeys.length})`,
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: async () => {
        setBatchDeleting(true);
        try {
          const resp = await fetch(buildApiUrl('/api/v1/experimental/opensplat/models/batch-delete'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ uids: selectedRowKeys.map(String), delete_related: true }),
          });
          const d = await resp.json();
          if (resp.ok && d.success) {
            message.success({
              content: `已删除 ${d.deleted?.length || 0} 个模型，释放 ${d.total_freed_mb || 0} MB`,
              duration: 6,
            });
            setSelectedRowKeys([]);
            fetchModels();
          } else {
            message.error(d.detail || '批量删除失败');
          }
        } catch (e: any) {
          message.error('批量删除失败: ' + (e.message || '网络错误'));
        } finally {
          setBatchDeleting(false);
        }
      },
    });
  };

  /** ★ v2.28 打开目录（使用新 API，支持指定子路径） */
  const openDirectory = async (subPath?: string) => {
    try {
      const resp = await fetch(buildApiUrl('/api/v1/experimental/opensplat/open-dir'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: subPath ? `models/opensplat/${subPath}` : 'models/opensplat' }),
      });
      const d = await resp.json();
      if (d.success) {
        message.success('已打开目录');
      } else {
        message.warning(d.detail || '无法打开目录');
      }
    } catch (e: any) {
      message.error('打开目录失败: ' + (e.message || '网络错误'));
    }
  };

  /** 删除单个模型 */
  const handleDelete = async (model: any) => {
    if (!model?.uid) return;
    setDeletingUid(model.uid);
    try {
      const url = buildApiUrl(`/api/v1/experimental/opensplat/models/${encodeURIComponent(model.uid)}`);
      const resp = await fetch(url, { method: 'DELETE' });
      const d = await resp.json();
      if (resp.ok && d.success) {
        message.success(`已删除: ${model.name} (${d.size_mb || '?'} MB)`);
        setModels(prev => prev.filter(m => m.uid !== model.uid));
      } else {
        message.error(d.detail || d.error || '删除失败');
      }
    } catch (e: any) {
      message.error('删除失败: ' + (e.message || '网络错误'));
    } finally {
      setDeletingUid(null);
    }
  };

  /** ★ 导入到官网展示库（/admin/templates/official） */
  const [importingUid, setImportingUid] = useState<string | null>(null);
  const handleImportToOfficial = async (model: any) => {
    if (!model?.uid || !model?.result_url) {
      message.warning('该模型缺少必要信息，无法导入');
      return;
    }
    setImportingUid(model.uid);
    try {
      // 调用后端 import 接口（已有 POST /opensplat/models/import）
      const importUrl = buildApiUrl('/api/v1/experimental/opensplat/models/import');
      const resp = await fetch(importUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: model.name,
          source_url: model.result_url,
          uid: model.uid,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && (data.ok || data.id)) {
        message.success({
          content: `已导入官网展示库：${model.name}`,
          duration: 5,
        });
        // 可选：跳转到 /admin/templates/official
        Modal.confirm({
          title: '导入成功',
          content: `模型「${model.name}」已加入官网展示库。是否前往「模板管理」页面进行审核和配置？`,
          okText: '前往管理',
          cancelText: '稍后再说',
          onOk: () => { window.location.href = '/admin/templates/official'; },
        });
      } else {
        message.error(data.detail || data.error || '导入失败');
      }
    } catch (e: any) {
      message.error('导入失败: ' + (e.message || '网络错误'));
    } finally {
      setImportingUid(null);
    }
  };

  /** 批量清理旧检查点 */
  const handleCleanupCheckpoints = async () => {
    const days = cleanupDays;
    if (days < 1) { message.warning('天数必须 ≥ 1'); return; }
    setCleaningUp(true);
    try {
      const url = buildApiUrl('/api/v1/experimental/opensplat/models/cleanup-checkpoints');
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
      });
      const d = await resp.json();
      if (resp.ok && d.success) {
        message.success({
          content: `清理完成：删除 ${d.deleted_count} 个旧检查点，释放 ${d.total_freed_mb || 0} MB`,
          duration: 6,
        });
        // 刷新列表
        fetchModels();
      } else {
        message.error(d.detail || '清理失败');
      }
    } catch (e: any) {
      message.error('清理失败: ' + (e.message || '网络错误'));
    } finally {
      setCleaningUp(false);
    }
  };

  /** 带重试+降级的 fetch 封装 */
  const fetchWithFallback = useCallback(async (attempt: number = 0): Promise<any> => {
    // ★ 修复 (2026-08-12)：只在 attempt=0 时取消上一轮重试链，避免递归重试自我 abort 导致永远失败
    if (attempt === 0) {
      if (abortRef.current) abortRef.current.abort();
    }
    const ctrl = new AbortController();
    if (attempt === 0) abortRef.current = ctrl;

    // 全部使用 buildApiUrl 统一相对路径：getApiBase() 为空时走同域代理（Vite proxy / Nginx 反代）
    const qs = showCheckpoints ? '?show_checkpoints=true' : '';
    const url = buildApiUrl(`/api/v1/experimental/opensplat/models${qs}`);

    console.log(`[Models] fetch attempt=${attempt}/${MAX_RETRIES} url=${url}`);

    try {
      const resp = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      console.log('[Models] OK, models=', data?.models?.length);
      return data;
    } catch (e: any) {
      // ★ 修复 (2026-08-12)：主动取消/组件卸载不应触发重试，否则会出现"面板已关闭但请求链还在跑"
      if (e?.name === 'AbortError' || ctrl.signal.aborted) {
        console.log(`[Models] attempt=${attempt} aborted (signal=${ctrl.signal.aborted}), stop retry`);
        throw e;
      }
      console.warn(`[Models] attempt=${attempt} failed:`, e?.message || e);

      // 还有剩余重试次数 → 退避后重试（自动降级到同域）
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BASE_DELAY * Math.pow(2, attempt);
        console.log(`[Models] retry in ${delay}ms (fallback=${attempt > 0})`);
        await new Promise(r => setTimeout(r, delay));
        return fetchWithFallback(attempt + 1);
      }
      throw e;
    }
  }, [showCheckpoints]); // ★ 2026-08-08 修复：必须依赖 showCheckpoints，否则 stale closure 导致切换开关后 URL 参数不更新

  const fetchModels = async () => {
    setLoading(true);
    setError(null);
    retryCountRef.current = 0;
    try {
      const data = await fetchWithFallback(0);
      setModels(data?.models || []);
    } catch (e: any) {
      // ★ 修复 (2026-08-17)：AbortError 是组件卸载 / 切页 / StrictMode 双挂载触发的主动取消，
      //   不是真错误，不应显示到页面（否则误报「加载失败 signal is aborted without reason」）
      if (e?.name === 'AbortError' || e?.message?.includes('aborted')) {
        console.log('[Models] fetch aborted, silent ignore:', e?.message);
        return;
      }
      console.error('[Models] all retries exhausted:', e);
      setError(e?.message || '加载模型列表失败（请检查网络或刷新页面）');
    } finally {
      setLoading(false);
    }
    };

  useEffect(() => {
    fetchModels();
    // ★ 修复 (2026-08-12)：组件卸载/切换时取消未完成的请求和重试链，避免"面板已关还在跑"
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, [showCheckpoints]); // ★ 切换检查点开关时重新加载

  // ★ v2.32：拉取续训资源（含不可续训/可抢救的任务）
  const fetchResumeResources = useCallback(async () => {
    setResumeLoading(true);
    try {
      const qs = includeBlocked ? '?include_blocked=true' : '';
      const resp = await fetch(buildApiUrl(`/api/v1/experimental/opensplat/resume-resources${qs}`));
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const d = await resp.json();
      setResumeData(Array.isArray(d.tasks) ? d.tasks : []);
    } catch (e: any) {
      message.error('续训资源加载失败：' + (e?.message || e));
    } finally {
      setResumeLoading(false);
    }
  }, [includeBlocked]);

  useEffect(() => {
    if (activeTab === 'resume') fetchResumeResources();
  }, [activeTab, fetchResumeResources]);

  // ★ v2.32：仅重跑 mapper 抢救（database.db 有效但 sparse/0 三件套缺失）
  const handleRescueMapper = async (uid: string) => {
    setRescuingUid(uid);
    try {
      const resp = await fetch(buildApiUrl('/api/v1/experimental/opensplat/rescue/mapper-only'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid }),
      });
      const d = await resp.json();
      if (!resp.ok) throw new Error(d.detail || `HTTP ${resp.status}`);
      message.success(`已启动 mapper 抢救任务（${uid}），跑完即可真续训/精修`);
      // 轮询进度，直到完成/失败
      const poll = async () => {
        try {
          const r2 = await fetch(buildApiUrl(`/api/v1/experimental/task/${d.task_id}`));
          const t = await r2.json();
          if (t?.status === 'completed') {
            message.success('mapper 抢救成功，三件套已补齐');
            setRescuingUid(null);
            fetchResumeResources();
          } else if (t?.status === 'failed') {
            message.error('mapper 抢救失败：' + (t.message || ''));
            setRescuingUid(null);
          } else {
            setTimeout(poll, 3000);
          }
        } catch { setTimeout(poll, 3000); }
      };
      setTimeout(poll, 3000);
    } catch (e: any) {
      message.error('抢救启动失败：' + (e?.message || e));
      setRescuingUid(null);
    }
  };

  const openPreview = (m: any) => {
    let url: string = m.result_url || '';
    if (url && url.startsWith('/')) url = buildApiUrl(url);
    setPreviewModel({ ...m, previewUrl: url });
    setPreviewVisible(true);
  };

  const columns: any[] = [
    {
      title: '名称', dataIndex: 'uid', key: 'name', width: 160, ellipsis: true,
      render: (uid: string, r: any) => (
        <Tooltip title={`${r.name || uid}${r.task?.display_name ? ` (${r.task.display_name})` : ''}`}>
          <Text strong style={{ fontFamily: 'monospace', fontSize: 12 }}>
            {r.task?.display_name || (uid ? uid.replace(/^opensplat_/, '') : '—')}
          </Text>
        </Tooltip>
      ),
    },
    {
      title: '大小', dataIndex: 'size_mb', key: 'size_mb', width: 80,
      render: (v: number) => <Tag color="blue" style={{ margin: 0 }}>{v} MB</Tag>,
    },
    {
      title: '类型', key: 'task_type', width: 86,
      render: (_: any, r: any) => {
        // ★ 统一按后端 task_type 区分：train=初训, refine=精修
        // 优先读后端字段，其次按文件名模式推断（双重保险）
        const t = r.task || {};
        let type: string = t.task_type || (t.refine ? 'refine' : 'train');
        if (!t.task_type && !t.refine) {
          // 后端无类型信息时，按文件名推断
          const fn = (r.name || '').toLowerCase();
          if (fn.startsWith('refine') || fn.startsWith('refined')) type = 'refine';
          else if (/_\d+$/.test(fn) && /\d/.test(fn.split('_').pop() || '')) type = 'refine';
        }
        if (type === 'refine') {
          // ★ 区分「精修最终模型」和「精修中间检查点」
          if (r.is_checkpoint) {
            return <Tag color="orange" style={{ margin: 0 }}>📋 检查点</Tag>;
          }
          return <Tag color="purple" style={{ margin: 0 }}>⚡ 精修</Tag>;
        }
        return <Tag color="geekblue" style={{ margin: 0 }}>🎯 初训</Tag>;
      },
    },
    {
      title: '生成时间', key: 'time', width: 165, ellipsis: true,
      render: (_: any, r: any) => {
        const t = r.task || {};
        const start = t.started_at || (r.modified_at ? `完成 ${r.modified_at}` : '—');
        const end = t.finished_at || '';
        const full = end ? `${start} → ${end}` : start;
        return (
          <Tooltip title={full}>
            <Text style={{ fontSize: 12 }}>{full}</Text>
          </Tooltip>
        );
      },
    },
    {
      // ★ 累积训练时间（从 started_at / finished_at 或日志估算）
      title: '训练时长', key: 'duration', width: 90,
      render: (_: any, r: any) => {
        const t = r.task || {};
        const start = t.started_at;
        const end = t.finished_at;
        if (start && end) {
          const s = new Date(start).getTime();
          const e = new Date(end).getTime();
          const diffMs = Math.max(0, e - s);
          const totalMin = Math.floor(diffMs / 60000);
          const h = Math.floor(totalMin / 60);
          const m = totalMin % 60;
          return <Text style={{ fontSize: 12 }}>{h > 0 ? `${h}h${m}m` : `${m}m`}</Text>;
        }
        // 无精确时间：从迭代步数粗估（假设 ~0.5s/步 CPU）
        const iters = t.iters || r.meta?.final_step || r.meta?.train_iters;
        if (iters) {
          const estMin = Math.round(Number(iters) * 0.5 / 60);
          return <Text type="secondary" style={{ fontSize: 12 }}>~{estMin}m</Text>;
        }
        return <Text type="secondary">—</Text>;
      },
    },
    {
      title: '设备', key: 'device', width: 70,
      render: (_: any, r: any) => {
        const dev = r.task?.device;
        return dev ? <Tag style={{ margin: 0 }}>{String(dev).toUpperCase()}</Tag> : <Text type="secondary">—</Text>;
      },
    },
    {
      title: 'AI 智能层', key: 'ai', width: 110,
      render: (_: any, r: any) => {
        const ai = r.task?.ai;
        if (!ai) return <Text type="secondary">—</Text>;
        const tags = [];
        if (ai.actual_steps && ai.actual_steps !== '0') tags.push(<Tag color="green" key="es">早停</Tag>);
        if (ai.filter_rejected && Number(ai.filter_rejected) > 0) tags.push(<Tag color="orange" key="f">筛选</Tag>);
        return tags.length ? <>{tags}</> : <Text type="secondary">—</Text>;
      },
    },
    {
      title: '状态', dataIndex: 'status', key: 'status', width: 80,
      render: (_: any, r: any) => {
        const s = r.task?.status;
        if (!s) return <Text type="secondary">—</Text>;
        const color = s === 'completed' ? 'green' : s === 'failed' ? 'red' : 'blue';
        return <Tag color={color}>{s === 'completed' ? '完成' : s}</Tag>;
      },
    },
    {
      // v1.3：原图/COLMAP 可用性（决定能否精修）
      title: '原图', key: 'refine', width: 90,
      render: (_: any, r: any) => {
        if (r.is_checkpoint) return <Text type="secondary">—</Text>;
        const can = !!r.can_refine;
        const reason = r.refine_reason || (can ? '可精修' : '原图/COLMAP 不可用');
        return can ? (
          <Tooltip title={reason}>
            <Tag color="green" style={{ margin: 0 }}><CheckCircleOutlined /> 可精修</Tag>
          </Tooltip>
        ) : (
          <Tooltip title={reason}>
            <Tag color="default" style={{ margin: 0 }}><WarningOutlined /> 原图丢失</Tag>
          </Tooltip>
        );
      },
    },
    {
      // v1.3：迭代历程（有效总步数 / 初训-精修来源）
      title: '迭代', key: 'step', width: 80,
      render: (_: any, r: any) => {
        const m = r.task?.metrics;
        const eff = m?.EFFECTIVE_N || r.task?.iters || r.meta?.final_step || r.meta?.train_iters;
        if (!eff) return <Text type="secondary">—</Text>;
        // 精修来源提示
        const srcHint = r.meta?.refine_source_ply ? `精修自 ${r.meta.refine_source_ply}` : (r.meta?.train_iters ? `初训 ${r.meta.train_iters} 步` : '');
        return (
          <Tooltip title={`有效总步数 ${eff}${srcHint ? `｜${srcHint}` : ''}`}>
            <Text style={{ fontSize: 12 }}>{Number(eff).toLocaleString()}</Text>
          </Tooltip>
        );
      },
    },
    {
      // v1.3：高斯数（精修 before→after）
      title: '高斯', key: 'gauss', width: 110,
      render: (_: any, r: any) => {
        const m = r.task?.metrics;
        const after = m?.OUTPUT_GAUSS;
        const before = m?.SOURCE_GAUSS;
        if (after) {
          const up = after > before;
          return (
            <Tooltip title={`精修前 ${(before || 0).toLocaleString()} → 精修后 ${after.toLocaleString()}`}>
              <span style={{ fontSize: 12, color: up ? '#16a34a' : undefined }}>
                {before ? `${Number(before).toLocaleString()}→${Number(after).toLocaleString()}` : Number(after).toLocaleString()}
                {up ? ' ▲' : ''}
              </span>
            </Tooltip>
          );
        }
        return <Text type="secondary">—</Text>;
      },
    },
    {
      // v1.3：SSIM 门禁结果（before→after + 是否提升）
      title: 'SSIM', key: 'ssim', width: 110,
      render: (_: any, r: any) => {
        const m = r.task?.metrics;
        if (m?.SSIM_BEFORE != null && m?.SSIM_AFTER != null) {
          const imp = m.IMPROVED;
          return (
            <Tooltip title={`PSNR ${m.PSNR_BEFORE?.toFixed?.(1) ?? '—'}→${m.PSNR_AFTER?.toFixed?.(1) ?? '—'} dB${imp === true ? '（已提升）' : imp === false ? '（未提升）' : ''}`}>
              <span style={{ fontSize: 12, color: imp === true ? '#16a34a' : imp === false ? '#f59e0b' : undefined }}>
                {Number(m.SSIM_BEFORE).toFixed(3)}→{Number(m.SSIM_AFTER).toFixed(3)}
                {imp === true ? ' ▲' : imp === false ? '（未提升）' : ''}
              </span>
            </Tooltip>
          );
        }
        return <Text type="secondary">—</Text>;
      },
    },
    {
      title: '操作', key: 'action', width: 180, fixed: 'right',
      render: (_: any, r: any) => (
        <Space size={4}>
          <Tooltip title="预览模型">
            <Button size="small" icon={<EyeOutlined />} onClick={() => openPreview(r)} />
          </Tooltip>
          {onImportRefine ? (
            <Tooltip title={r.can_refine ? '精修' : `不可精修：${r.refine_reason || '原图/COLMAP 不可用'}`}>
              <Button
                size="small"
                type="primary"
                icon={<ThunderboltOutlined />}
                disabled={!r.can_refine}
                onClick={() => onImportRefine(r)}
              />
            </Tooltip>
          ) : null}
          <Tooltip title="导入模库">
            <Button
              size="small"
              icon={<ExperimentOutlined />}
              loading={importingUid === r.uid}
              onClick={() => handleImportToOfficial(r)}
            />
          </Tooltip>
          <Tooltip title="删除模型">
            <Popconfirm
              title={`确定要删除模型「${r.name}」吗？(${r.size_mb || '?'} MB) 此操作不可撤销。`}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => handleDelete(r)}
            >
              <Button size="small" icon={<DeleteOutlined />} danger loading={deletingUid === r.uid} />
            </Popconfirm>
          </Tooltip>
          <Tooltip title={r.can_refine ? `打开「${r.name || r.uid}」的目录` : '工作目录不存在，无法打开'}>
            <Button size="small" icon={<FolderOpenOutlined />} onClick={() => openDirectory(r.uid)} disabled={!r.can_refine} />
          </Tooltip>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title={<Space><ExperimentOutlined style={{ color: '#764ba2' }} /> 已生成的 OpenSplat 模型</Space>}
      extra={
        <Space>
          {/* ★ v2.28 批量删除选中模型 */}
          <Popconfirm
            title={selectedRowKeys.length > 0 ? `确认批量删除 ${selectedRowKeys.length} 个模型？` : '请先勾选要删除的模型'}
            description="将同时删除关联资源（work_dir、log、meta），不可撤销"
            onConfirm={handleBatchDelete}
            okText="确认删除"
            cancelText="取消"
            okButtonProps={{ danger: true, disabled: selectedRowKeys.length === 0 }}
          >
            <Button
              size="small" danger icon={<ClearOutlined />}
              loading={batchDeleting}
              disabled={selectedRowKeys.length === 0}
            >
              批量删除{selectedRowKeys.length > 0 ? `(${selectedRowKeys.length})` : ''}
            </Button>
          </Popconfirm>
          <Divider type="vertical" style={{ height: 16 }} />
          <Tooltip title="开启后显示精修训练过程中的中间检查点（默认只显示最终模型）">
            <Space size={4}>
              <Switch
                size="small"
                checked={showCheckpoints}
                onChange={(v) => setShowCheckpoints(v)}
              />
              <Text type="secondary" style={{ fontSize: 12 }}>中间检查点</Text>
            </Space>
          </Tooltip>
          <Button size="small" icon={<ReloadOutlined />} onClick={fetchModels}>刷新</Button>
          <Button size="small" icon={<DeleteOutlined />} danger loading={cleaningUp}
            onClick={() => {
              Modal.confirm({
                title: '清理旧检查点',
                width: 420,
                content: (
                  <div style={{ paddingTop: 8 }}>
                    <div style={{ marginBottom: 10, color: '#4b5563', fontSize: 13 }}>
                      删除 <strong style={{ color: '#dc2626' }}>{cleanupDays} 天前</strong> 的精修中间检查点文件（*_NNNN.ply），释放磁盘空间。
                      只删除中间检查点，不影响最终模型。
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: 13, whiteSpace: 'nowrap' }}>保留最近</span>
                      <InputNumber
                        min={1} max={365} value={cleanupDays}
                        onChange={(v) => setCleanupDays(v || 1)}
                        style={{ width: 70 }}
                        suffix="天"
                      />
                      <span style={{ fontSize: 12, color: '#9ca3af' }}>
                        {cleanupDays <= 1 ? '⚠️ 将删除昨天及更早的检查点' :
                         cleanupDays <= 3 ? `删除 ${cleanupDays} 天前的检查点` :
                         `仅保留近 ${cleanupDays} 天的检查点`}
                      </span>
                    </div>
                  </div>
                ),
                okText: '清理',
                cancelText: '取消',
                okButtonProps: { danger: true },
                onOk: handleCleanupCheckpoints,
              });
            }}
          >清理旧检查点</Button>
        </Space>
      }
    >
      {error && <Alert type="error" message="加载失败" description={error} showIcon style={{ marginBottom: 14 }} />}

      {/* ★ v2.32 续训资源 / 模型列表 页签切换 */}
      <div style={{ marginBottom: 14, borderBottom: '1px solid #f0f0f0', display: 'flex', gap: 4 }}>
        <button
          onClick={() => setActiveTab('models')}
          style={tabBtn(activeTab === 'models')}
        >📦 模型列表</button>
        <button
          onClick={() => setActiveTab('resume')}
          style={tabBtn(activeTab === 'resume')}
        >🔄 续训资源</button>
      </div>

      {activeTab === 'models' ? (
      <Spin spinning={loading}>
        <Table
          rowKey="uid"
          rowSelection={{
            selectedRowKeys,
            onChange: (keys) => setSelectedRowKeys(keys),
            getCheckboxProps: () => ({ style: { marginLeft: 0 } }),
          }}
          columns={columns}
          dataSource={models}
          pagination={{ pageSize: 8, showTotal: (t) => `共 ${t} 个模型` }}
          locale={{ emptyText: <Empty description="暂无已生成的模型，去「生成」页签创建" /> }}
          scroll={{ x: 1080 }}
        />
      </Spin>
      ) : (
      <ResumeResourcesPanel
        data={resumeData}
        loading={resumeLoading}
        includeBlocked={includeBlocked}
        onToggleBlocked={(v) => setIncludeBlocked(v)}
        onRefresh={fetchResumeResources}
        onRescue={handleRescueMapper}
        rescuingUid={rescuingUid}
      />
      )}

      {/* 模型预览抽屉 */}
      <Drawer
        title={previewModel?.name || '模型预览'}
        placement="right"
        width={620}
        open={previewVisible}
        onClose={() => setPreviewVisible(false)}
      >
        {previewModel && previewModel.previewUrl ? (
          <>
            <div style={{ marginBottom: 12 }}>
              <Space wrap>
                <Tag color="blue">{previewModel.size_mb} MB</Tag>
                {/* ★ 类型标识：初训 / 精修（双重保险：后端字段 + 文件名推断） */}
                {(previewModel.task?.task_type === 'refine' || previewModel.task?.refine ||
                  (previewModel.name || '').toLowerCase().startsWith('refine') ||
                  /_\d+$/.test(previewModel.name || '')) ? (
                  <Tag color="purple">⚡ 精修模型</Tag>
                ) : (
                  <Tag color="geekblue">🎯 初训模型</Tag>
                )}
                {previewModel.task?.device && <Tag>{String(previewModel.task.device).toUpperCase()}</Tag>}
                {previewModel.task?.finished_at && (
                  <Tag icon={<ClockCircleOutlined />}>{previewModel.task.finished_at}</Tag>
                )}
              </Space>
            </div>

            {/* v1.3：模型历程（让用户知道这个模型的完整来龙去脉） */}
            {(() => {
              const m = previewModel.task?.metrics;
              const meta = previewModel.meta || {};
              const src = meta.refine_source_ply || (meta.source_work_dir ? `原图源 ${meta.source_work_dir}` : '');
              const rows: Array<{ k: string; v: string; color?: string }> = [];
              if (src) rows.push({ k: '来源', v: src });
              if (meta.train_iters) rows.push({ k: '初训步数', v: `${Number(meta.train_iters).toLocaleString()} 步` });
              if (meta.refine_iters) rows.push({ k: '本轮精修步数', v: `${Number(meta.refine_iters).toLocaleString()} 步` });
              const eff = m?.EFFECTIVE_N || meta.final_step;
              if (eff) rows.push({ k: '有效总步数', v: `${Number(eff).toLocaleString()} 步` });
              if (m?.SOURCE_GAUSS && m?.OUTPUT_GAUSS) rows.push({
                k: '高斯', v: `${Number(m.SOURCE_GAUSS).toLocaleString()} → ${Number(m.OUTPUT_GAUSS).toLocaleString()}${m.OUTPUT_GAUSS > m.SOURCE_GAUSS ? ' ▲' : ''}`, color: m.OUTPUT_GAUSS > m.SOURCE_GAUSS ? '#16a34a' : undefined,
              });
              if (m?.SSIM_BEFORE != null && m?.SSIM_AFTER != null) rows.push({
                k: 'SSIM', v: `${Number(m.SSIM_BEFORE).toFixed(3)} → ${Number(m.SSIM_AFTER).toFixed(3)}${m.IMPROVED === true ? ' ▲（已提升）' : m.IMPROVED === false ? '（未提升）' : ''}`,
                color: m.IMPROVED === true ? '#16a34a' : m.IMPROVED === false ? '#f59e0b' : undefined,
              });
              if (m?.PSNR_BEFORE != null && m?.PSNR_AFTER != null) rows.push({ k: 'PSNR', v: `${Number(m.PSNR_BEFORE).toFixed(1)} → ${Number(m.PSNR_AFTER).toFixed(1)} dB` });
              if (rows.length === 0) return null;
              return (
                <div style={{ marginBottom: 12, padding: '10px 12px', background: '#f8fafc', border: '1px solid #eef2f7', borderRadius: 8 }}>
                  <div style={{ fontWeight: 600, marginBottom: 6, fontSize: 12, color: '#334155' }}>📈 模型历程</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 6 }}>
                    {rows.map((r) => (
                      <div key={r.k} style={{ fontSize: 12 }}>
                        <span style={{ color: '#94a3b8', marginRight: 4 }}>{r.k}</span>
                        <span style={{ fontWeight: 600, color: r.color || '#334155' }}>{r.v}</span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            <div style={{ height: 420, borderRadius: 12, overflow: 'hidden', border: '1px solid #e5e7eb' }}>
              <UniversalGaussianCardV3
                modelUrl={previewModel.previewUrl}
                modelFormat="ply"
                autoRotate
                showStats
                backgroundColor="#ffffff"
                title={previewModel.name}
              />
            </div>
          </>
        ) : (
          <Empty description="模型 URL 无效，无法预览" />
        )}
      </Drawer>
    </Card>
  );
};

// ★ v2.32 续训资源页签样式辅助
const tabBtn = (active: boolean): React.CSSProperties => ({
  padding: '8px 16px',
  border: 'none',
  borderBottom: active ? '2px solid #1677ff' : '2px solid transparent',
  background: 'transparent',
  color: active ? '#1677ff' : '#6b7280',
  fontWeight: active ? 600 : 400,
  cursor: 'pointer',
  fontSize: 14,
});

// ★ v2.32 阶段保全徽章：sfm→sparse→ckpt→done 四级
const STAGE_ORDER = ['sfm', 'sparse', 'ckpt', 'done'];
const STAGE_LABEL: Record<string, string> = {
  sfm: 'SfM(db)',
  sparse: '三件套',
  ckpt: '首PLY',
  done: '完成',
};

// ★ v2.32 续训资源面板：显示每个任务的阶段保全 + 4 态标识 + 抢救入口
const ResumeResourcesPanel: React.FC<{
  data: any[];
  loading: boolean;
  includeBlocked: boolean;
  onToggleBlocked: (v: boolean) => void;
  onRefresh: () => void;
  onRescue: (uid: string) => void;
  rescuingUid: string | null;
}> = ({ data, loading, includeBlocked, onToggleBlocked, onRefresh, onRescue, rescuingUid }) => {
  // 状态归类
  const classify = (r: any) => {
    if (r.resumable && r.resume_mode === 'Checkpoint-Resume') return { color: 'green', label: r.resume_mode_label || '真续训(Checkpoint)' };
    if (r.resumable && r.resume_mode === 'COLMAP-Resume') return { color: 'blue', label: r.resume_mode_label || '复用SfM(非续训)' };
    if (r.recoverable) return { color: 'gold', label: '可抢救(mapper失败)' };
    return { color: 'default', label: '素材残缺' };
  };

  const columns = [
    {
      title: '任务 UID', dataIndex: 'task_uid', key: 'task_uid', width: 160,
      render: (v: string, r: any) => (
        <Tooltip title={r.uid}>
          <Text copyable={{ text: r.uid }} style={{ fontSize: 12 }}>{v}</Text>
        </Tooltip>
      ),
    },
    {
      title: '续训状态', key: 'status', width: 170,
      render: (_: any, r: any) => {
        const c = classify(r);
        return <Tag color={c.color}>{c.label}</Tag>;
      },
    },
    {
      title: '已保全阶段', key: 'stages', width: 240,
      render: (_: any, r: any) => {
        const reached: string[] = r.stages_reached || [];
        return (
          <Space size={2} wrap>
            {STAGE_ORDER.map((s) => (
              <Tag key={s} color={reached.includes(s) ? 'success' : 'default'}
                   style={{ margin: 0, opacity: reached.includes(s) ? 1 : 0.4 }}>
                {STAGE_LABEL[s]}
              </Tag>
            ))}
          </Space>
        );
      },
    },
    {
      title: '完成度', dataIndex: 'completion_pct', key: 'pct', width: 90,
      render: (v: number) => `${v ?? 0}%`,
    },
    {
      title: '大小(MB)', dataIndex: 'total_size_mb', key: 'size', width: 90,
      render: (v: number) => v ?? 0,
    },
    {
      title: '操作', key: 'action', width: 220,
      render: (_: any, r: any) => (
        <Space size={4} wrap>
          {r.resumable && (
            <Tooltip title={`从 step ${(r.resume_from_step ?? 0) + 1} 续训（${r.resume_mode_label}）`}>
              <Button size="small" type="primary"
                onClick={() => message.info(`请在「生成」页签选择该任务续训（${r.resume_mode_label}）`)}>
                {r.resume_mode === 'Checkpoint-Resume' ? '真续训' : '复用SfM'}
              </Button>
            </Tooltip>
          )}
          {r.recoverable && (
            <Button size="small" icon={<ThunderboltOutlined />} loading={rescuingUid === r.task_uid}
              onClick={() => onRescue(r.task_uid)}>
              仅重跑 mapper
            </Button>
          )}
          {!r.resumable && !r.recoverable && (
            <Tooltip title={(r.blockers || []).join('；') || '素材残缺，无法续训'}>
              <Tag color="error">不可续训</Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: '阻塞原因', key: 'blockers', width: 280,
      render: (_: any, r: any) => {
        if (r.resumable) return <Text type="secondary" style={{ fontSize: 12 }}>—</Text>;
        const reasons = r.recoverable ? [r.recover_reason] : (r.blockers || []);
        return (
          <Tooltip title={(reasons || []).join('；')}>
            <Text type="secondary" ellipsis style={{ fontSize: 12, maxWidth: 260, display: 'inline-block' }}>
              {(reasons || []).join('；') || '未知'}
            </Text>
          </Tooltip>
        );
      },
    },
  ];

  return (
    <div>
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <Space size={4}>
          <Switch size="small" checked={includeBlocked} onChange={(v) => onToggleBlocked(v)} />
          <Text type="secondary" style={{ fontSize: 12 }}>
            显示不可续训/可抢救任务（{data.filter((d) => !d.resumable).length} 个）
          </Text>
        </Space>
        <Button size="small" icon={<ReloadOutlined />} onClick={onRefresh}>刷新</Button>
      </div>
      <Spin spinning={loading}>
        <Table
          rowKey="task_uid"
          columns={columns}
          dataSource={data}
          pagination={{ pageSize: 8, showTotal: (t) => `共 ${t} 个任务` }}
          locale={{ emptyText: <Empty description="暂无续训资源" /> }}
          scroll={{ x: 1180 }}
        />
      </Spin>
      <Alert
        type="info" showIcon style={{ marginTop: 12 }}
        message="续训状态说明"
        description={
          <div style={{ fontSize: 12, lineHeight: 1.8 }}>
            🟢 <Text strong>真续训(Checkpoint)</Text>：完整 COLMAP 三件套 + 合格 PLY 都在，从 N+1 步接着训（= 精修条件已满足）。<br />
            🔵 <Text strong>复用SfM(非续训)</Text>：仅 COLMAP 三件套，训练从 step=1 重跑（省最耗时两步）。<br />
            🟡 <Text strong>可抢救(mapper失败)</Text>：database.db 已有效但 sparse/0 三件套缺失 → 点「仅重跑 mapper」补齐后即可真续训。<br />
            ⚪ <Text strong>素材残缺</Text>：db 也无效，需从头训练。
          </div>
        }
      />
    </div>
  );
};

export default OpenSplatModels;
