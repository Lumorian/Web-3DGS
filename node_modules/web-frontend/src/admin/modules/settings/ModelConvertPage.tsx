/**
 * 模型格式转换工具 v3.0
 * 聚焦 JSON+WebP 流式格式（SOG 非打包模式），这是所有模型流式加载最可靠的方式
 * 异步后台上传 + 实时进度轮询 + 内联预览 + localStorage 持久化
 *
 * 格式转换核心引擎：@playcanvas/splat-transform@2.4.0
 *   - 开源地址：https://github.com/playcanvas/splat-transform
 *   - 将 GSplat 数据通过 Google libwebp WASM 编码为 WebP 纹理
 *   - libwebp 开源地址：https://github.com/webmproject/libwebp
 *   - 输出格式：SOG 非打包模式 → meta.json + .webp 纹理文件
 *
 * 核心设计理念：
 * - 默认目标格式始终为"自动转流式渲染"（JSON+WebP），全局只有一个核心转换方向
 * - 支持从文件上传、模型库、本地目录三种来源
 * - 界面紧凑无浪费空间
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import UnifiedTable from '@/admin/components/UnifiedTable';
import { Upload, Button, Select, Space, Tag, Progress, Typography, Empty, Tooltip, Modal, List, Alert, Divider, theme } from 'antd';
import { message } from '@/shared/message';
import {
  InboxOutlined, SwapOutlined, DownloadOutlined,
  CheckCircleOutlined, CloseCircleOutlined, LoadingOutlined,
  ClockCircleOutlined, FileTextOutlined, DeleteOutlined, WarningOutlined,
  DatabaseOutlined, EyeOutlined, FolderOpenOutlined, StopOutlined,
  PauseCircleOutlined, PlayCircleOutlined,
} from '@ant-design/icons';
import { axiosInstance } from '@/admin/core/providers';
import { modelApi } from '@/admin/modules/model/api';
import { useResolvedViewerBase } from '@/core/template/useResolvedViewerBase';

const { Text } = Typography;
const { Option } = Select;

/* ========== 仅保留核心目标格式 ========== */
const FORMAT_OPTIONS = [
  { value: 'auto',    label: '🔄 自动转流式', desc: 'GSplat → meta.json + .webp（推荐，全部模型都用这个）', color: '#52c41a' },
  { value: 'sog',     label: 'SOG',            desc: '超压缩打包格式',                                        color: '#eb2f96' },
  { value: 'ply',     label: 'PLY',            desc: '标准点云',                                              color: '#52c41a' },
  { value: 'compressed.ply', label: 'C-PLY',   desc: '压缩点云',                                              color: '#13c2c2' },
  { value: 'spz',     label: 'SPZ',            desc: 'SuperSplat 压缩格式',                                   color: '#2f54eb' },
  { value: 'glb',     label: 'GLB',            desc: 'glTF 二进制',                                           color: '#1677ff' },
  { value: 'html',    label: '独立查看器',      desc: '生成独立 HTML 页面',                                    color: '#1677ff' },
  { value: 'webp',    label: 'WEBP 截图',       desc: 'GPU 离线渲染为图像',                                    color: '#eb2f96' },
  { value: 'sog-lod', label: '🏗️ 建造过程',       desc: '多层级渐进式LOD：轮廓25%→中等60%→完整100%',                 color: '#fa8c16' },
];

/* ========== 支持的 GSplat 源格式 ========== */
const GSPLAT_FORMATS = ['ply', 'spz', 'sog', 'splat', 'compressed.ply', 'ksplat'];

interface OutputFile {
  name: string;
  size: number;
  size_mb: number;
  path: string;
  mtime: string;
}

interface ConvertRecord {
  id: string;
  fileName: string;
  sourceFormat: string;
  targetFormat: string;
  fileSize: string;
  status: 'pending' | 'queued' | 'converting' | 'running' | 'paused' | 'completed' | 'partial' | 'failed' | 'waiting';
  progress: number;
  message: string;
  outputPath?: string;
  outputFiles?: OutputFile[];
  taskDir?: string;
  generatedCount?: number;
  expectedCount?: number;
  taskId?: string;
  createdAt: string;
  elapsed?: string;
}

