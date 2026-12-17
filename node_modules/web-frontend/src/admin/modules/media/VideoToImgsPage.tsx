/**
 * 视频抽帧页面 - VideoToImages
 *
 * 支持上传视频文件或 URL，自动抽帧为图片序列（JPG/PNG/WebP）。
 * 参考 MP4 转 JPG 在线转换器风格，页签式布局，支持多种格式输出。
 *
 * 功能：
 * - 从设备上传 / 从 URL 导入（两种输入方式）
 * - 抽帧设置：帧率、时间范围、输出格式（JPG/PNG/WebP）
 * - 进度实时显示：Extracting Frames / Analyzing Sharpness
 * - 结果预览和下载
 */
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { message } from '@/shared/message';
import { getApiBase, buildApiUrl } from '../../../utils/apiConfig';
import VideoUploadPanel from './VideoUploadPanel';
import ExtractSettingsPanel from './ExtractSettingsPanel';
import FrameResultGrid from './FrameResultGrid';
import { VIDEO_TO_IMGS_CSS } from './videoToImgs.style';
import { useExtractOrchestration } from './useExtractOrchestration';

/** 视频基本信息类型（阶段 A 拆分后供子组件共享） */
export type VideoInfoType = {
  duration: string;
  durationSec: number;
  resolution: string;
  fps: number;
  size: string;
};

// ====== 页面级样式注入（抽离至 videoToImgs.style.ts） ======
let cssInjected = false;
const injectCSS = () => {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement('style');
  style.id = '__video_to_imgs_page';
  style.textContent = VIDEO_TO_IMGS_CSS;
  document.head.appendChild(style);
};

