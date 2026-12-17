/**
 * SuperSplat 模型抓取 - 管理页面
 *
 * 功能:
 * - 输入模型ID/URL 预览并下载
 * - 下载进度实时显示
 * - 已下载模型列表管理
 * - 一键转换 PLY
 * - 批量下载支持
 * - 健康检查 + 重试机制
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { Card, Input, Button, Space, Tag, Alert, Typography, theme, Progress, Popconfirm, Modal, Descriptions, Tooltip, Empty, Row, Col, Popover,  } from 'antd';
import { message } from '@/shared/message';
import {
  DownloadOutlined,
  DeleteOutlined,
  EyeOutlined,
  ReloadOutlined,
  CloudDownloadOutlined,
  SearchOutlined,
  LinkOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  LoadingOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  RedoOutlined,
  InfoCircleOutlined,
  WarningOutlined,
  EditOutlined,
  QuestionCircleOutlined,
} from '@ant-design/icons';
import { supersplatApi, type SuperSplatTask } from './api';
import { UnifiedSplatPreview } from '@/components/3d/UnifiedSplatPreview';

const { Title, Text } = Typography;

// 状态配置
const statusConfig: Record<string, { color: string; icon: React.ReactNode; label: string }> = {
  pending: { color: 'default', icon: <ClockCircleOutlined />, label: '等待中' },
  downloading: { color: 'processing', icon: <LoadingOutlined />, label: '下载中' },
  downloaded: { color: 'blue', icon: <DownloadOutlined />, label: '已下载' },
  converting: { color: 'processing', icon: <LoadingOutlined />, label: '转换中' },
  completed: { color: 'success', icon: <CheckCircleOutlined />, label: '已完成' },
  partial: { color: 'warning', icon: <WarningOutlined />, label: '部分完成' },
  failed: { color: 'error', icon: <CloseCircleOutlined />, label: '失败' },
};

/** 判断任务是否卡住：active 状态超过 90 秒无变化视为卡住 */
const isTaskStuck = (task: SuperSplatTask): boolean => {
  const stuckStatuses = ['pending', 'downloading', 'converting'];
  if (!stuckStatuses.includes(task.status)) return false;
  if (!task.updated_at) return false;
  const elapsed = Date.now() - new Date(task.updated_at).getTime();
  return elapsed > 90_000; // 90 秒
};

// 从任意 superspl.at URL 提取 model_id
// 当前只支持 SuperSplat (superspl.at) 平台的模型
function parseModelId(input: string): { modelId: string; version: number } {
  const trimmed = input.trim();
  if (!trimmed) return { modelId: '', version: 1 };
  // 纯 ID: 30269d18, 85dd3c91
  if (/^[a-f0-9]{6,32}$/i.test(trimmed)) {
    return { modelId: trimmed, version: 1 };
  }
  // URL 路径: /s/xxx, /scene/xxx, /s?id=xxx, /scene?id=xxx
  const pathMatch = trimmed.match(/\/(?:s|scene)\/([a-f0-9]{6,32})/i);
  if (pathMatch) {
    return { modelId: pathMatch[1], version: 1 };
  }
  // URL 查询参数: ?id=xxx, &id=xxx
  const queryMatch = trimmed.match(/[?&]id=([a-f0-9]{6,32})/i);
  if (queryMatch) {
    return { modelId: queryMatch[1], version: 1 };
  }
  // 无法识别 — 提示当前只支持 superspl.at 域名
  return { modelId: '', version: 1 };
}