const ModelConvertPage: React.FC = () => {
  const FORMAT_STORAGE_KEY = 'web3d-model-convert-target-format';
  const [targetFormat, setTargetFormat] = useState(() => {
    try { return localStorage.getItem(FORMAT_STORAGE_KEY) || 'auto'; } catch { return 'auto'; }
  });
  // ★ 格式选择持久化：切换时立即保存
  const handleFormatChange = (val: string) => {
    setTargetFormat(val);
    try { localStorage.setItem(FORMAT_STORAGE_KEY, val); } catch { /* ignore */ }
  };
  const [fileList, setFileList] = useState<any[]>([]);
  const [records, setRecords] = useState<ConvertRecord[]>([]);
  const [libraryModalOpen, setLibraryModalOpen] = useState(false);
  const [libraryModels, setLibraryModels] = useState<any[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [retryLoading, setRetryLoading] = useState<string | null>(null);
  const [selectedLibraryModels, setSelectedLibraryModels] = useState<string[]>([]);
  const [previewRecord, setPreviewRecord] = useState<ConvertRecord | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [localPathModal, setLocalPathModal] = useState(false);
  const [localScanResults, setLocalScanResults] = useState<any[]>([]);
  const [localScanLoading, setLocalScanLoading] = useState(false);
  const [localSelectedFile, setLocalSelectedFile] = useState<string | null>(null);
  const [showAllInLibrary, setShowAllInLibrary] = useState(false);
  // ★ 大文件串行开关（后端默认开启防 OOM；客户可关闭改并行自行权衡风险）
  const [serializeLarge, setSerializeLarge] = useState(true);
  const SERIALIZE_LOCK_KEY = 'web3d-model-convert-serialize-large';

  const pollTimers = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const allModels = useRef<any[]>([]);
  const { token } = theme.useToken();

  // ========== 轮询 ==========
  const startPolling = useCallback((recordId: string, taskId: string) => {
    const old = pollTimers.current.get(recordId);
    if (old) clearInterval(old);

    const startTime = Date.now();
    let currentInterval = 5000;

    const pollOnce = async () => {
      try {
        const res = await axiosInstance.get(`/settings/model-convert/status/${taskId}`, { timeout: 8000 });
        const data = res.data as any;
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        const elapsedStr = elapsed >= 60 ? `${Math.floor(elapsed / 60)}分${elapsed % 60}秒` : `${elapsed}秒`;

        const rec = records.find((x) => x.id === recordId);
        if (data.status === 'completed') {
          clearInterval(timer);
          pollTimers.current.delete(recordId);
          const resolvedTargetFormat = data.format || data.target_format || data.targetFormat || '';
          const resolvedOutputPath = data.outputPath || data.output_path || '';
          setRecords(prev => prev.map(r =>
            r.id === recordId ? {
              ...r, status: 'completed', progress: 100,
              message: data.message || '转换完成',
              outputPath: resolvedOutputPath,
              outputFiles: data.outputFiles || r.outputFiles,
              taskDir: data.taskDir || (resolvedOutputPath ? resolvedOutputPath.replace(/meta\.json$/, '') : r.taskDir),
              targetFormat: resolvedTargetFormat || r.targetFormat,
              elapsed: `耗时 ${elapsedStr}`,
            } : r
          ));
          // ★ 只对"本轮轮询期间从运行中变为完成"的任务弹窗
          //   loadHistory 加载的已完成记录不弹（避免每次刷新都弹）
          const wasRunning = rec?.status === 'converting' || rec?.status === 'running';
          if (wasRunning) {
            message.success({ content: `转换完成: ${data.message || ''}`, key: `convert-ok-${taskId}`, duration: 3 });
          }
          return;
        }
        if (data.status === 'failed') {
          clearInterval(timer);
          pollTimers.current.delete(recordId);
          setRecords(prev => prev.map(r =>
            r.id === recordId ? {
              ...r, status: 'failed', progress: 0,
              message: data.message || '转换失败', elapsed: `耗时 ${elapsedStr}`,
            } : r
          ));
          // ★ 仅对非预期性失败（非 OOM/内存不足）弹出提示；OOM 等资源限制已在表格行内显示详情
          const msg = data.message || '';
          const isOom = /oom|内存不足|0xC0000006/i.test(msg);
          if (!isOom) {
            message.error(`转换失败: ${msg}`);
          } else {
            message.warning(`转换因内存不足终止（${rec?.fileName ?? ''}）`);
          }
          return;
        }
        // ★ 按状态分别处理（queued/paused 保持原状态，不误转为 converting）
        if (data.status === 'queued') {
          setRecords(prev => prev.map(r =>
            r.id === recordId ? {
              ...r, status: 'queued', progress: 0,
              message: data.message || '排队等待中...', elapsed: `已排队 ${elapsedStr}`,
            } : r
          ));
        } else if (data.status === 'paused') {
          setRecords(prev => prev.map(r =>
            r.id === recordId ? {
              ...r, status: 'paused', progress: data.progress || 0,
              message: data.message || '已暂停', elapsed: `已暂停 ${elapsedStr}`,
            } : r
          ));
        } else {
          const pct = data.progress || 0;
          setRecords(prev => prev.map(r =>
            r.id === recordId ? {
              ...r, status: 'converting', progress: pct,
              message: data.message || '转换中...', elapsed: `已运行 ${elapsedStr}`,
              outputFiles: data.output_files || data.outputFiles || r.outputFiles,
              taskDir: data.output_path || data.outputPath || data.taskDir || r.taskDir,
              // ★ 后端用 snake_case（generated_count），兼容两种命名
              generatedCount: data.generated_count ?? data.generatedCount ?? r.generatedCount,
              expectedCount: data.expected_count ?? data.expectedCount ?? r.expectedCount,
            } : r
          ));
        }

        const elapsedMs = Date.now() - startTime;
        if (elapsedMs > 10 * 60 * 1000 && currentInterval !== 30000) {
          currentInterval = 30000;
          clearInterval(timer);
          timer = setInterval(pollOnce, currentInterval);
          // ★ 关键：间隔变化后同步更新 map 中的引用，否则后续取消/停止清不掉真实运行的定时器
          pollTimers.current.set(recordId, timer);
        } else if (elapsedMs > 2 * 60 * 1000 && currentInterval !== 10000) {
          currentInterval = 10000;
          clearInterval(timer);
          timer = setInterval(pollOnce, currentInterval);
          pollTimers.current.set(recordId, timer);
        }
      } catch { /* 轮询失败等下次 */ }
    };

    let timer = setInterval(pollOnce, currentInterval);
    pollTimers.current.set(recordId, timer);
  }, []);

  // ========== 数据持久化 ==========
  const STORAGE_KEY = 'model_convert_records_v3';

  const loadHistory = useCallback(async () => {
    try {
      const res = await axiosInstance.get('/settings/model-convert/history', { timeout: 10000 });
      const dbRecords: ConvertRecord[] = (res.data || []).map((r: any) => ({
        id: r.taskId || r.id || '',
        fileName: r.fileName || r.file_name || '',
        sourceFormat: r.sourceFormat || r.source_format || '',
        targetFormat: r.targetFormat || r.target_format || (r.outputPath?.toLowerCase()?.includes('meta.json') ? 'auto' : ''),
        fileSize: r.fileSize || r.file_size || '',
        // ★ 修复：完整映射所有后端状态，不再把 queued/converting/running/paused 误映射为 completed
        status: (
          r.status === 'completed' ? 'completed' :
          r.status === 'failed' ? 'failed' :
          r.status === 'queued' ? 'queued' :
          r.status === 'paused' ? 'paused' :
          r.status === 'running' || r.status === 'converting' ? 'converting' :
          'pending'
        ) as ConvertRecord['status'],
        progress: r.progress || (r.status === 'completed' ? 100 : 0),
        message: r.message || '',
        outputPath: r.outputPath || r.output_path || '',
        taskId: r.taskId || r.task_id || r.id,
        createdAt: r.createdAt || r.created_at || '',
        generatedCount: r.generated_count ?? r.generatedCount,
        expectedCount: r.expected_count ?? r.expectedCount,
      }));

      const localRecords: ConvertRecord[] = [];
      // ★ 也收集已完成的本地记录（用于覆盖 DB 中过期的 running 状态）
      const localCompletedMap = new Map<string, ConvertRecord>();
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as ConvertRecord[];
          for (const r of parsed) {
            if (r.status === 'converting' || r.status === 'queued' || r.status === 'paused') {
              localRecords.push({ ...r, message: '页面刷新，尝试恢复...' });
            } else if ((r.status === 'completed' || r.status === 'failed') && r.taskId) {
              localCompletedMap.set(r.taskId, r);
            }
          }
        }
      } catch { /* ignore */ }

      // ★ 用 taskId 去重 + 本地已完成记录覆盖 DB 过期状态
      const merged: ConvertRecord[] = [];
      const seenTaskIds = new Set<string>();

      for (const dbR of dbRecords) {
        const tid = dbR.taskId ?? '';
        seenTaskIds.add(tid);
        // 如果本地有同一任务的已完成/失败记录，用本地的（更准确）
        const localDone = localCompletedMap.get(tid);
        if (localDone && (localDone.status === 'completed' || localDone.status === 'failed')) {
          merged.push(localDone);
        } else {
          merged.push(dbR);
        }
      }
      // 补充 DB 中没有的活跃任务
      for (const lr of localRecords) {
        if (lr.taskId && !seenTaskIds.has(lr.taskId)) {
          seenTaskIds.add(lr.taskId);
          merged.push(lr);
        }
      }
      // ★ 排序：运行中/排队/暂停的任务置顶，已完成/失败按时间倒序
      merged.sort((a, b) => {
        const order: Record<string, number> = { converting: 0, queued: 1, paused: 2, pending: 3, failed: 4, completed: 5 };
        const oa = order[a.status] ?? 5;
        const ob = order[b.status] ?? 5;
        if (oa !== ob) return oa - ob;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
      setRecords(merged);

      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(merged)); } catch { /* ignore */ }

      // ★ 修复：给所有活跃状态记录重启轮询（DB 加载的 running/queued/paused + localStorage）
      //   之前只给 localStorage 重启，导致刷新后 DB 中的运行中任务进度永远冻结
      const allActive = [
        ...dbRecords.filter(r => r.status === 'converting' || r.status === 'queued' || r.status === 'paused'),
        ...localRecords,
      ];
      for (const r of allActive) {
        if (r.taskId) startPolling(r.id, r.taskId);
      }
    } catch {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as ConvertRecord[];
          const fixed = parsed.map(r =>
            r.status === 'converting'
              ? { ...r, status: 'failed' as const, progress: 0, message: '后端不可用，任务状态丢失' }
              : r
          );
          setRecords(fixed);
        }
      } catch { /* ignore */ }
    }
  }, [STORAGE_KEY, startPolling]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // 同步后端大文件串行开关状态（刷新页面后保持客户上次选择）
  useEffect(() => {
    const saved = (() => { try { return localStorage.getItem(SERIALIZE_LOCK_KEY); } catch { return null; } })();
    if (saved !== null) setSerializeLarge(saved === '1');
    axiosInstance.get('/settings/model-convert/serialize-large')
      .then((r: any) => {
        const v = !!r?.data?.serialize_large;
        setSerializeLarge(v);
        try { localStorage.setItem(SERIALIZE_LOCK_KEY, v ? '1' : '0'); } catch { /* ignore */ }
      })
      .catch(() => { /* 接口不可用时保留本地值 */ });
  }, []);

  // 切换大文件串行开关 → 同步后端
  const handleToggleSerialize = async (next: boolean) => {
    setSerializeLarge(next);
    try { localStorage.setItem(SERIALIZE_LOCK_KEY, next ? '1' : '0'); } catch { /* ignore */ }
    try {
      await axiosInstance.post('/settings/model-convert/serialize-large', { enabled: next });
    } catch (err: any) {
      message.error(`切换失败: ${err?.response?.data?.detail || err.message}`);
      // 失败回滚
      setSerializeLarge(!next);
    }
  };

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(records)); } catch { /* ignore */ }
  }, [records]);

  useEffect(() => {
    return () => {
      pollTimers.current.forEach(t => clearInterval(t));
      pollTimers.current.clear();
    };
  }, []);

  const fetchLibraryModels = useCallback(async () => {
    setLibraryLoading(true);
    try {
      // ★ 复用 modelApi.getList（与 /admin/models 一致），避免独立 axios 路径差异
      // 注意：IModelListParams 用 camel(pageSize)，modelApi 层负责转 snake 下发后端
      const res = await modelApi.getList({ page: 1, pageSize: 200 });
      const body = res.data as any;
      allModels.current = body.data || [];
      // 显示所有可转换为流式格式的 GSplat 模型（含已转换过的，后者标记"已转"不可选）
      const convertible = allModels.current.filter((m: any) =>
        GSPLAT_FORMATS.includes((m.format || '').toLowerCase())
      );
      setLibraryModels(convertible);
    } catch {
      message.error('加载模型列表失败');
    } finally {
      setLibraryLoading(false);
    }
  }, []);

  // ★ 续传补全：对 partial 状态任务复用原 input 重新转换
  const handleRetry = useCallback(async (taskId: string, fileName?: string) => {
    setRetryLoading(taskId);
    try {
      const res = await axiosInstance.post(`/settings/model-convert/retry/${taskId}`);
      if (res.data?.success) {
        message.success(`已启动续传: ${fileName || taskId}`);
        await loadHistory();
      } else {
        message.error(res.data?.message || '续传启动失败');
      }
    } catch (e: any) {
      message.error(`续传失败: ${e?.response?.data?.detail || e?.message || '未知错误'}`);
    } finally {
      setRetryLoading(null);
    }
  }, []);

  // ★ 打开转换目录（系统文件管理器）
  const handleOpenDir = useCallback(async (taskId: string) => {
    try {
      const res = await axiosInstance.get(`/settings/model-convert/open-dir/${taskId}`);
      if (res.data?.success) {
        message.success('已打开文件夹');
      } else {
        message.error(res.data?.message || '打开文件夹失败');
      }
    } catch (e: any) {
      message.error(`打开失败: ${e?.response?.data?.detail || e?.message}`);
    }
  }, []);

  // 切换显示全部/仅可转换
  const filteredLibraryModels = showAllInLibrary
    ? allModels.current
    : libraryModels;
  const canConvert = (m: any) => {
    const fmt = (m.format || '').toLowerCase();
    if (!GSPLAT_FORMATS.includes(fmt)) return false; // 不可转换的格式
    // 已有 stream_url 或 format 已是 streaming → 已转换
    return !(m.stream_url && m.stream_url.trim()) && fmt !== 'streaming';
  };
  /** 判断模型是否已转换过流式格式 */
  const isAlreadyConverted = (m: any) => {
    return !!(m.stream_url && m.stream_url.trim()) || (m.format || '').toLowerCase() === 'streaming';
  };

  // ========== 提交转换 ==========
  const submitConvert = async (file: File, ext: string) => {
    const recordId = Date.now().toString() + Math.random().toString(36).slice(2);
    const sizeMB = file.size / (1024 * 1024);
    // ★ 大文件预提醒：>50MB 在 CPU 模式下可能 OOM
    if (sizeMB > 50) {
      const confirmed = await new Promise<boolean>((resolve) => {
        Modal.confirm({
          title: '大文件转换提醒',
          content: `文件 "${file.name}" (${sizeMB.toFixed(1)}MB) 超过 50MB，在 CPU 模式下解码可能需要 ${Math.round(sizeMB*4)}-${Math.round(sizeMB*10)}MB 内存。是否继续？`,
          okText: '继续提交',
          cancelText: '取消',
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        });
      });
      if (!confirmed) return;
    }
    const pending: ConvertRecord = {
      id: recordId, fileName: file.name,
      sourceFormat: ext, targetFormat,
      fileSize: (file.size / 1024 / 1024).toFixed(1) + 'MB',
      status: 'converting', progress: 0,
      message: '正在提交任务...',
      createdAt: new Date().toLocaleString('zh-CN'),
      elapsed: '0秒',
    };
    setRecords(prev => [pending, ...prev]);

    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('target_format', targetFormat);
      formData.append('quality', 'standard');
      const res = await axiosInstance.post('/settings/model-convert/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 300000,
      });
      const taskId = res.data.taskId;
      if (!taskId) {
        setRecords(prev => prev.map(r =>
          r.id === recordId ? { ...r, status: 'failed', progress: 0, message: `未获取到 task_id` } : r
        ));
        return;
      }
      setRecords(prev => prev.map(r =>
        r.id === recordId ? { ...r, taskId, message: '任务已提交，等待处理...' } : r
      ));
      startPolling(recordId, taskId);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || '提交失败';
      setRecords(prev => prev.map(r =>
        r.id === recordId ? { ...r, status: 'failed', progress: 0, message: msg } : r
      ));
    }
  };

  const handleConvert = async () => {
    if (fileList.length === 0) { message.warning('请先上传文件'); return; }
    const files = [...fileList];
    for (const file of files) {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      await submitConvert(file, ext);
    }
    setFileList([]);
  };

  const submitLibraryConvert = async (model: any) => {
    const recordId = Date.now().toString() + Math.random().toString(36).slice(2);
    const pending: ConvertRecord = {
      id: recordId, fileName: model.name,
      sourceFormat: model.format, targetFormat,
      fileSize: model.fileSize ? (model.fileSize / 1024 / 1024).toFixed(1) + 'MB' : '-',
      status: 'converting', progress: 0,
      message: '正在提交任务...',
      createdAt: new Date().toLocaleString('zh-CN'), elapsed: '0秒',
    };
    setRecords(prev => [pending, ...prev]);

    try {
      const res = await axiosInstance.post('/settings/model-convert/from-library', {
        model_id: model.id,
        target_format: targetFormat,
        quality: 'standard',
      }, { timeout: 180000 });
      const taskId = res.data.taskId;
      if (!taskId) {
        setRecords(prev => prev.map(r =>
          r.id === recordId ? { ...r, status: 'failed', progress: 0, message: '未获取到 task_id' } : r
        ));
        return;
      }
      setRecords(prev => prev.map(r =>
        r.id === recordId ? { ...r, taskId, message: '任务已提交，等待处理...' } : r
      ));
      startPolling(recordId, taskId);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || '提交失败';
      setRecords(prev => prev.map(r =>
        r.id === recordId ? { ...r, status: 'failed', progress: 0, message: msg } : r
      ));
    }
  };

  const handleLibraryConvert = async () => {
    if (selectedLibraryModels.length === 0) { message.warning('请选择模型'); return; }
    setLibraryModalOpen(false);
    for (const modelId of selectedLibraryModels) {
      const model = libraryModels.find((m: any) => m.id === modelId);
      if (model) await submitLibraryConvert(model);
    }
    setSelectedLibraryModels([]);
  };

  // ========== 下载 ==========
  const handleDownload = (record: ConvertRecord) => {
    const isStreaming = record.targetFormat === 'auto' ||
      record.outputPath?.toLowerCase().endsWith('meta.json');
    const baseName = record.fileName.replace(/\.[^.]+$/, '');
    const downloadName = isStreaming ? `${baseName}-streaming.zip` : `${baseName}.${record.targetFormat}`;

    if (record.taskId) {
      const a = document.createElement('a');
      a.href = `/api/v1/settings/model-convert/download/${record.taskId}`;
      a.download = downloadName;
      a.click();
    } else if (record.outputPath) {
      const match = record.outputPath.match(/models[\\/](.+)$/);
      if (match) {
        const a = document.createElement('a');
        if (isStreaming) {
          a.href = `/api/v1/settings/model-convert/download/${record.id}`;
        } else {
          a.href = `/static-models/${match[1].replace(/\\/g, '/')}`;
        }
        a.download = downloadName;
        a.click();
      } else {
        message.warning('无法确定文件下载地址');
      }
    } else {
      message.warning('文件目录不可用');
    }
  };

  // ========== 导入模型库 ==========
  const handleImportToLibrary = async (record: ConvertRecord) => {
    const filePath = record.outputPath || '';
    if (!filePath) { message.warning('无法获取文件路径'); return; }

    // ★ 检测流式格式: targetFormat 为 "auto" 或路径指向 meta.json / converted 目录
    const isStreaming = record.targetFormat === 'auto' ||
      filePath.toLowerCase().endsWith('meta.json') ||
      filePath.toLowerCase().includes('converted');

    try {
      const payload: any = {
        name: record.fileName.replace(/\.[^.]+$/, ''),  // 入库名去掉扩展名，便于匹配原型记录
        format: isStreaming ? 'streaming' : (record.targetFormat === 'auto' ? 'ply' : record.targetFormat),
        file_path: filePath,
        original_name: record.fileName,  // 保留原始文件名，后端据此匹配已有 SOG/SPZ 原型记录
      };

      // 流式格式附带额外数据
      if (isStreaming) {
        payload.metadata_json = {
          streaming: true,
          source: 'local_conversion',
          task_id: record.taskId || '',
          original_name: record.fileName,
        };
      }

      const res = await axiosInstance.post('/models/import', payload);
      const data = res.data;

      if (data.is_streaming) {
        message.success(
          data.upserted
            ? `✅ ${data.name || record.fileName} 已更新为流式格式，优先加载 json+webp`
            : `✅ ${data.name || record.fileName} 已作为流式格式导入模型库，自动通过审核`,
          5
        );
      } else {
        message.success(data.message || '已导入模型库');
      }
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      message.error(typeof detail === 'string' ? detail : '导入失败');
      console.error('[ModelConvert] import to library failed', e);
    }
  };

  // ========== 本地目录扫描 ==========
  const loadLocalDirs = useCallback(async () => {
    setLocalScanLoading(true);
    try {
      const res = await axiosInstance.get('/settings/model-convert/scan-local-dirs', { timeout: 10000 });
      setLocalScanResults(res.data || []);
    } catch {
      message.error('扫描本地目录失败');
      setLocalScanResults([]);
    } finally {
      setLocalScanLoading(false);
    }
  }, []);

  const handleRegisterSelected = async () => {
    if (!localSelectedFile) { message.warning('请先选择一个文件'); return; }
    const recordId = Date.now().toString() + Math.random().toString(36).slice(2);
    setRecords(prev => [{
      id: recordId, fileName: localSelectedFile.split(/[\\/]/).pop() || localSelectedFile,
      sourceFormat: localSelectedFile.split('.').pop()?.toLowerCase() || '',
      targetFormat: localSelectedFile.split('.').pop()?.toLowerCase() || '',
      fileSize: '-',
      status: 'converting', progress: 50,
      message: '正在注册本地文件...',
      createdAt: new Date().toLocaleString('zh-CN'), elapsed: '0秒',
    }, ...prev]);

    try {
      const res = await axiosInstance.post('/settings/model-convert/register-local', {
        file_path: localSelectedFile,
        name: localSelectedFile.split(/[\\/]/).pop() || '本地模型',
      }, { timeout: 10000 });
      const data = res.data;
      setRecords(prev => prev.map(r =>
        r.id === recordId ? {
          id: data.taskId || recordId,
          fileName: data.fileName || '',
          sourceFormat: data.format || '',
          targetFormat: data.format || '',
          fileSize: data.fileSize || '',
          status: 'completed' as const, progress: 100,
          message: data.message || '已注册',
          outputPath: data.outputPath || localSelectedFile,
          taskId: data.taskId,
          createdAt: new Date().toLocaleString('zh-CN'),
          elapsed: '即时',
        } : r
      ));
      message.success(data.message || '文件已注册到列表');
      setLocalSelectedFile(null);
      setLocalPathModal(false);
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || '注册失败';
      setRecords(prev => prev.map(r =>
        r.id === recordId ? { ...r, status: 'failed' as const, progress: 0, message: msg } : r
      ));
      message.error(`注册失败: ${msg}`);
    }
  };

  // ★ 动态解析渲染引擎（默认全局 stable 的 iframe 引擎），后台可改/绑定，避免硬编码 viewer26
  const { base: resolvedViewerBase, loading: viewerLoading } = useResolvedViewerBase('iframe');

  // ========== 预览 ==========
  const buildViewerUrl = (record: ConvertRecord): string => {
    if (!record.outputPath) return '';
    const pathMatch = record.outputPath.match(/models[\\/](.+)$/);
    if (!pathMatch) return '';
    const relativeUrl = '/static-models/' + pathMatch[1].replace(/\\/g, '/');
    // ★ 引擎入口与全站一致：动态解析（Hook 已返回含入口的完整路径，解析完成前 base 为空）
    //   不再剥离 /index.html 重拼 —— 对任意引擎入口（index.html / viewer.html / 无尾页）都健壮
    if (!resolvedViewerBase) return '';
    return `${resolvedViewerBase}?content=${encodeURIComponent(relativeUrl)}&ministats=true`;
  };

  const handlePreview = (record: ConvertRecord) => {
    const url = buildViewerUrl(record);
    // ★ 引擎 base 仍在解析中（刚挂载）时，提示稍候而非直接报错打不开
    if (!url) {
      if (viewerLoading) { message.info('渲染引擎解析中，请稍候再试'); }
      else { message.warning('无法解析预览路径'); }
      return;
    }
    setPreviewRecord(record);
    setPreviewVisible(true);
  };


  // ========== 上传配置 ==========
  const uploadProps = {
    name: 'file',
    multiple: true,
    accept: `.${GSPLAT_FORMATS.join(',.')}`,
    fileList,
    beforeUpload: (file: File) => {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (!GSPLAT_FORMATS.includes(ext)) { message.error(`不支持 ${ext} 格式，仅支持 GSplat 格式`); return Upload.LIST_IGNORE; }
      setFileList(prev => [...prev, file as any]);
      return false;
    },
    onRemove: (file: any) => setFileList(prev => prev.filter(f => f.uid !== file.uid)),
  };

  const statusConfig: Record<string, { color: string; icon: React.ReactNode; label: string }> = {
    pending: { color: 'default', icon: <ClockCircleOutlined />, label: '等待中' },
    converting: { color: 'processing', icon: <LoadingOutlined />, label: '转换中' },
    completed: { color: 'success', icon: <CheckCircleOutlined />, label: '已完成' },
    partial: { color: 'warning', icon: <WarningOutlined />, label: '部分完成' },
    failed: { color: 'error', icon: <CloseCircleOutlined />, label: '失败' },
  };

  const columns = [
    {
      title: '文件名', dataIndex: 'fileName', key: 'fileName', width: 170, ellipsis: true,
      render: (text: string) => (
        <Space size={4}><FileTextOutlined /><Text ellipsis style={{ maxWidth: 130 }}>{text}</Text></Space>
      ),
    },
    {
      title: '格式', key: 'format', width: 110,
      render: (_: any, r: ConvertRecord) => (
        <Space size={4}>
          <Tag color="blue">{r.sourceFormat.toUpperCase()}</Tag>
          <SwapOutlined style={{ fontSize: 11, color: token.colorTextTertiary }} />
          <Tag color={r.targetFormat === 'auto' ? 'volcano' : 'green'}>
            {r.targetFormat === 'auto' ? '🎬 流式' : r.targetFormat.toUpperCase()}
          </Tag>
        </Space>
      ),
    },
    { title: '大小', dataIndex: 'fileSize', key: 'fileSize', width: 75 },
    {
      title: '进度/状态', key: 'progressCol', width: 155,
      render: (_: any, r: ConvertRecord) => (
        r.status === 'converting' ? (
          <Space size={6}>
            <Progress type="circle" percent={r.progress} size={24}
              strokeColor={{ '0%': token.colorPrimary, '100%': token.colorSuccess }} />
            <div>
              <Text style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums', display: 'block' }}>{r.progress}%</Text>
              {r.elapsed && <Text type="secondary" style={{ fontSize: 10 }}>{r.elapsed}</Text>}
            </div>
          </Space>
        ) : (
          <Space size={4}>
            {/* ★ 有补全按钮时隐藏原状态标签，避免冗余 */}
            {!(r.status === 'partial' || (['pending','queued','waiting'].includes(r.status) && (r.message||'').includes('webp'))) && (
              <Tag color={statusConfig[r.status]?.color || 'default'}>
                {statusConfig[r.status]?.icon} {statusConfig[r.status]?.label}
              </Tag>
            )}
            {/* ★ 补全转换按钮：partial 或 有残留文件的排队任务 */}
            {(r.status === 'partial' || (['pending','queued','waiting'].includes(r.status) && (r.message||'').includes('webp'))) && (
              <Button
                size="small" type="primary" ghost
                loading={retryLoading === r.taskId}
                onClick={() => handleRetry(r.taskId ?? '', r.fileName)}
              >
                补全转换
              </Button>
            )}
            {r.status === 'completed' && r.targetFormat === 'auto' && (
              <Tag color="volcano" style={{ fontSize: 10, padding: '0 4px' }}>🎬流式</Tag>
            )}
          </Space>
        )
      ),
    },
    {
      title: '路径/消息', key: 'outputPath', width: 220, ellipsis: true,
      render: (_: any, r: ConvertRecord) => {
        // ★ 完成时：可点击路径（点击打开文件夹）
        if (r.outputPath && r.status === 'completed') {
          const pathMatch = r.outputPath.match(/models[\\/](.+)$/);
          const displayPath = pathMatch ? pathMatch[1] : r.outputPath.split(/[\\/]/).pop();
          const fullUrl = pathMatch ? `/static-models/${pathMatch[1].replace(/\\/g, '/')}` : '';
          const isStreamingOutput = r.targetFormat === 'auto' ||
            r.outputPath.toLowerCase().endsWith('meta.json') ||
            r.outputPath.toLowerCase().includes('converted');
          return (
            <Space size={4}>
              {isStreamingOutput && (
                <Tag color="volcano" style={{ fontSize: 10, padding: '0 4px', flexShrink: 0 }}>🎬流式</Tag>
              )}
              <Tooltip title={fullUrl || r.outputPath + '\n(点击打开文件夹)'}>
                <a
                  onClick={() => { const op = r.outputPath; const tidMatch = op ? op.match(/converted[/\\]([a-f0-9-]+)/) : null; handleOpenDir((tidMatch?.[1] || r.taskId) ?? ''); }}
                  style={{ fontSize: 11, color: token.colorPrimary, cursor: 'pointer' }}
                >
                  {displayPath}
                </a>
              </Tooltip>
            </Space>
          );
        }
        // ★ 运行中：显示已生成文件数 N/M + 可点击路径
        if (r.status === 'converting' || r.status === 'running') {
          const gen = r.generatedCount;
          const exp = r.expectedCount;
          const hasFiles = gen != null && exp != null && gen > 0 && exp > 0;
          return (
            <Space size={4}>
              {hasFiles ? (
                <>
                  <Text style={{ fontSize: 12, fontWeight: 600, color: token.colorSuccess }}>
                    📦 {gen}/{exp}
                  </Text>
                  <Progress
                    percent={Math.round(gen / exp * 100)}
                    size="small"
                    strokeColor={token.colorSuccess}
                    showInfo={false}
                    style={{ width: 50 }}
                  />
                </>
              ) : (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  {r.message?.slice(0, 40) || '准备中...'}
                </Text>
              )}
              {/* ★ 有 taskId 就显示可点击路径 */}
              {r.taskId && (
                <a
                  onClick={() => handleOpenDir(r.taskId || '')}
                  style={{ fontSize: 10, color: token.colorTextSecondary, cursor: 'pointer' }}
                >
                  converted/{r.taskId.slice(0, 8)}...
                </a>
              )}
            </Space>
          );
        }
        // ★ 部分完成 / 排队中有残留文件：可点击路径（简洁单行）
        if ((r.status === 'partial' || r.status === 'pending' || r.status === 'queued' || r.status === 'waiting') && r.taskId) {
          const isPartial = r.status === 'partial';
          const hasWebpHint = (r.message || '').includes('webp');
          const convertedPath = `converted/${r.taskId.slice(0, 8)}-...`;
          const fullDirPath = `models/converted/${r.taskId}`;
          return (
            <Space size={4}>
              {isPartial && (
                <Tag color="warning" style={{ fontSize: 10, padding: '0 4px' }}>⚠️部分</Tag>
              )}
              {!isPartial && hasWebpHint && (
                <Tag color="orange" style={{ fontSize: 10, padding: '0 4px' }}>📦有残留</Tag>
              )}
              <Tooltip title={`${fullDirPath}\n${r.message || ''}\n(点击打开文件夹)`}>
                <a
                  onClick={() => handleOpenDir(r.taskId || '')}
                  style={{ fontSize: 11, color: isPartial ? token.colorWarning : token.colorTextSecondary, cursor: 'pointer' }}
                >
                  {convertedPath}
                </a>
              </Tooltip>
            </Space>
          );
        }
        // ★ 排队中/暂停/失败：显示消息
        const msg = r.message?.length > 55 ? r.message.slice(0, 55) + '...' : r.message;
        return <Text type="secondary" style={{ fontSize: 11 }}>{msg || '-'}</Text>;
      },
    },
    { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 140,
      render: (t: string) => {
        if (!t) return <Text type="secondary">-</Text>;
        const d = new Date(t);
        const now = Date.now();
        const diff = now - d.getTime();
        // 相对时间
        let rel = '';
        if (diff < 60000) rel = '刚刚';
        else if (diff < 3600000) rel = `${Math.floor(diff / 60000)}分钟前`;
        else if (diff < 86400000) rel = `${Math.floor(diff / 3600000)}小时前`;
        else if (diff < 2592000000) rel = `${Math.floor(diff / 86400000)}天前`;
        else rel = d.toLocaleDateString('zh-CN');
        // 绝对时间 tooltip
        return (
          <Tooltip title={d.toLocaleString('zh-CN', { hour12: false })}>
            <Text style={{ fontSize: 12 }}>{rel}</Text>
          </Tooltip>
        );
      },
    },
    {
      title: '操作', key: 'actions', width: 150, fixed: 'right' as const,
      render: (_: any, record: ConvertRecord) => (
        <Space size="small" wrap>
          {/* ====== 排队中（等待串行锁）：取消 + 立即启动 ====== */}
          {record.status === 'queued' && record.taskId && (
            <>
              <Tooltip title="立即启动（跳过队列直接开始转换，大文件并发可能 OOM）">
                <Button type="link" size="small" icon={<PlayCircleOutlined />} style={{ color: '#52c41a', fontWeight: 600 }}
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/force-start/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('任务已强制启动');
                        // 状态将由轮询自动更新为 converting
                      }
                    } catch (err: any) { message.error(`启动失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
              <Tooltip title="取消排队（从等待队列移除）">
                <Button type="link" size="small" icon={<CloseCircleOutlined />}
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/cancel/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('已取消排队');
                        const t = pollTimers.current.get(record.id); if (t) { clearInterval(t); pollTimers.current.delete(record.id); }
                        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, status: 'failed' as const, message: '已取消排队' } : r));
                      }
                    } catch (err: any) { message.error(`取消失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
            </>
          )}

          {/* ====== 运行中：暂停 + 停止 ====== */}
          {record.status === 'converting' && record.taskId && (
            <>
              <Tooltip title="暂停转换（进程挂起，保留内存状态，可随时恢复）">
                <Button type="link" size="small" icon={<PauseCircleOutlined />}
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/pause/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('任务已暂停');
                        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, status: 'paused' as const } : r));
                      }
                    } catch (err: any) { message.error(`暂停失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
              <Tooltip title="停止此转换任务（终止进程，不可恢复）">
                <Button type="link" size="small" icon={<StopOutlined />} danger
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/cancel/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('任务已停止');
                        const t = pollTimers.current.get(record.id); if (t) { clearInterval(t); pollTimers.current.delete(record.id); }
                        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, status: 'failed' as const, message: '已由用户手动停止' } : r));
                      }
                    } catch (err: any) { message.error(`停止失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
            </>
          )}

          {/* ====== 已暂停：继续 + 停止 ====== */}
          {record.status === 'paused' && record.taskId && (
            <>
              <Tooltip title="继续运行（恢复挂起的进程）">
                <Button type="link" size="small" icon={<PlayCircleOutlined />} style={{ color: '#52c41a' }}
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/resume/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('任务已恢复运行');
                        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, status: 'converting' as const } : r));
                      }
                    } catch (err: any) { message.error(`恢复失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
              <Tooltip title="停止此转换任务">
                <Button type="link" size="small" icon={<StopOutlined />} danger
                  onClick={async () => {
                    try {
                      const r = await axiosInstance.post(`/settings/model-convert/cancel/${record.taskId}`);
                      if (r.data?.success) {
                        message.success('任务已停止');
                        setRecords(prev => prev.map(r => r.id === record.id ? { ...r, status: 'failed' as const, message: '已由用户手动停止' } : r));
                      }
                    } catch (err: any) { message.error(`停止失败: ${err?.response?.data?.detail || err.message}`); }
                  }}
                />
              </Tooltip>
            </>
          )}

          {/* ====== 已完成：下载/预览/导入 ====== */}
          {record.status === 'completed' && (
            <>
              <Tooltip title="下载"><Button type="link" size="small" icon={<DownloadOutlined />}
                onClick={() => handleDownload(record)} /></Tooltip>
              <Tooltip title="预览"><Button type="link" size="small" icon={<EyeOutlined />}
                onClick={() => handlePreview(record)} /></Tooltip>
              {record.outputPath && (
                <Tooltip title={record.targetFormat === 'auto' ? '导入流式格式到模型库' : '导入模型库'}>
                  <Button type="link" size="small"
                    icon={record.targetFormat === 'auto'
                      ? <span style={{ fontSize: 12 }}>🎬</span>
                      : <DatabaseOutlined />}
                    style={record.targetFormat === 'auto' ? { color: '#fa541c' } : {}}
                    onClick={() => handleImportToLibrary(record)} /></Tooltip>
              )}
            </>
          )}
          <Tooltip title="删除"><Button type="link" size="small" icon={<DeleteOutlined />} danger
            onClick={async () => {
              if (record.taskId) { const t = pollTimers.current.get(record.id); if (t) { clearInterval(t); pollTimers.current.delete(record.id); } }
              setRecords(prev => prev.filter(r => r.id !== record.id));
              // 同步清理本地 localStorage 缓存，避免刷新后幽灵记录重现
              try {
                const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
                localStorage.setItem(STORAGE_KEY, JSON.stringify(saved.filter((r: any) => r.id !== record.id)));
              } catch { /* ignore */ }
              // 调用后端接口真正删除数据库记录 + 清理输出目录
              try {
                await axiosInstance.delete(`/settings/model-convert/history/${record.id}`);
              } catch (err: any) {
                message.error(`删除失败: ${err?.response?.data?.detail || err.message}`);
                // 删除失败时重新拉取列表，恢复真实状态
                loadHistory();
              }
            }} /></Tooltip>
        </Space>
      ),
    },
  ];

  const viewerUrl = previewRecord ? buildViewerUrl(previewRecord) : '';

  return (
    <div style={{ padding: '0 12px 24px 12px' }}>
      {/* ========== 顶部操作条（单行紧凑 + 标题合并） ========== */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        padding: '8px 12px', marginBottom: 10,
        background: '#fff', borderRadius: 8, border: '1px solid #f0f0f0',
      }}>
        {/* 左侧：标题 + 记录数（替代原 UnifiedTable toolbar 行）*/}
        <Space size={6}>
          <SwapOutlined style={{ color: token.colorPrimary }} />
          <Text strong style={{ fontSize: 14 }}>转换记录</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>({records.length} 条)</Text>
        </Space>

        <Divider type="vertical" style={{ margin: '0 4px', height: 18 }} />

        {/* 上传：单按钮 + 文件名 */}
        <Upload {...uploadProps} showUploadList={false}>
          <Button size="small" icon={<InboxOutlined />}>选择文件</Button>
        </Upload>
        {fileList.length > 0 && (
          <Space size={6} wrap>
            {fileList.map((f: any) => (
              <span key={f.uid} style={{
                display: 'inline-flex', alignItems: 'center', gap: 6, height: 26,
                padding: '0 8px 0 10px', borderRadius: 13,
                background: '#e6f4ff', color: '#0958d9', fontSize: 12, maxWidth: 200,
              }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
                <span style={{ cursor: 'pointer', fontWeight: 700, opacity: 0.6 }}
                  onClick={(e) => { e.stopPropagation(); setFileList(prev => prev.filter(x => x.uid !== f.uid)); }}>✕</span>
              </span>
            ))}
          </Space>
        )}

        {/* 格式：默认流式，直接显示当前值 */}
        <Select value={targetFormat} onChange={handleFormatChange}
          size="small" style={{ width: 160 }}
          styles={{ popup: { root: { minWidth: 220 } } }}>
          {FORMAT_OPTIONS.map(f => (
            <Option key={f.value} value={f.value}>
              <Tooltip title={f.desc}>{f.label}</Tooltip>
            </Option>
          ))}
        </Select>

        {/* 转换按钮紧跟格式下拉（操作流：准备→选格式→触发） */}
        <Button type="primary" size="small" icon={<SwapOutlined />}
          onClick={handleConvert} disabled={fileList.length === 0}>
          转换 {fileList.length > 0 ? `(${fileList.length})` : ''}
        </Button>

        <div style={{ flex: 1 }} />

        {/* 右侧次要动作 */}
        <Button size="small" icon={<DatabaseOutlined />}
          onClick={() => { setLibraryModalOpen(true); fetchLibraryModels(); }}>模型库</Button>
        <Button size="small" icon={<FolderOpenOutlined />}
          onClick={() => { setLocalSelectedFile(null); loadLocalDirs(); setLocalPathModal(true); }}>本地模型库</Button>

        <Divider type="vertical" style={{ margin: '0 4px', height: 18 }} />

        {/* 大文件串行开关：默认开启（防 OOM）；客户点开「暂停串行」后改并行，自行权衡内存风险 */}
        <Tooltip title={serializeLarge
          ? '大文件(>50MB)已自动串行，防止内存溢出崩溃。点击可「暂停串行」改为并行'
          : '已暂停串行：大文件将并行转换，速度更快但可能内存溢出。点击恢复串行'}>
          <Button
            size="small"
            type={serializeLarge ? 'default' : 'primary'}
            danger={!serializeLarge}
            icon={<ClockCircleOutlined />}
            onClick={() => handleToggleSerialize(!serializeLarge)}
          >
            {serializeLarge ? '串行防溢出' : '⚡并行模式'}
          </Button>
        </Tooltip>
      </div>

      {/* ========== 模型库选择弹窗 ========== */}
      <Modal title={
        <Space>
          <DatabaseOutlined />从模型库选择
          {!showAllInLibrary && (
            <Tag color="green" style={{ margin: 0, fontSize: 11 }}>
              GSplat {libraryModels.length}/{allModels.current.filter((m: any) => GSPLAT_FORMATS.includes((m.format || '').toLowerCase())).length}
            </Tag>
          )}
        </Space>
      }
        open={libraryModalOpen}
        onCancel={() => { setLibraryModalOpen(false); setSelectedLibraryModels([]); setShowAllInLibrary(false); }}
        onOk={handleLibraryConvert}
        okText={`转换所选 (${selectedLibraryModels.length})`}
        width={920} styles={{ body: { padding: '12px' } }}>
        {/* 过滤开关 */}
        <div style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontSize: 12, color: token.colorTextTertiary }}>
            {showAllInLibrary
              ? `全部 ${allModels.current.length} 个模型（已灰显不可转换格式）`
              : `共 ${libraryModels.length} 个 GSplat 模型（已转换的标记"已转"不可选）`}
          </Text>
          <Button size="small" type={showAllInLibrary ? 'primary' : 'default'}
            onClick={() => setShowAllInLibrary(!showAllInLibrary)}>
            {showAllInLibrary ? '仅看可转换' : `显示全部 (${allModels.current.length})`}
          </Button>
        </div>
        {libraryLoading ? (
          <div style={{ textAlign: 'center', padding: 30 }}><LoadingOutlined style={{ fontSize: 28 }} /></div>
        ) : filteredLibraryModels.length === 0 ? (
          <Empty description={showAllInLibrary ? '模型库暂无数据' : '模型库中没有可转换的 GSplat 格式模型'} />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, maxHeight: 420, overflow: 'auto' }}>
            {filteredLibraryModels.map((item: any) => {
              const isSelected = selectedLibraryModels.includes(item.id);
              const convertible = canConvert(item);
              const converted = isAlreadyConverted(item);
              return (
                <div key={item.id}
                  onClick={() => {
                    if (!convertible && !showAllInLibrary) return;
                    // 已转换的模型也不允许选中（避免重复）
                    if (converted) return;
                    setSelectedLibraryModels(prev =>
                      isSelected ? prev.filter(id => id !== item.id) : [...prev, item.id]
                    );
                  }}
                  style={{
                    background: isSelected ? token.colorPrimaryBg : token.colorBgContainer,
                    border: isSelected ? `1px solid ${token.colorPrimary}`
                      : convertible ? `1px solid ${token.colorBorder}`
                      : `1px solid ${token.colorErrorBorder || token.colorError}`,
                    borderRadius: 6, padding: 6, cursor: convertible ? 'pointer' : 'not-allowed',
                    position: 'relative', opacity: convertible ? 1 : 0.45,
                  }}>
                  {/* ★ 海报区：3/2 宽高比（更紧凑，不再正方形） */}
                  <div style={{
                    width: '100%', aspectRatio: '3/2', borderRadius: 4, overflow: 'hidden',
                    background: token.colorFillSecondary,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20,
                  }}>
                    {item.thumbnailUrl && (
                      <img src={item.thumbnailUrl}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute', inset: 0 }}
                        onError={(e: any) => { e.target.style.display = 'none'; }} alt="" />
                    )}
                    <FileTextOutlined style={{ color: token.colorTextQuaternary }} />
                  </div>
                  {isSelected && (
                    <div style={{
                      position: 'absolute', top: 3, right: 3, width: 20, height: 20,
                      borderRadius: '50%', background: token.colorPrimary, color: '#fff',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: 11, fontWeight: 'bold', zIndex: 2,
                    }}>✓</div>
                  )}
                  {/* 标签：已转换(蓝) > 可转(绿) > 不可转(红) */}
                  {converted ? (
                    <div style={{
                      position: 'absolute', top: 3, left: 3, zIndex: 2,
                      background: token.colorPrimary, color: '#fff',
                      fontSize: 10, padding: '0 5px', borderRadius: 3, lineHeight: '16px',
                    }}>✓已转</div>
                  ) : convertible ? (
                    <div style={{
                      position: 'absolute', top: 3, left: 3, zIndex: 2,
                      background: token.colorSuccess, color: '#fff',
                      fontSize: 10, padding: '0 5px', borderRadius: 3, lineHeight: '16px',
                    }}>✓可转</div>
                  ) : null}
                  <div style={{ fontSize: 11, color: token.colorText, fontWeight: 600, marginTop: 4,
                    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.displayName || item.name}
                  </div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center', marginTop: 2, flexWrap: 'wrap' }}>
                    <Tag style={{ fontSize: 9, lineHeight: '14px', margin: 0 }}
                      color={convertible ? 'green' : 'red'}>
                      {(item.format || '未知').toUpperCase()}
                    </Tag>
                    {converted ? (
                      <Tag style={{ fontSize: 9, lineHeight: '14px', margin: 0, color: '#1890ff' }}>
                        已流式
                      </Tag>
                    ) : convertible ? (
                      <Tag style={{ fontSize: 9, lineHeight: '14px', margin: 0, color: token.colorPrimary }}>
                        →流式
                      </Tag>
                    ) : null}
                    <Text style={{ fontSize: 10, color: token.colorTextTertiary }}>
                      {item.fileSize ? `${(item.fileSize / 1024 / 1024).toFixed(1)}MB` : '-'}
                    </Text>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>

      {/* ========== 本地路径导入弹窗 ========== */}
      <Modal title={<Space><FolderOpenOutlined />从本地目录选择模型</Space>}
        open={localPathModal}
        onCancel={() => { setLocalPathModal(false); setLocalSelectedFile(null); }}
        onOk={handleRegisterSelected}
        okText={localSelectedFile ? `注册 (${localSelectedFile.split(/[\\/]/).pop()})` : '请先选择文件'}
        okButtonProps={{ disabled: !localSelectedFile }}
        width={680}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12, fontSize: 12 }}
          message="本入口仅把已存在的本地文件直接登记到列表（免上传、免转换）。顶部「格式」选择器对此弹窗无效——如需按当前格式转换，请用「选择文件」或「模型库」。"
        />
        {localScanLoading ? (
          <div style={{ textAlign: 'center', padding: '30px 0' }}>
            <LoadingOutlined style={{ fontSize: 28, color: token.colorPrimary }} />
            <div style={{ marginTop: 10, color: token.colorTextTertiary, fontSize: 12 }}>正在扫描模型目录...</div>
          </div>
        ) : localScanResults.length === 0 ? (
          <Empty description="本地未找到模型文件" />
        ) : (
          <div>
            {(() => {
              const groups: Record<string, any[]> = { converted: [], supersplat: [] };
              localScanResults.forEach((r: any) => {
                if (r.dir === 'converted') groups.converted.push(r);
                else groups.supersplat.push(r);
              });
              const renderItem = (item: any) => {
                const isSelected = localSelectedFile === item.path;
                const colorMap: Record<string, string> = { ply: '#52c41a', splat: '#1677ff', sog: '#eb2f96', glb: '#722ed1' };
                return (
                  <List.Item
                    onClick={() => setLocalSelectedFile(isSelected ? null : item.path)}
                    style={{ cursor: 'pointer', background: isSelected ? token.colorPrimaryBg : undefined, borderRadius: 6, padding: '4px 10px' }}
                    extra={
                      <Space size={6}>
                        <Tag color={colorMap[item.format] || 'default'}>{item.format.toUpperCase()}</Tag>
                        <Text style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>{item.size_mb}MB</Text>
                      </Space>
                    }>
                    <List.Item.Meta
                      avatar={<FileTextOutlined style={{ fontSize: 20, color: isSelected ? token.colorPrimary : token.colorTextTertiary }} />}
                      title={
                        <Space size={6}>
                          <Text style={{ fontSize: 12 }}>{item.name}</Text>
                          <Tag style={{ fontSize: 9, lineHeight: '14px' }}>{item.dir}</Tag>
                        </Space>
                      }
                      description={
                        <Text type="secondary" style={{ fontSize: 10, fontFamily: 'Consolas, monospace' }} ellipsis>
                          {item.path}
                        </Text>
                      }
                    />
                  </List.Item>
                );
              };
              return (
                <>
                  <div style={{ fontSize: 12, fontWeight: 600, color: token.colorSuccess, margin: '4px 0 4px' }}>
                    ✅ 已转换的流式资产（直接预览，免转换）
                  </div>
                  {groups.converted.length === 0 ? (
                    <Text type="secondary" style={{ fontSize: 11 }}>（无）</Text>
                  ) : (
                    <List dataSource={groups.converted} rowKey="path" style={{ maxHeight: 200, overflow: 'auto' }} renderItem={renderItem} />
                  )}
                  <div style={{ fontSize: 12, fontWeight: 600, color: token.colorWarning, margin: '12px 0 4px' }}>
                    ⚠️ 源文件（如需转换请用顶部「选择文件」上传）
                  </div>
                  {groups.supersplat.length === 0 ? (
                    <Text type="secondary" style={{ fontSize: 11 }}>（无）</Text>
                  ) : (
                    <List dataSource={groups.supersplat} rowKey="path" style={{ maxHeight: 200, overflow: 'auto' }} renderItem={renderItem} />
                  )}
                </>
              );
            })()}
          </div>
        )}
      </Modal>

      {/* ========== 预览弹窗 ========== */}
      <Modal title={`预览: ${previewRecord?.fileName || ''}`}
        open={previewVisible}
        onCancel={() => { setPreviewVisible(false); setPreviewRecord(null); }}
        footer={null} width={1000}
        styles={{ body: { padding: 0, height: 600, overflow: 'hidden' } }}
        destroyOnHidden>
        {viewerUrl ? (
          <iframe src={viewerUrl}
            style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            allow="xr-spatial-tracking; fullscreen"
            onLoad={() => { message.destroy('preview-loading'); message.success({ content: '预览加载完成', key: 'preview-loaded', duration: 2 }); }}
            onError={() => { message.destroy('preview-loading'); message.error('预览加载失败'); }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: token.colorTextTertiary }}>
            无法加载预览
          </div>
        )}
      </Modal>

      {/* ========== 转换记录 ========== */}
      <UnifiedTable
        storageKey="admin_model_convert"
        size="small"
        rowKey="id"
        columns={columns}
        dataSource={records}
        scroll={{ x: 900 }}
        pagination={{ pageSize: 10, showSizeChanger: true, showQuickJumper: true }}
        emptyText={<Empty description="暂无记录，上传文件开始转换" />}
      />
    </div>
  );
};

export default ModelConvertPage;