// ====== 组件 ======
const VideoToImgsPage: React.FC = () => {
  React.useEffect(() => injectCSS(), []);

  // ★ 多视频会话持久化 key（解决刷新后多视频页签丢失的 Bug）
  const SESSIONS_CACHE_KEY = 'vti_video_sessions_list';
  // 保留天数（默认 8 天）
  const SESSION_RETENTION_DAYS = 8;

  /* ════════════════════════════════════════════════════════════════════════
   * 组件内逻辑区块索引（为后续抽离做准备，请勿移动代码，仅作区域划分）
   * ────────────────────────────────────────────────────────────────────────
   * [A] 缓存恢复        → 可抽离为 useExtractCache() hook
   * [B] 抽帧参数状态    → 可抽离为 useExtractParams() hook（含 localStorage 持久化）
   * [C] 多视频会话状态  → 可抽离为 useVideoSessions() hook
   * [D] 缓存持久化      → 并入 [A]/[B]
   * [E] 文件选择与信息  → 已在 VideoUploadPanel 子组件，主文件仅保留 handleFileSelect
   * [F] 帧预览捕获      → 可抽离为 useFramePreview() hook
   * [G] 抽帧编排+轮询   → 可抽离为 useExtractOrchestration() hook
   * [H] 抠图交互        → 已在 MattingPanel 子组件，主文件仅保留 orchestration 桥接
   * [I] 工具函数        → 可抽离为 extractUtils.ts
   * [J] JSX 渲染        → 主文件仅作布局编排，逻辑下沉到子组件
   * ════════════════════════════════════════════════════════════════════════ */

  // 组件挂载时自动恢复所有视频会话（解决刷新后多视频页签丢失的 Bug）
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(SESSIONS_CACHE_KEY);
      if (raw) {
        const sessions: any[] = JSON.parse(raw);
        if (sessions.length > 0) {
          // ★ 过滤过期 session（超过保留天数）+ 移除纯空占位孤儿（既无 frames 又无 task_id 的垃圾）
          const now = Date.now();
          const validSessions = sessions.filter((s: any) =>
            s.createdAt && (now - s.createdAt) < SESSION_RETENTION_DAYS * 86400000
            && !(s.frames && s.frames.length === 0 && !s.meta)  // 移除空占位孤儿页签
          );
          if (validSessions.length > 0) {
            setVideoSessions(validSessions);
            setActiveVideoId(validSessions[validSessions.length - 1].id);
            // ★ 后端兜底恢复：若某 session frames 为空但有 task_id，从磁盘实际图片补全
            // 解决「localStorage 被存成空 frames 导致刷新后页签图消失」的根因
            validSessions.forEach((s: any) => {
              const tid = s.meta?.task_id;
              if ((!s.frames || s.frames.length === 0) && tid) {
                fetch(`${window.location.origin}/api/v1/media/frames/${tid}/list`)
                  .then((r) => (r.ok ? r.json() : null))
                  .then((data: any) => {
                    const fl = data?.frames || [];
                    if (fl.length > 0) {
                      const base = window.location.origin;
                      const newFrames = fl.map((f: any) => {
                        const ru = f.url || '';
                        const isFull = ru.startsWith('/api/') || ru.startsWith('http');
                        const rm = f.matted_url || '';
                        return {
                          name: f.name,
                          url: isFull ? ru : `${base}${ru}`,
                          matted_url: rm ? (rm.startsWith('/api/') || rm.startsWith('http') ? rm : `${base}${rm}`) : undefined,
                          sharpest: !!f.sharpest,
                          dropped: !!f.dropped,
                        };
                      });
                      setVideoSessions((prev) => {
                        const updated = prev.map((x: any) => (x.id === s.id ? { ...x, frames: newFrames } : x));
                        try { localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(updated)); } catch { /* 静默 */ }
                        return updated;
                      });
                      message.success(`已从服务端恢复「${s.videoName || tid}」的 ${newFrames.length} 张图片`);
                    }
                  })
                  .catch(() => { /* 静默：后端未启动时不打扰用户 */ });
              }
            });
            // 恢复最后一个 session 的参数
            const last = validSessions[validSessions.length - 1];
            if (last.extractMode) setExtractMode(last.extractMode);
            if (last.angleStep) setAngleStep(last.angleStep);
            if (last.rotationPeriod) setRotationPeriod(last.rotationPeriod);
            if (last.autoPeriod !== undefined) setAutoPeriod(last.autoPeriod);
            // 恢复缓存时间
            const saved = localStorage.getItem(CACHE_TIME_KEY);
            if (saved) setCacheSavedAt(saved);
            // 清理过期的/空占位的（静默，不通知用户）
            if (validSessions.length !== sessions.length) {
              localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(validSessions));
            }
            return; // ✅ 从多 session 恢复成功，不再走单 CACHE_KEY 逻辑
          }
        }
      }
      // 回退：旧的单一 CACHE_KEY 兼容（只有 1 个视频时的旧缓存格式）
      const legacyRaw = localStorage.getItem(CACHE_KEY);
      if (legacyRaw) {
        const p = JSON.parse(legacyRaw);
        if (p.results && p.results.length > 0) {
          const sid = `cached_${Date.now()}`;
          setVideoSessions([{
            id: sid,
            videoName: p.videoName || '缓存视频',
            meta: p.taskMeta || null,
            frames: p.results,
            zipUrl: p.zipUrl || null,
            zipMattedUrl: p.zipMattedUrl || null,
            createdAt: Date.now(),
          }]);
          setActiveVideoId(sid);
          if (p.extractMode) setExtractMode(p.extractMode);
          if (p.angleStep) setAngleStep(p.angleStep);
          if (p.rotationPeriod) setRotationPeriod(p.rotationPeriod);
          if (p.autoPeriod !== undefined) setAutoPeriod(p.autoPeriod);
          const saved = localStorage.getItem(CACHE_TIME_KEY);
          if (saved) setCacheSavedAt(saved);
        }
      }
    } catch { /* 忽略 */ }
  }, []);

  // 状态管理
  const [sourceType, setSourceType] = useState<'file' | 'url'>('file');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState('');
  // ── 抽帧参数当天持久化工具函数（必须在 useState 之前声明，避免 TDZ） ──
  const PARAMS_CACHE_KEY = 'vti_params_today';
  const getTodayStr = () => new Date().toISOString().slice(0, 10);
  const loadTodayParams = (): Record<string, any> | null => {
    try {
      const raw = localStorage.getItem(PARAMS_CACHE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (data.date !== getTodayStr()) { localStorage.removeItem(PARAMS_CACHE_KEY); return null; }
      return data.params;
    } catch { return null; }
  };
  // 预加载一次，供后续 useState 初始值使用
  const _cachedParams = loadTodayParams();

  /* ── [B] 抽帧参数状态（含视频源/预览/抽帧设置/命名规范/时间范围） ──
   * 抽离方向：useExtractParams() hook —— 聚合上述所有 useState + loadTodayParams +
   *           saveTodayParams + 自动持久化 useEffect，返回 [params, setters] */
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoInfo, setVideoInfo] = useState<{ duration: string; durationSec: number; resolution: string; fps: number; size: string } | null>(null);

  // 抽帧设置（从当天缓存恢复，避免每次重新调整）
  const [outputFormat, setOutputFormat] = useState<'jpg' | 'png' | 'webp'>((_cachedParams?.outputFormat as any) || 'jpg');
  const [frameRate, setFrameRate] = useState<number>(_cachedParams?.frameRate || 5);
  // ── 抽帧模式（time = 按时间 / angle = 按视角角度均匀抽取，必须在 calcEstimatedFrames 之前声明，避免 TDZ）──
  const [extractMode, setExtractMode] = useState<'time' | 'angle'>((_cachedParams?.extractMode as any) || 'time');
  const [angleStep, setAngleStep] = useState<number>(_cachedParams?.angleStep || 15);
  const [rotationPeriod, setRotationPeriod] = useState<number>(_cachedParams?.rotationPeriod || 8);
  const [autoPeriod, setAutoPeriod] = useState<boolean>(!!_cachedParams?.autoPeriod);
  // 命名规范（从缓存恢复）
  const [namePrefix, setNamePrefix] = useState<string>(_cachedParams?.namePrefix || 'img');
  const [nameSuffixMode, setNameSuffixMode] = useState<string>(_cachedParams?.nameSuffixMode || '_00001');
  // ★ 时间范围不持久化：每次用户选择视频后自行设置，避免上次的时间范围影响新视频
  const [timeStart, setTimeStart] = useState<string>('');
  const [timeEnd, setTimeEnd] = useState<string>('');

  // 解析时间字符串为秒（支持 m:ss.ms 格式）— 必须在 calcEstimatedFrames 之前定义
  const parseTimeToSec = (str: string): number => {
    if (!str) return -1;
    const parts = str.trim().split(':');
    if (parts.length === 2) {
      const min = parseFloat(parts[0]) || 0;
      const sec = parseFloat(parts[1]) || 0;
      return min * 60 + sec;
    }
    const parsed = parseFloat(str);
    return isNaN(parsed) ? -1 : parsed;
  };

  /** 预估帧数：根据模式使用不同公式 */
  const calcEstimatedFrames = useCallback((): number => {
    if (extractMode === 'angle') {
      // 角度模式：与后端对齐
      // sample_interval_sec = (angle_step / 360) * rotation_period
      // total = video_duration / sample_interval_sec
      if (!videoInfo) return Math.ceil(360 / angleStep); // 无视频时降级为简单估算
      const startSec = parseTimeToSec(timeStart);
      const endSec = parseTimeToSec(timeEnd || videoInfo.duration);
      const rangeSec = Math.max(0.1, endSec - startSec);
      const intervalSec = (angleStep / 360.0) * rotationPeriod;
      return Math.max(1, Math.floor(rangeSec / Math.max(1e-6, intervalSec)));
    }
    // 时间模式
    if (!videoInfo) return frameRate * 55.98;
    const startSec = parseTimeToSec(timeStart);
    const endSec = parseTimeToSec(timeEnd || videoInfo.duration);
    const rangeSec = Math.max(0.1, endSec - startSec);
    return Math.max(1, Math.floor(frameRate * rangeSec));
  }, [videoInfo, frameRate, timeStart, timeEnd, extractMode, angleStep, rotationPeriod]);

  // maxFrames 动态计算，不再硬编码
  const maxFrames = calcEstimatedFrames();

  // 处理状态
  const [processing, setProcessing] = useState(false);
  const [keepVideoLocal, setKeepVideoLocal] = useState<boolean>(_cachedParams?.keepVideoLocal ?? true); // 是否保存视频文件到本地（从当天缓存恢复）
  const [progressSteps, setProgressSteps] = useState<{ label: string; percent: number; status: 'waiting' | 'active' | 'done'; current?: number; total?: number; left?: string }[]>([
    { label: '提取帧', percent: 0, status: 'waiting', current: 0, total: 0 },
    { label: '分析清晰度', percent: 0, status: 'waiting', current: 0, total: 0 },
  ]);
  // ★ 时间轴：按日期分组显示抽帧结果 + 保留天数设置
  const [frameRetentionDays, setFrameRetentionDays] = useState<number>(() => {
    try { return parseInt(localStorage.getItem('frame_retention_days') || '7', 10); }
    catch { return 7; }
  });
  const [timeRangeModalOpen, setTimeRangeModalOpen] = useState(false);
  // 时间范围选择器内部状态
  const videoDurationSec = videoInfo ? parseTimeToSec(videoInfo.duration) || 55.98 : 55.98;
  const [tempStart, setTempStart] = useState(0);
  const [tempEnd, setTempEnd] = useState(0);
  const [startFramePreview, setStartFramePreview] = useState<string | null>(null);
  const [endFramePreview, setEndFramePreview] = useState<string | null>(null);

  // 视频加载后同步时间范围（修复 parseFloat 不识别冒号格式的问题）
  useEffect(() => {
    if (videoInfo && videoDurationSec > 0) {
      if (tempStart === 0 && tempEnd === 0) {
        setTempStart(0);
        setTempEnd(videoDurationSec);
      }
      if (!timeStart && !timeEnd) {
        setTimeStart('0:00.00');
        setTimeEnd(videoInfo.duration || formatDuration(videoDurationSec));
      }
    }
  }, [videoInfo?.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── 新增：质量过滤（L2）（从缓存恢复） ──
  const [blurThreshold, setBlurThreshold] = useState<number>(_cachedParams?.blurThreshold || 100);
  const [ssimThreshold, setSsimThreshold] = useState<number>(_cachedParams?.ssimThreshold || 0.92);
  const [minFrames, setMinFrames] = useState<number>(_cachedParams?.minFrames || 8);
  const [minOverlap, setMinOverlap] = useState<number>(_cachedParams?.minOverlap || 0);
  // ── 新增：自动抠图（L3）（从缓存恢复） ──
  const [autoMatting, setAutoMatting] = useState<boolean>(!!_cachedParams?.autoMatting);
  const [mattingModel, setMattingModel] = useState<string>(_cachedParams?.mattingModel || 'u2net');
  // ── 抠图相关状态 ──
  const [mattingLoading, setMattingLoading] = useState<number | null>(null); // 正在抠图的图片索引
  const [batchMatting, setBatchMatting] = useState<boolean>(false); // 批量抠图进行中
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null); // 批量进度
  // ── ★ 多边形选择抠图状态（2026-08-08 新增）──
  // 注意：多边形框选统一在「放大预览」Modal 中完成（精准坐标），不再在缩略图上操作
  const [polygonSelectIdx, setPolygonSelectIdx] = useState<number | null>(null); // 当前参考帧索引（用于 Modal 标题/首图提示）
  const [polygonPoints, setPolygonPoints] = useState<{ x: number; y: number }[]>([]); // 当前多边形顶点数组（Canvas 像素坐标）
  const [polygonClosed, setPolygonClosed] = useState<boolean>(false); // 多边形是否已闭合
  const polygonImgRef = useRef<HTMLImageElement | null>(null); // 参考图片引用（坐标转换）
  const polygonCanvasRef = useRef<HTMLCanvasElement | null>(null); // 多边形 Canvas 引用（useEffect 重绘）
  // ★ 放大预览选择器（在 Modal 内做精准框选）
  const [polygonModalOpen, setPolygonModalOpen] = useState(false); // 放大框选 Modal 是否打开
  const [polygonModalImg, setPolygonModalImg] = useState<string | null>(null); // 放大框选的参考大图 URL
  const polygonModalCanvasRef = useRef<HTMLCanvasElement | null>(null); // Modal 内 Canvas ref
  // ── 新增：结果增强 ──
  const [resultTab, setResultTab] = useState<'raw' | 'matted'>('raw');
  const [taskMeta] = useState<Record<string, any> | null>(null);

  /* ── [C] 多视频会话状态（VideoSession[] + activeVideoId + 派生 results/sessionTaskMeta） ──
   * 抽离方向：useVideoSessions() hook —— 聚合 videoSessions/activeVideoId + upsertVideoSession
   *           + getActiveSession + 派生变量，返回会话集合与操作函数 */
  // ── ★ 多视频会话：每个视频独立一组结果（避免多个视频帧混在一起）──
  // 结构：{ id, videoName, meta, frames: [...], zipUrl, zipMattedUrl, createdAt }
  interface VideoSession {
    id: string;
    videoName: string;
    meta: Record<string, any> | null;
    frames: { name: string; url: string; sharpest?: boolean; angle_deg?: number; sharpness?: number; dropped?: boolean; matted_url?: string }[];
    zipUrl: string | null;
    zipMattedUrl: string | null;
    createdAt: number;
  }
  // 兼容旧代码：results 指向当前活动 session 的 frames
  const [videoSessions, setVideoSessions] = useState<VideoSession[]>([]);

  // ★ 任何 videoSessions 变化都自动持久化（确保刷新后可恢复，杜绝页签图丢失）
  React.useEffect(() => {
    if (videoSessions.length > 0) {
      try { localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(videoSessions)); } catch { /* 静默 */ }
    }
  }, [videoSessions, SESSIONS_CACHE_KEY]);

  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const activeSession = videoSessions.find(s => s.id === activeVideoId) || null;
  const results = activeSession?.frames || [];
  const sessionTaskMeta = activeSession?.meta || null;
  // ── 图片列表分页渲染（避免56张同时渲染导致卡顿）──
  const PAGE_SIZE = 12; // 每批渲染数量（2026-08-08: 24→12，提升首屏速度）
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZE);
  // ── 新增：结果持久缓存（localStorage，刷新不丢失） ──
  const CACHE_KEY = 'vti_extract_result_cache';
  const CACHE_TIME_KEY = 'vti_extract_cache_time';
  // ★ saveTodayParams：保存当前抽帧参数（时间范围不持久化，用户每次自行选择）
  const saveTodayParams = () => {
    try {
      localStorage.setItem(PARAMS_CACHE_KEY, JSON.stringify({
        date: getTodayStr(),
        params: {
          outputFormat, frameRate, extractMode, angleStep, rotationPeriod, autoPeriod,
          namePrefix, nameSuffixMode,
          // timeStart, timeEnd ← 不持久化，每次用户自己选
          blurThreshold, ssimThreshold, minFrames, minOverlap,
          autoMatting, mattingModel, keepVideoLocal,
        },
      }));
    } catch { /* 静默失败 */ }
  };

  // ★ 创建或更新视频会话（多视频归类核心）
  const upsertVideoSession = (
    frames: VideoSession['frames'],
    task: Record<string, any> | null,
    zipUrl: string | null,
    zipMattedUrl?: string | null,
  ) => {
    const vidName = videoFile?.name || videoUrl?.split('/').pop() || task?.video_name || `视频 ${videoSessions.length + 1}`;
    // ★ 优先用 activeVideoId（占位 session 的 id），确保抽帧成功后能合并到同一 session（避免孤儿灰色页签）
    const sid = activeVideoId || task?.task_id || `vs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setVideoSessions(prev => {
      const idx = prev.findIndex(s => s.id === sid);
      const newSession: VideoSession = {
        id: sid,
        videoName: vidName,
        meta: task,
        frames,
        zipUrl,
        zipMattedUrl: zipMattedUrl ?? null,
        createdAt: Date.now(),
      };
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = newSession;
        return copy;
      }
      return [...prev, newSession];
    });
    setActiveVideoId(sid);
    setVisibleCount(PAGE_SIZE);
    // ★ 自动持久化所有 videoSessions 到 localStorage（刷新后恢复全部页签）
    // 使用 setTimeout(0) 确保 setVideoSessions 已提交，再用函数式更新获取最新快照
    setTimeout(() => {
      setVideoSessions(prev => {
        try {
          const idx = prev.findIndex(s => s.id === sid);
          const newSession: VideoSession = { id: sid, videoName: vidName, meta: task, frames, zipUrl, zipMattedUrl: zipMattedUrl ?? null, createdAt: Date.now() };
          const updated = idx >= 0 ? (() => { const c = [...prev]; c[idx] = newSession; return c; })() : [...prev, newSession];
          localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(updated));
        } catch { /* 静默 */ }
        return prev; // 不改变 state，仅利用回调读取最新值写 localStorage
      });
    }, 0);
  };

  /* ── [D] 缓存持久化：抽帧参数自动保存（debounce）→ 并入 [B] useExtractParams ── */
  // 抽帧参数变化时自动保存到 localStorage（当天有效，次日重置）
  // 使用 debounce 避免频繁写入；必须放在所有相关 useState 声明之后，避免 TDZ
  // ★ 时间范围不持久化，依赖数组中排除 timeStart/timeEnd
  React.useEffect(() => {
    const timer = setTimeout(saveTodayParams, 300);
    return () => clearTimeout(timer);
  }, [outputFormat, frameRate, extractMode, angleStep, rotationPeriod, autoPeriod,
     namePrefix, nameSuffixMode,
     // timeStart, timeEnd ← 不持久化
     blurThreshold, ssimThreshold, minFrames, minOverlap,
     autoMatting, mattingModel, keepVideoLocal]);

  // 仅写不读的时间标记，用 ref 避免无意义的重渲染
  const cacheSavedAtRef = useRef<string | null>(null);
  const setCacheSavedAt = (savedAt: string | null) => {
    cacheSavedAtRef.current = savedAt;
  };
  const [etaLeft, setEtaLeft] = useState('0:01');
  // 注：saveResultToCache / restoreFromCache 已移除（缓存按钮和恢复按钮已删除）
  // setCacheSavedAt 仍由 useExtractOrchestration 内部调用（更新本地缓存时间标记）

  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // 处理文件选择
  const handleFileSelect = useCallback((file: File) => {
    if (!file.type.startsWith('video/')) {
      message.error('请选择视频文件（MP4/MOV/AVI/MKV/WebM 等）');
      return;
    }
    // 准备新视频抽帧（不清空已有 session 的 frames，避免切换 Tab 后数据丢失）
    // 为新视频创建占位 session（独立 id），让顶部视频页签栏立即出现，底部显示空状态
    setVideoFile(file);
    setVideoInfo(null);

    // 创建新视频的占位 session，立即切为 active（保证旧视频结果保留 + 新视频页签可见）
    const sid = `vs_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setVideoSessions(prev => [...prev, {
      id: sid,
      videoName: file.name,
      meta: null,
      frames: [],
      zipUrl: null,
      zipMattedUrl: null,
      createdAt: Date.now(),
    }]);
    setActiveVideoId(sid);
    setVisibleCount(PAGE_SIZE);
    setResultTab('raw');
    // ★ 持久化新视频 session（保证刷新后页签不丢）
    setTimeout(() => {
      try {
        setVideoSessions(prev => {
          localStorage.setItem(SESSIONS_CACHE_KEY, JSON.stringify(prev));
          return prev;
        });
      } catch { /* 静默 */ }
    }, 0);

    // 生成预览
    const url = URL.createObjectURL(file);
    setVideoPreview(url);

    // 获取视频信息
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const duration = video.duration;
      const w = video.videoWidth;
      const h = video.videoHeight;
      setVideoInfo({
        duration: formatDuration(duration),
        durationSec: duration,
        resolution: `${w} x ${h}`,
        fps: 25, // 默认值，实际需后端分析
        size: formatFileSize(file.size),
      });
      setTimeEnd(formatDuration(duration));
      video.remove();
    };
    video.src = url;
  }, []);

  /* ── [I] 工具函数：纯函数（无状态依赖，可整体抽离为 extractUtils.ts） ──
   * 包含：formatDuration / formatFileSize / parseTimeToSec / calcEstimatedFrames */
  // 格式化工具
  const formatDuration = (sec: number): string => {
    if (!sec || sec <= 0) return '0:00.00';
    const m = Math.floor(sec / 60).toString().padStart(2, '0');
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    const ms = Math.floor((sec % 1) * 100).toString().padStart(2, '0');
    return `${m}:${s}.${ms}`;
  };

  /* ── [F] 帧预览捕获：从 video 元素 seek 指定时刻并绘制到 canvas ──
   * 抽离方向：useFramePreview() hook —— 聚合 previewTimeRef/capturingRef +
   *           captureFrameAtTime/captureBothPreviews/captureFramePreview + 两端预览 useEffect */
  // 从视频捕获指定时间的帧预览
  const previewTimeRef = useRef({ start: 0, end: 55.97 });
  const capturingRef = useRef(false);

  /** 捕获指定时刻的视频帧（Promise）- 原始分辨率 */
  const captureFrameAtTime = useCallback((timeSec: number): Promise<string | null> => {
    return new Promise((resolve) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) { resolve(null); return; }
      // 使用视频原始分辨率，不压缩
      const vw = video.videoWidth || 640;
      const vh = video.videoHeight || 360;
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = vw;
          canvas.height = vh;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(video, 0, 0, vw, vh);
            resolve(canvas.toDataURL('image/jpeg', 0.92));
            return;
          }
        } catch (e) { /* ignore */ }
        resolve(null);
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = timeSec;
      setTimeout(() => { video.removeEventListener('seeked', onSeeked); resolve(null); }, 3000);
    });
  }, []);

  /** 顺序捕获两端帧预览（避免并发 seek 冲突） */
  const captureBothPreviews = useCallback(async () => {
    if (capturingRef.current) return;
    capturingRef.current = true;
    try {
      // 先捕获起始帧
      const startImg = await captureFrameAtTime(previewTimeRef.current.start);
      if (startImg) setStartFramePreview(startImg);
      // 等一帧再捕获末端帧
      await new Promise(r => setTimeout(r, 100));
      // 再捕获末端帧
      const endImg = await captureFrameAtTime(previewTimeRef.current.end);
      if (endImg) setEndFramePreview(endImg);
    } finally {
      capturingRef.current = false;
    }
  }, [captureFrameAtTime]);

  // Modal 打开时自动捕获两端预览
  useEffect(() => {
    if (timeRangeModalOpen) {
      previewTimeRef.current = { start: tempStart, end: tempEnd };
      requestAnimationFrame(() => requestAnimationFrame(() => captureBothPreviews()));
    }
  }, [timeRangeModalOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // 滑块变化时防抖重新捕获
  useEffect(() => {
    previewTimeRef.current = { start: tempStart, end: tempEnd };
    if (timeRangeModalOpen && (startFramePreview || endFramePreview)) {
      const timer = setTimeout(captureBothPreviews, 300);
      return () => clearTimeout(timer);
    }
  }, [tempStart, tempEnd]); // eslint-disable-line react-hooks/exhaustive-deps

  const captureFramePreview = async (timeSec: number): Promise<string | null> => {
    const img = await captureFrameAtTime(timeSec);
    if (!img) return null;
    // 根据时间点靠近 start 还是 end，更新对应预览
    const mid = (tempStart + tempEnd) / 2;
    if (timeSec <= mid) setStartFramePreview(img);
    else setEndFramePreview(img);
    return img;
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  };

  // 剩余时间追踪
  const progressStartTimeRef = useRef<number>(0);
  const pollEndedRef = useRef(false); // ★ 2026-08-08：防止重复触发轮询结束逻辑

  // ── [G] 抽帧编排（已抽离至 useExtractOrchestration.ts）──
  // 聚合 handleStartExtract + 轮询 + 原图即时显示 + 抠图异步补全 + 缓存写入
  const { startExtract } = useExtractOrchestration({
    videoFile,
    videoUrl,
    videoInfo,
    activeVideoId,
    extractMode,
    angleStep,
    rotationPeriod,
    autoPeriod,
    frameRate,
    outputFormat,
    timeStart,
    timeEnd,
    maxFrames,
    namePrefix,
    nameSuffixMode,
    blurThreshold,
    ssimThreshold,
    minFrames,
    minOverlap,
    autoMatting,
    mattingModel,
    keepVideoLocal,
    setProcessing,
    setEtaLeft,
    setProgressSteps,
    setVideoSessions,
    setResultTab,
    setCacheSavedAt,
    progressStartTimeRef,
    pollEndedRef,
    CACHE_KEY,
    cachePayloadExtra: {
      extractMode,
      angleStep,
      rotationPeriod,
      autoPeriod,
      frameRate,
      outputFormat,
      blurThreshold,
      ssimThreshold,
      minFrames,
      minOverlap,
      autoMatting,
      mattingModel,
    },
  });

  /* ── [G] 抽帧编排 + 轮询 + 进度追踪 ──

  // ── ★ 多边形选择抠图工具函数（2026-08-08 新增）──

  /** 退出多边形选择模式 */
  const exitPolygonSelect = () => {
    setPolygonSelectIdx(null);
    setPolygonPoints([]);
    setPolygonClosed(false);
    polygonImgRef.current = null;
  };

  /**
   * 打开放大框选 Modal（精准坐标选择）
   * @param idx 参考帧索引（建议用第一张未抠图帧）
   * @param imgUrl 放大显示的大图 URL
   */
  const openPolygonModal = (idx: number, imgUrl: string) => {
    setPolygonSelectIdx(idx);
    setPolygonModalImg(imgUrl);
    setPolygonPoints([]);
    setPolygonClosed(false);
    setPolygonModalOpen(true);
  };

  /** 关闭放大框选 Modal */
  const closePolygonModal = () => {
    setPolygonModalOpen(false);
    setPolygonModalImg(null);
    // 注意：不清空 polygonPoints，允许关闭后保留选区用于批量
  };

  /** Modal 大图 Canvas 点击：添加顶点（Canvas 像素坐标 → polygonPoints） */
  const handleModalCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (polygonClosed) return;
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    const x = (e.clientX - rect.left) * sx;
    const y = (e.clientY - rect.top) * sy;
    setPolygonPoints((prev) => [...prev, { x, y }]);
  };

  /** 闭合多边形（点击靠近第一个点时自动触发，或手动调用） */
  const closePolygon = () => {
    if (polygonPoints.length < 3) { message.warning('至少需要3个顶点才能形成有效区域'); return; }
    setPolygonClosed(true);
  };

  /** 撤销最后一个顶点 */
  const undoLastPoint = () => {
    if (polygonPoints.length > 0) {
      setPolygonPoints(prev => prev.slice(0, -1));
      setPolygonClosed(false);
    }
  };

  /** 清除所有顶点重新开始 */
  const clearPolygon = () => {
    setPolygonPoints([]);
    setPolygonClosed(false);
  };

  /* ── [H] 抠图交互编排（orchestration 桥接） ──
   * 说明：交互式/多边形/候选/负样本/批量抠图的 UI 已下沉到 MattingPanel 子组件；
   *       主文件仅保留 getEffectiveTaskId / getNormalizedPolygon / executePolygonMatting /
   *       handleBatchMatting 等"桥接函数"，负责拼接 task_id + 调 API + 写回 [C] videoSessions */
  /** 获取有效的 task_id（多来源 fallback，避免 sessionTaskMeta 缺失时无法抠图） */
  /** 获取有效的 task_id（多来源 fallback，避免 sessionTaskMeta 缺失时无法抠图）
   *  优先级：
   *  1. session meta 中的 task_id
   *  2. session ID 本身可能就是 task_id（upsertVideoSession 中 sid = task?.task_id || ...）
   *  3. meta 中的 id 字段
   *  4. 从 results URL 反推（URL 格式 /api/v1/media/frames/{task_id}/xxx）
   */
  const getEffectiveTaskId = (): string | null => {
    // 优先级1: session meta 中的 task_id
    if (sessionTaskMeta?.task_id) return sessionTaskMeta.task_id;
    // 优先级2: session ID 本身可能就是 task_id（upsertVideoSession 中 sid = task?.task_id || ...）
    if (activeVideoId && !activeVideoId.startsWith('vs_') && !activeVideoId.startsWith('cached_')) return activeVideoId;
    // 优先级3: meta 中的 id 字段
    if (sessionTaskMeta?.id) return String(sessionTaskMeta.id);
    // 优先级4: 从 results URL 反推 task_id（兼容缓存恢复场景）
    if (results.length > 0) {
      const firstUrl = results[0]?.url || '';
      const match = firstUrl.match(/\/frames\/([^/]+)\//);
      if (match?.[1]) return match[1];
    }
    return null;
  };

  /** 将 Canvas 坐标的多边形转换为相对于图片的归一化坐标 (0~1) */
  const getNormalizedPolygon = (): { x: number; y: number }[] | null => {
    if (polygonPoints.length < 3) return null;
    // 多边形只在 Modal 内绘制，使用 Modal canvas 的宽高做归一化
    const canvas = polygonModalCanvasRef.current || polygonCanvasRef.current;
    if (!canvas) return null;
    return polygonPoints.map(p => ({
      x: p.x / canvas.width,
      y: p.y / canvas.height,
    }));
  };

  /** 执行多边形区域抠图 */
  const executePolygonMatting = async () => {
    if (polygonSelectIdx === null) return;
    const taskId = getEffectiveTaskId();
    if (!taskId) { message.error('未找到任务ID，请重新抽帧后重试'); return; }
    const normPoly = getNormalizedPolygon();
    if (!normPoly) { message.error('请先选择有效的抠图区域'); return; }

    const r = results[polygonSelectIdx];
    setMattingLoading(polygonSelectIdx);
    try {
      const fd = new FormData();
      fd.append('task_id', taskId);
      fd.append('frame_name', r.name);
      fd.append('engine', mattingModel.startsWith('sam2') ? 'sam2' : 'u2net');
      fd.append('model', mattingModel);
      // ★ 传递多边形区域坐标
      fd.append('polygon_points', JSON.stringify(normPoly));
      const url = buildApiUrl('/api/v1/media/matting/interactive');
      const resp = await fetch(url, { method: 'POST', body: fd });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || '抠图失败');
      }
      const data = await resp.json();
      if (activeVideoId) {
        setVideoSessions(prev => prev.map(s => s.id === activeVideoId ? {
          ...s,
          frames: s.frames.map((p, idx) => idx === polygonSelectIdx ? { ...p, matted_url: data.matted_url } : p),
        } : s));
      }
      setResultTab('matted');
      message.success(`「${r.name}」区域抠图完成 ✓`);
      exitPolygonSelect();
    } catch (err: any) {
      const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err ?? {}));
      message.error(`抠图失败：${msg}`);
    } finally {
      setMattingLoading(null);
    }
  };

  // 绘制多边形的 Canvas 渲染函数
  const renderPolygonCanvas = useCallback((
    ctx: CanvasRenderingContext2D,
    points: { x: number; y: number }[],
    closed: boolean,
    canvasW: number,
    canvasH: number,
  ) => {
    ctx.clearRect(0, 0, canvasW, canvasH);
    if (points.length === 0) return;

    // 绘制半透明填充（闭合后）
    if (closed && points.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = 'rgba(59, 130, 246, 0.15)';
      ctx.fill();
    }

    // 绘制连线
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    if (closed) ctx.closePath();
    ctx.strokeStyle = closed ? '#10b981' : '#3b82f6';
    ctx.lineWidth = 2;
    ctx.setLineDash(closed ? [] : [5, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 绘制顶点
    points.forEach((p, idx) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, idx === 0 && !closed ? 8 : 5, 0, Math.PI * 2);
      ctx.fillStyle = idx === 0 && !closed ? '#ef4444' : '#fff';
      ctx.fill();
      ctx.strokeStyle = idx === 0 && !closed ? '#ef4444' : '#3b82f6';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 第一个点特殊标记（提示可双击闭合）
      if (idx === 0 && !closed && points.length >= 3) {
        ctx.font = '10px sans-serif';
        ctx.fillStyle = '#ef4444';
        ctx.fillText('双击闭合', p.x + 12, p.y + 4);
      }
    });
  }, []);

  // ★ 多边形状态变化时自动重绘 Modal Canvas（关键修复：ref 回调不会随状态变化重新执行）
  useEffect(() => {
    const canvas = polygonModalCanvasRef.current;
    if (!canvas || !polygonModalOpen) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderPolygonCanvas(ctx, polygonPoints, polygonClosed, canvas.width, canvas.height);
  }, [polygonPoints, polygonClosed, polygonModalOpen, renderPolygonCanvas]);

  // ★ 批量一键抠图：对所有未抠图的帧执行抠图（使用用户画的多边形选区）
  // 采用"提交+轮询"模式：POST 提交后立即返回 task_id，前端轮询 /tasks/{id} 获取实时进度
  const handleBatchMatting = async () => {
    const taskId = getEffectiveTaskId();
    if (!taskId) { message.error('未找到任务ID，请重新抽帧后重试'); return; }
    // 筛选出还未抠图的帧
    const pendingFrames = results.filter(r => !r.matted_url);
    if (pendingFrames.length === 0) { message.info('所有帧已完成抠图'); return; }

    // 获取归一化多边形坐标（用户在首图画的选择区域）
    const normPoly = getNormalizedPolygon();
    if (!normPoly || normPoly.length < 3) {
      message.warning('请先在首图上画出抠图区域（至少3个顶点），再执行批量抠图');
      return;
    }

    setBatchMatting(true);
    setBatchProgress({ done: 0, total: pendingFrames.length });
    try {
      const fd = new FormData();
      fd.append('task_id', taskId);
      fd.append('model', mattingModel.startsWith('sam2') ? 'sam2_hq' : 'u2net');
      fd.append('polygon_points', JSON.stringify(normPoly));

      message.info(`开始批量抠图 ${pendingFrames.length} 帧，请稍候...`);
      const url = buildApiUrl('/api/v1/media/matting/batch');

      // ★ 步骤1：提交任务（后端同步处理，但我们在等待期间轮询进度）
      let data: any;
      let pollTimer: ReturnType<typeof setInterval> | null = null;

      // 启动进度轮询
      pollTimer = setInterval(async () => {
        try {
          const statusBase = getApiBase() || '';
          const statusUrl = statusBase
            ? `${statusBase}/api/v1/media/tasks/${taskId}`.replace(/\/api\/v1\/api\/v1/, '/api/v1')
            : `/api/v1/media/tasks/${taskId}`;
          const statusResp = await fetch(statusUrl);
          if (!statusResp.ok) return;  // 轮询失败就等下次
          const statusData = await statusResp.json();

          // 更新进度条
          if (statusData.progress?.current_frame != null && statusData.progress?.total_frames != null) {
            setBatchProgress({
              done: statusData.progress.current_frame,
              total: statusData.progress.total_frames,
            });
          }
        } catch {
          // 轮询错误忽略，继续下次
        }
      }, 1500);  // 每1.5秒轮询一次

      // 等待批量任务完成
      const resp = await fetch(url, { method: 'POST', body: fd });

      // 停止轮询
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }

      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        const detail = err.detail;
        let msg: string;
        if (Array.isArray(detail)) {
          msg = detail.map((d: any) => d?.msg || JSON.stringify(d)).join('; ');
        } else if (typeof detail === 'string') {
          msg = detail;
        } else {
          msg = `批量抠图失败 (${resp.status})`;
        }
        throw new Error(msg);
      }
      data = await resp.json();

      // 更新所有帧的 matted_url（当前活动会话）
      if (activeVideoId) {
        setVideoSessions(prev => prev.map(s => s.id === activeVideoId ? {
          ...s,
          frames: s.frames.map((p) => {
            const frameResult = data.frames.find((f: any) => f.name === p.name);
            return frameResult
              ? { ...p, matted_url: frameResult.matted_url, batchError: frameResult.error || null }
              : p;
          }),
        } : s));
      }

      setResultTab('matted');
      message.success(`批量抠图完成：${data.success}/${data.total} 成功${data.failed > 0 ? `，${data.failed} 失败` : ''}`);
    } catch (err: any) {
      const msg = err?.message || (typeof err === 'string' ? err : JSON.stringify(err ?? {}));
      message.error(`批量抠图失败：${msg}`);
    } finally {
      setBatchMatting(false);
      setBatchProgress(null);
    }
  };

  // 替换视频：直接弹出文件选择框，选完由 handleFileSelect 自然覆盖当前视频窗口
  // 不清空现有 videoFile/videoPreview/videoInfo，避免界面闪回"未上传"空白态
  const handleReplace = () => {
    // 清空当前活动会话的旧抽帧结果（避免新旧结果混淆），但保留当前视频显示
    if (activeVideoId) {
      setVideoSessions(prev => prev.map(s => s.id === activeVideoId ? { ...s, frames: [], meta: null } : s));
    }
    // 用 programmatic 方式创建 input 并触发，不依赖 fileInputRef（避免 ref 为 null 或被遮挡）
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'video/*';
    input.style.display = 'none';
    input.onchange = (e: Event) => {
      const target = e.target as HTMLInputElement;
      const file = target.files?.[0];
      if (file) handleFileSelect(file);
      document.body.removeChild(input);
    };
    document.body.appendChild(input);
    input.click();
  };

  // URL 提交加载视频
  const handleUrlSubmit = async () => {
    if (!videoUrl.trim()) return;
    try {
      // 验证 URL 格式
      new URL(videoUrl.trim());
      // 设置为预览
      setVideoPreview(videoUrl.trim());
      // 模拟获取视频信息（实际应由后端处理）
      const video = document.createElement('video');
      video.crossOrigin = 'anonymous';
      video.src = videoUrl.trim();
      video.onloadedmetadata = () => {
        setVideoInfo({
          duration: formatDuration(video.duration),
          durationSec: video.duration,
          resolution: `${video.videoWidth} x ${video.videoHeight}`,
          fps: 25,
          size: '未知',
        });
        setTimeEnd(formatDuration(video.duration));
      };
      video.onerror = () => {
        message.error('无法加载视频，请检查 URL 是否有效或是否支持 CORS');
      };
    } catch {
      message.error('请输入有效的 URL 地址');
    }
  };

  /* ── [J] JSX 渲染：仅作布局编排，复杂 UI 已下沉到子组件 ──
   * VideoUploadPanel / ExtractSettingsPanel / FrameResultGrid / MattingPanel 负责各自区块；
   * 主文件此处只做 Hero 栏 + 左右分栏 + Tabs 编排，不内联业务逻辑 */
  return (
    <div className="vti-page">
      {/* ===== 主内容区：左右分栏 ===== */}
      <div className="vti-main-grid">
        {/* 左侧：视频上传/预览 */}
        <VideoUploadPanel
          videoFile={videoFile}
          videoPreview={videoPreview}
          videoInfo={videoInfo}
          sourceType={sourceType}
          videoUrl={videoUrl}
          keepVideoLocal={keepVideoLocal}
          extractMode={extractMode}
          frameRate={frameRate}
          angleStep={angleStep}
          fileInputRef={fileInputRef}
          videoRef={videoRef}
          calcEstimatedFrames={calcEstimatedFrames}
          onSourceTypeChange={setSourceType}
          onKeepVideoLocalChange={setKeepVideoLocal}
          onVideoUrlChange={setVideoUrl}
          onFileSelect={handleFileSelect}
          onUrlSubmit={handleUrlSubmit}
        />

        <ExtractSettingsPanel
          videoFile={videoFile}
          videoInfo={videoInfo}
          processing={processing}
          progressSteps={progressSteps}
          etaLeft={etaLeft}
          extractMode={extractMode}
          frameRate={frameRate}
          angleStep={angleStep}
          rotationPeriod={rotationPeriod}
          autoPeriod={autoPeriod}
          timeStart={timeStart}
          timeEnd={timeEnd}
          timeRangeModalOpen={timeRangeModalOpen}
          namePrefix={namePrefix}
          nameSuffixMode={nameSuffixMode}
          outputFormat={outputFormat}
          blurThreshold={blurThreshold}
          ssimThreshold={ssimThreshold}
          minOverlap={minOverlap}
          minFrames={minFrames}
          autoMatting={autoMatting}
          mattingModel={mattingModel}
          tempStart={tempStart}
          tempEnd={tempEnd}
          videoDurationSec={videoDurationSec}
          startFramePreview={startFramePreview}
          endFramePreview={endFramePreview}
          setProcessing={setProcessing}
          setFrameRate={setFrameRate}
          setExtractMode={setExtractMode}
          setAngleStep={setAngleStep}
          setRotationPeriod={setRotationPeriod}
          setAutoPeriod={setAutoPeriod}
          setTimeRangeModalOpen={setTimeRangeModalOpen}
          setNamePrefix={setNamePrefix}
          setNameSuffixMode={setNameSuffixMode}
          setOutputFormat={setOutputFormat}
          setBlurThreshold={setBlurThreshold}
          setSsimThreshold={setSsimThreshold}
          setMinOverlap={setMinOverlap}
          setMinFrames={setMinFrames}
          setAutoMatting={setAutoMatting}
          setMattingModel={setMattingModel}
          setTimeStart={setTimeStart}
          setTimeEnd={setTimeEnd}
          setTempStart={setTempStart}
          setTempEnd={setTempEnd}
          setStartFramePreview={setStartFramePreview}
          setEndFramePreview={setEndFramePreview}
          parseTimeToSec={parseTimeToSec}
          formatDuration={formatDuration}
          captureFramePreview={captureFramePreview}
          handleReplace={handleReplace}
          handleStartExtract={startExtract}
        />

        </div>
        <FrameResultGrid
          results={results}
          processing={processing}
          frameRetentionDays={frameRetentionDays}
          taskMeta={taskMeta}
          sessionTaskMeta={sessionTaskMeta}
          activeVideoId={activeVideoId}
          videoSessions={videoSessions}
          batchMatting={batchMatting}
          batchProgress={batchProgress}
          resultTab={resultTab}
          visibleCount={visibleCount}
          mattingModel={mattingModel}
          mattingLoading={mattingLoading}
          polygonPoints={polygonPoints}
          polygonClosed={polygonClosed}
          polygonModalOpen={polygonModalOpen}
          polygonModalImg={polygonModalImg}
          polygonSelectIdx={polygonSelectIdx}
          polygonModalCanvasRef={polygonModalCanvasRef}
          PAGE_SIZE={PAGE_SIZE}
          pendingCount={results.filter((f: any) => !f.matted_url).length}
          setFrameRetentionDays={setFrameRetentionDays}
          setActiveVideoId={setActiveVideoId}
          setVideoSessions={setVideoSessions}
          setResultTab={setResultTab}
          setVisibleCount={setVisibleCount}
          handleBatchMatting={handleBatchMatting}
          getApiBase={getApiBase}
          upsertVideoSession={upsertVideoSession}
          openPolygonModal={openPolygonModal}
          getEffectiveTaskId={getEffectiveTaskId}
          clearPolygon={clearPolygon}
          closePolygonModal={closePolygonModal}
          handleModalCanvasClick={handleModalCanvasClick}
          closePolygon={closePolygon}
          undoLastPoint={undoLastPoint}
          executePolygonMatting={executePolygonMatting}
        />

        {/* MattingPanel 已移除：SAM2 增强抠图面板，用户确认无用处 */}
    </div>
  );
};

export default VideoToImgsPage;