const SupersplatDownloadPage: React.FC = () => {
  const [inputValue, setInputValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [tasks, setTasks] = useState<SuperSplatTask[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [preview, setPreview] = useState<any>(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [errorModalOpen, setErrorModalOpen] = useState(false);
  const [errorDetail, setErrorDetail] = useState<{ modelId: string; message: string; detail: string } | null>(null);
  const [batchMode, setBatchMode] = useState(false);
  const [batchIds, setBatchIds] = useState<string[]>([]);
  const [previewModel, setPreviewModel] = useState<SuperSplatTask | null>(null);
  const [preview3DVisible, setPreview3DVisible] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<SuperSplatTask | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editRemark, setEditRemark] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const { token } = theme.useToken();
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  // 加载任务列表
  const fetchTasks = useCallback(async () => {
    try {
      const res = await supersplatApi.getTasks({ page, page_size: pageSize });
      setTasks(res.data.items);
      setTotal(res.data.total);
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '加载任务列表失败');
    }
  }, [page, pageSize]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  // 轮询进行中的任务
  useEffect(() => {
    const hasActive = tasks.some((t) =>
      ['pending', 'downloading', 'converting'].includes(t.status),
    );
    if (hasActive && !pollingRef.current) {
      pollingRef.current = setInterval(fetchTasks, 2000);
    } else if (!hasActive && pollingRef.current) {
      clearInterval(pollingRef.current);
      pollingRef.current = null;
    }
    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    };
  }, [tasks, fetchTasks]);

  // 显示错误详情
  const showErrorDetail = (record: SuperSplatTask) => {
    setErrorDetail({
      modelId: record.model_id,
      message: record.message || '未知错误',
      detail: record.error_detail || record.message || '无详细信息',
    });
    setErrorModalOpen(true);
  };

  // 重试失败任务
  const handleRetry = async (modelId: string) => {
    try {
      const res = await supersplatApi.retryTask(modelId);
      message.success(res.data.message || '重试任务已提交');
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '重试失败');
    }
  };

  // 手动触发 PLY 转换
  const [convertingId, setConvertingId] = useState<string | null>(null);
  const handleConvert = async (taskId: string) => {
    setConvertingId(taskId);
    try {
      const res = await supersplatApi.convertToPly(taskId);
      if (res.data.success) {
        message.success(res.data.message || 'PLY 转换成功');
      } else {
        message.error(res.data.message || 'PLY 转换失败');
      }
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '转换请求失败');
    } finally {
      setConvertingId(null);
    }
  };

  // 导入到模型管理
  const handleImport = async (modelId: string) => {
    try {
      const res = await supersplatApi.importToModelList(modelId);
      if ((res.data as any).already_imported) {
        message.info(res.data.message || '该模型已导入');
      } else {
        message.success(res.data.message || '已导入到模型管理');
      }
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '导入失败');
    }
  };

  // 复制到剪贴板
  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(
      () => message.success(`${label} 已复制`),
      () => message.error('复制失败'),
    );
  };

  // 3D 预览
  const handle3DPreview = (record: SuperSplatTask) => {
    setPreviewModel(record);
    setPreview3DVisible(true);
  };

  // 打开编辑弹窗
  const handleEdit = (record: SuperSplatTask) => {
    setEditingTask(record);
    setEditTitle(record.title || '');
    setEditRemark(record.remark || '');
    setEditModalOpen(true);
  };

  // 保存编辑
  const handleSaveEdit = async () => {
    if (!editingTask) return;
    setEditSaving(true);
    try {
      await supersplatApi.updateTask(editingTask.id, {
        title: editTitle || undefined,
        remark: editRemark || undefined,
      });
      message.success('已更新');
      setEditModalOpen(false);
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '保存失败');
    } finally {
      setEditSaving(false);
    }
  };

  // 解析模型ID（客户端快速匹配 + 后端兜底）
  const resolveModelId = async (): Promise<{ modelId: string; version: number; previewData?: any }> => {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      message.warning('请输入模型ID或链接');
      return { modelId: '', version: 1 };
    }
    // 先客户端快速匹配
    const parsed = parseModelId(trimmed);
    if (parsed.modelId) {
      return parsed;
    }
    // 客户端匹配失败 → 后端抓取解析
    try {
      const res = await supersplatApi.resolveUrl(trimmed);
      return { modelId: res.data.model_id, version: res.data.version || 1, previewData: res.data };
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '无法识别此链接，请检查格式');
      return { modelId: '', version: 1 };
    }
  };

  // 预览模型
  const handlePreview = async () => {
    setPreviewing(true);
    try {
      const { modelId, version, previewData } = await resolveModelId();
      if (!modelId) { setPreviewing(false); return; }

      // 如果 resolve 已经返回了预览数据，直接用
      if (previewData) {
        setPreview(previewData);
        setPreviewModalOpen(true);
        return;
      }

      const res = await supersplatApi.previewModel(modelId, version);
      setPreview(res.data);
      setPreviewModalOpen(true);
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '无法获取模型信息');
    } finally {
      setPreviewing(false);
    }
  };

  // 确认下载（支持批量）
  const handleDownload = async () => {
    // 批量模式
    if (batchMode) {
      // 若尚未解析，先自动解析
      let ids = batchIds;
      if (ids.length === 0 && inputValue.trim()) {
        ids = inputValue
          .split(/[\n,;，；]+/)
          .map((s) => parseModelId(s.trim()).modelId)
          .filter(Boolean);
      }
      if (ids.length === 0) {
        message.warning('请至少输入一个有效的模型ID');
        return;
      }
      setLoading(true);
      let success = 0;
      let fail = 0;
      for (const modelId of ids) {
        try {
          await supersplatApi.startDownload(modelId, 1, modelId);
          success++;
        } catch {
          fail++;
        }
      }
      message.success(`批量下载: ${success} 成功, ${fail} 失败`);
      setLoading(false);
      setBatchIds([]);
      setInputValue('');
      fetchTasks();
      return;
    }

    // 单任务模式
    setLoading(true);
    try {
      const { modelId, version } = await resolveModelId();
      if (!modelId) { setLoading(false); return; }

      const res = await supersplatApi.startDownload(modelId, version);
      message.success(res.data.message);
      setInputValue('');
      setPreviewModalOpen(false);
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '提交下载任务失败');
    } finally {
      setLoading(false);
    }
  };

  // 批量输入解析
  const handleBatchInput = () => {
    const rawIds = inputValue
      .split(/[\n,;，；]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    // 用 parseModelId 提取有效ID，过滤无效输入
    const validIds: string[] = [];
    const invalidInputs: string[] = [];
    for (const item of rawIds) {
      const parsed = parseModelId(item);
      if (parsed.modelId) {
        validIds.push(parsed.modelId);
      } else {
        invalidInputs.push(item.length > 30 ? item.slice(0, 30) + '...' : item);
      }
    }

    setBatchIds(validIds);
    if (validIds.length > 0) {
      message.success(`解析到 ${validIds.length} 个有效模型ID${invalidInputs.length > 0 ? `，${invalidInputs.length} 个无效已忽略` : ''}`);
    } else {
      message.warning('未解析到有效的模型ID，请检查输入格式');
    }
  };

  // 删除模型
  const handleDelete = async (modelId: string) => {
    try {
      await supersplatApi.deleteModel(modelId);
      message.success('已删除');
      fetchTasks();
    } catch (err: any) {
      message.error(err?.response?.data?.detail || '删除失败');
    }
  };

  // 表格列定义 — 列宽经过平衡，避免压缩导致文字换行浪费高度
  const columns = [
    {
      title: '模型',
      dataIndex: 'title',
      key: 'title',
      width: 220,
      ellipsis: true,
      render: (text: string, record: SuperSplatTask) => (
        <Space size={4}>
          <Text strong ellipsis style={{ maxWidth: 160 }}>{text || record.model_id}</Text>
          <Tooltip title="复制模型ID">
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={(e) => { e.stopPropagation(); handleCopy(record.model_id, '模型ID'); }}
              style={{ color: token.colorTextTertiary }}
            />
          </Tooltip>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (status: string, record: SuperSplatTask) => {
        const stuck = isTaskStuck(record);
        const cfg = statusConfig[status] || statusConfig.pending;
        return (
          <Space size={4}>
            <Tag color={stuck ? 'orange' : cfg.color}>{cfg.icon} {stuck ? '卡住' : cfg.label}</Tag>
          </Space>
        );
      },
    },
    {
      title: '进度',
      dataIndex: 'progress',
      key: 'progress',
      width: 220,
      render: (progress: number, record: SuperSplatTask) => (
        <Space direction="vertical" size={0} style={{ width: '100%' }}>
          <Progress
            percent={progress}
            size="small"
            status={record.status === 'failed' ? 'exception' : record.status === 'completed' ? 'success' : isTaskStuck(record) ? 'exception' : 'active'}
          />
          {record.message && (
            <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: record.message }}>
              {record.message}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '信息',
      key: 'info',
      width: 170,
      render: (_: any, record: SuperSplatTask) => (
        <Space direction="vertical" size={0}>
          {record.imported && (
            <Tag color="success" style={{ fontSize: 11, lineHeight: '18px', marginRight: 0 }}>
              <CheckCircleOutlined /> 已导入管理
            </Tag>
          )}
          {record.gaussian_count && (
            <Text style={{ fontSize: 12 }} ellipsis>
              高斯点: {(record.gaussian_count / 10000).toFixed(1)}万
            </Text>
          )}
          {record.compressed_size && (
            <Text style={{ fontSize: 12 }} ellipsis>压缩: {record.compressed_size}MB</Text>
          )}
          {record.ply_size && (
            <Text style={{ fontSize: 12 }} ellipsis>PLY: {record.ply_size}MB</Text>
          )}
          {record.downloaded_files !== undefined && record.downloaded_files !== null && (
            <Text style={{ fontSize: 12 }} type="secondary" ellipsis>
              分片: {record.downloaded_files}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '文件路径',
      key: 'file_path',
      width: 300,
      ellipsis: true,
      render: (_: any, record: SuperSplatTask) => {
        const toRelative = (absPath?: string | null) => {
          if (!absPath) return null;
          const idx = absPath.indexOf('web3D\\');
          return idx >= 0 ? absPath.slice(idx + 6) : absPath;
        };
        const relPly = toRelative(record.ply_path);
        const relDir = toRelative(record.output_dir);

        // 有 PLY 文件路径 → 显示完整路径
        if (relPly) {
          return (
            <Tooltip title={record.ply_path || ''}>
              <Text
                style={{ fontSize: 12, fontFamily: 'Consolas, monospace' }}
                copyable={{ text: record.ply_path! }}
                code
                ellipsis
              >
                {relPly}
              </Text>
            </Tooltip>
          );
        }

        // 已下载但未转换 → 显示目录 + 转换按钮
        if (record.status === 'downloaded' && relDir) {
          return (
            <Space direction="vertical" size={2}>
              <Text style={{ fontSize: 11, fontFamily: 'Consolas, monospace' }} type="secondary" ellipsis>
                {relDir}
              </Text>
              <Button
                type="primary"
                size="small"
                icon={<CheckCircleOutlined />}
                onClick={() => handleConvert(record.id)}
                loading={convertingId === record.id}
                style={{ fontSize: 11, height: 24 }}
              >
                转换 PLY
              </Button>
            </Space>
          );
        }

        // 没有 PLY，但有输出目录
        if (relDir) {
          return (
            <Space direction="vertical" size={0}>
              <Tooltip title={record.output_dir || ''}>
                <Text style={{ fontSize: 11, fontFamily: 'Consolas, monospace' }} ellipsis>
                  {relDir}
                </Text>
              </Tooltip>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {record.status === 'partial' ? '⚠ 转换失败，可重试' : '分片已下载'}
              </Text>
            </Space>
          );
        }

        return <Text type="secondary" style={{ fontSize: 12 }}>-</Text>;
      },
    },
    {
      title: '时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 150,
      render: (t: string) => t ? new Date(t).toLocaleString('zh-CN') : '-',
    },
    {
      title: '操作',
      key: 'actions',
      width: 210,
      fixed: 'right' as const,
      render: (_: any, record: SuperSplatTask) => (
        <Space size="small">
          {record.status === 'completed' && (
            <>
              <Tooltip title={record.imported ? `已导入 (ID: ${record.imported_model_id || ''})` : '导入到模型管理列表（需审核）'}>
                <Button
                  type="link"
                  size="small"
                  icon={<CheckCircleOutlined />}
                  onClick={() => !record.imported && handleImport(record.model_id)}
                  style={{ color: record.imported ? token.colorTextTertiary : token.colorPrimary }}
                />
              </Tooltip>
              <Tooltip title="3D 本地预览">
                <Button
                  type="link"
                  size="small"
                  icon={<EyeOutlined />}
                  onClick={() => handle3DPreview(record)}
                  style={{ color: token.colorSuccess }}
                />
              </Tooltip>
              <Tooltip title="在 SuperSplat 官网查看">
                <Button
                  type="link"
                  size="small"
                  icon={<LinkOutlined />}
                  onClick={() => window.open(`https://superspl.at/s?id=${record.model_id}`, '_blank')}
                />
              </Tooltip>
            </>
          )}
          {record.status === 'failed' && (
            <Tooltip title="查看错误详情">
              <Button
                type="link"
                size="small"
                icon={<InfoCircleOutlined />}
                danger
                onClick={() => showErrorDetail(record)}
              />
            </Tooltip>
          )}
          {(record.status === 'failed' || record.status === 'partial' || record.status === 'downloaded' || isTaskStuck(record)) && (
            <Tooltip title={isTaskStuck(record) ? '任务可能已卡住，点击重试' : '重试下载'}>
              <Button
                type="link"
                size="small"
                icon={<RedoOutlined />}
                onClick={() => handleRetry(record.model_id)}
                style={isTaskStuck(record) ? { color: token.colorWarning } : undefined}
              />
            </Tooltip>
          )}
          <Tooltip title="编辑">
            <Button
              type="link"
              size="small"
              icon={<EditOutlined />}
              onClick={() => handleEdit(record)}
            />
          </Tooltip>
          {/* 所有状态都显示删除按钮 */}
          <Popconfirm
            title="确定删除此模型？删除将移除数据库记录和已下载文件。"
            onConfirm={() => handleDelete(record.model_id)}
            okText="删除"
            cancelText="取消"
          >
            <Button type="link" size="small" icon={<DeleteOutlined />} danger />
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <div style={{ padding: '0 0 24px 0' }}>
      {/* 标题栏 - 精简 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <Space size={8} align="center">
          <Title level={5} style={{ margin: 0 }}>
            <CloudDownloadOutlined /> SuperSplat 模型抓取
          </Title>
          <Popover
            title="处理逻辑说明"
            trigger="click"
            placement="bottomLeft"
            overlayStyle={{ maxWidth: 480 }}
            content={
              <div style={{ fontSize: 13, lineHeight: 1.8 }}>
                <div style={{ marginBottom: 12 }}>
                  <Text strong>🔄 处理流程</Text>
                  <div style={{ paddingLeft: 16, marginTop: 4 }}>
                    <Text>输入模型ID → CDN下载 <Text code>meta.json</Text> + <Text code>.webp</Text> 分片</Text><br />
                    <Text>→ <Text code>splat-transform</Text> 本地解码 → 标准 <Text code>output.ply</Text></Text>
                  </div>
                </div>

                <div style={{ marginBottom: 12 }}>
                  <Text strong>📦 压缩原理（3D高斯泼溅）</Text>
                  <div style={{ paddingLeft: 16, marginTop: 4 }}>
                    <Text>SuperSplat 使用 WebP 码书量化技术存储高斯参数：</Text><br />
                    <Text style={{ color: token.colorSuccess }}>• sh0</Text>：基色（0阶球谐），所有角度一致的底色<br />
                    <Text style={{ color: token.colorWarning }}>• shN</Text>：高阶球谐，视角相关的颜色/光照变化<br />
                    <Text>压缩比约 20 倍（如 132MB → 2.64GB PLY）</Text>
                  </div>
                </div>

                <div style={{ marginBottom: 12 }}>
                  <Text strong style={{ color: token.colorError }}>⚠ 关键文件（部分模型需要）</Text>
                  <div style={{ paddingLeft: 16, marginTop: 4 }}>
                    <Text code style={{ color: token.colorError }}>shN_centroids.webp</Text>
                    <Text style={{ marginLeft: 8 }}>→ 高阶球谐的码书索引</Text><br />
                    <Text code style={{ color: token.colorError }}>shN_labels.webp</Text>
                    <Text style={{ marginLeft: 8 }}>→ 高阶球谐的码书标签</Text><br />
                    <div style={{ marginTop: 4, padding: '4px 8px', background: token.colorErrorBg, borderRadius: 4, border: `1px solid ${token.colorErrorBorder}` }}>
                      <Text style={{ fontSize: 12 }}>
                        meta.json 声明了 shN 字段但 CDN 返回 404 时，<Text code>splat-transform</Text> 读取文件失败 → PLY 转换失败（非代码 Bug，属于上游数据缺失）
                      </Text>
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: 12, padding: '4px 8px', background: token.colorSuccessBg, borderRadius: 4 }}>
                  <Text style={{ fontSize: 12, color: token.colorSuccess }}>
                    💡 提示：无需 shN 的模型 PLY 转换成功率 100%
                  </Text>
                </div>
              </div>
            }
          >
            <Button
              type="text"
              size="small"
              icon={<QuestionCircleOutlined />}
              style={{ color: token.colorPrimary, fontSize: 16 }}
            />
          </Popover>
        </Space>
        <Space size="small">
          <Button size="small" icon={<ReloadOutlined />} onClick={fetchTasks}>
            刷新
          </Button>
        </Space>
      </div>

      {/* 输入区域 */}
      <Card size="small" style={{ marginBottom: 16 }}>
        <Row gutter={[8, 8]} align="middle">
          <Col flex="auto">
            <Space.Compact style={{ width: '100%' }}>
              <Input
                size="large"
                placeholder={batchMode
                  ? "批量模式：每行一个 ID 或 链接，或用逗号/分号分隔"
                  : "输入 superspl.at 模型ID 或链接，如 30269d18 或 https://superspl.at/s?id=30269d18"}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onPressEnter={batchMode ? handleBatchInput : handlePreview}
                prefix={<LinkOutlined />}
                allowClear
                disabled={batchMode && loading}
              />
              {!batchMode && (
                <>
                  <Button
                    size="large"
                    type="primary"
                    icon={<SearchOutlined />}
                    onClick={handlePreview}
                    loading={previewing}
                  >
                    预览
                  </Button>
                  <Button
                    size="large"
                    type="primary"
                    icon={<DownloadOutlined />}
                    onClick={handleDownload}
                    loading={loading}
                    style={{ background: token.colorSuccess, borderColor: token.colorSuccess }}
                  >
                    下载
                  </Button>
                </>
              )}
              {batchMode && (
                <>
                  <Button size="large" icon={<SearchOutlined />} onClick={handleBatchInput}>
                    解析
                  </Button>
                  <Button
                    size="large"
                    type="primary"
                    icon={<DownloadOutlined />}
                    onClick={handleDownload}
                    loading={loading}
                    style={{ background: token.colorSuccess, borderColor: token.colorSuccess }}
                  >
                    批量下载 ({batchIds.length})
                  </Button>
                </>
              )}
            </Space.Compact>
          </Col>
          <Col>
            <Tooltip title={batchMode ? '切换为单任务模式' : '切换为批量下载模式'}>
              <Button
                size="large"
                type={batchMode ? 'primary' : 'default'}
                onClick={() => { setBatchMode(!batchMode); setBatchIds([]); setInputValue(''); }}
              >
                {batchMode ? '批量模式' : '单任务'}
              </Button>
            </Tooltip>
          </Col>
        </Row>
        {batchMode && batchIds.length > 0 && (
          <div style={{ marginTop: 8, padding: '4px 8px', background: '#fafafa', borderRadius: 4, maxHeight: 80, overflow: 'auto' }}>
            <Text type="secondary" style={{ fontSize: 12 }}>{batchIds.length} 个待下载: </Text>
            {batchIds.map((id, i) => (
              <Tag key={i} closable onClose={() => setBatchIds(batchIds.filter((_, j) => j !== i))} style={{ marginBottom: 2 }}>
                {id.length > 20 ? id.slice(0, 20) + '...' : id}
              </Tag>
            ))}
          </div>
        )}
      </Card>

      {/* 域名支持提示 */}
      <Alert
        message="当前仅支持 SuperSplat (superspl.at) 平台的模型抓取与转换。支持纯ID、/s/xxx 短链接、/scene/xxx 详情页、?id=xxx 查询参数等多种输入格式。"
        type="info"
        showIcon
        closable
        style={{ marginBottom: 12, fontSize: 12 }}
      />

      {/* 任务列表 */}
      <UnifiedTable
        storageKey="admin_supersplat_download"
        size="small"
        columns={columns}
        dataSource={tasks}
        rowKey="id"
        scroll={{ x: 1330, y: 'calc(100vh - 420px)' }}
        pagination={{
          current: page,
          total,
          pageSize,
          pageSizeOptions: ['10', '20', '50'],
          showSizeChanger: true,
          onChange: (p, ps) => { setPage(p); setPageSize(ps); },
          showTotal: (t) => `共 ${t} 条`,
        }}
        toolbar={<Space size={8}><span style={{ fontSize: 13 }}>下载任务</span><span style={{ fontSize: 11, color: 'rgba(0,0,0,0.45)' }}>({tasks.length} 条)</span></Space>}
        emptyText={<Empty description="暂无下载记录，输入模型ID开始抓取" />}
      />

      {/* 预览弹窗 */}
      <Modal
        title="模型预览"
        open={previewModalOpen}
        onCancel={() => setPreviewModalOpen(false)}
        onOk={handleDownload}
        okText="确认下载"
        cancelText="取消"
        width={560}
        confirmLoading={loading}
      >
        {preview && (
          <>
            <div style={{ textAlign: 'center', marginBottom: 16 }}>
              {preview.preview_url && (
                <img
                  src={preview.preview_url}
                  alt={preview.model_id}
                  style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 8, objectFit: 'cover' }}
                  onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                />
              )}
            </div>
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="模型ID">
                <Space size={4}>
                  <Text copyable={{ text: preview.model_id }}>{preview.model_id}</Text>
                </Space>
              </Descriptions.Item>
              <Descriptions.Item label="格式版本">
                {preview.version ? `v${preview.version}` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="高斯点数">
                {preview.gaussian_count != null ? `${(preview.gaussian_count / 10000).toFixed(1)}万` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="生成工具">{preview.generator || '-'}</Descriptions.Item>
              {preview.bounds?.min && preview.bounds?.max ? (
                <>
                  <Descriptions.Item label="包围盒 X">
                    [{preview.bounds.min[0].toFixed(2)}, {preview.bounds.max[0].toFixed(2)}]
                  </Descriptions.Item>
                  <Descriptions.Item label="包围盒 Y">
                    [{preview.bounds.min[1].toFixed(2)}, {preview.bounds.max[1].toFixed(2)}]
                  </Descriptions.Item>
                  <Descriptions.Item label="包围盒 Z">
                    [{preview.bounds.min[2].toFixed(2)}, {preview.bounds.max[2].toFixed(2)}]
                  </Descriptions.Item>
                </>
              ) : (
                <Descriptions.Item label="包围盒" span={2}>-</Descriptions.Item>
              )}
              <Descriptions.Item label="预估大小">
                {preview.gaussian_count != null
                  ? `~${Math.max(5, Math.round(preview.gaussian_count / 10000 * 0.15))}MB`
                  : '-'}
              </Descriptions.Item>
            </Descriptions>
          </>
        )}
      </Modal>

      {/* 3D 模型预览弹窗 — 统一渲染组件 */}
      <UnifiedSplatPreview
        visible={preview3DVisible}
        model={previewModel}
        onClose={() => { setPreview3DVisible(false); setPreviewModel(null); }}
        onImport={async (modelId) => {
          await handleImport(modelId);
        }}
      />

      {/* 错误详情弹窗 */}
      <Modal
        title="下载失败详情"
        open={errorModalOpen}
        onCancel={() => setErrorModalOpen(false)}
        footer={[
          <Button key="retry" type="primary" icon={<RedoOutlined />} onClick={() => {
            if (errorDetail) { handleRetry(errorDetail.modelId); setErrorModalOpen(false); }
          }}>
            重试下载
          </Button>,
          <Button key="close" onClick={() => setErrorModalOpen(false)}>关闭</Button>,
        ]}
        width={560}
      >
        {errorDetail && (
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="模型ID">{errorDetail.modelId}</Descriptions.Item>
            <Descriptions.Item label="错误信息">
              <Text type="danger">{errorDetail.message}</Text>
            </Descriptions.Item>
            <Descriptions.Item label="详细日志">
              <pre style={{ fontSize: 12, maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: 0 }}>
                {errorDetail.detail}
              </pre>
            </Descriptions.Item>
          </Descriptions>
        )}
      </Modal>

      {/* 编辑弹窗 */}
      <Modal
        title="编辑模型信息"
        open={editModalOpen}
        onCancel={() => setEditModalOpen(false)}
        onOk={handleSaveEdit}
        confirmLoading={editSaving}
        okText="保存"
        cancelText="取消"
        width={480}
      >
        {editingTask && (
          <Space direction="vertical" style={{ width: '100%' }} size="middle">
            <div>
              <Text type="secondary" style={{ fontSize: 12, marginBottom: 4, display: 'block' }}>模型ID</Text>
              <Text code copyable style={{ fontSize: 13 }}>{editingTask.model_id}</Text>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 12, marginBottom: 4, display: 'block' }}>标题</Text>
              <Input
                placeholder="自定义标题"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                maxLength={256}
              />
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 12, marginBottom: 4, display: 'block' }}>备注</Text>
              <Input.TextArea
                placeholder="添加备注信息..."
                value={editRemark}
                onChange={(e) => setEditRemark(e.target.value)}
                maxLength={512}
                rows={3}
                showCount
              />
            </div>
            <Descriptions column={2} size="small" bordered>
              <Descriptions.Item label="状态">
                <Tag color={statusConfig[editingTask.status]?.color}>
                  {statusConfig[editingTask.status]?.icon} {statusConfig[editingTask.status]?.label}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="高斯点">
                {editingTask.gaussian_count ? `${(editingTask.gaussian_count / 10000).toFixed(1)}万` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="PLY大小">
                {editingTask.ply_size ? `${editingTask.ply_size}MB` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label="分片">
                {editingTask.downloaded_files ?? '-'}
              </Descriptions.Item>
            </Descriptions>
          </Space>
        )}
      </Modal>
    </div>
  );
};

export default SupersplatDownloadPage;
