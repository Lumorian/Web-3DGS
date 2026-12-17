/**
 * OpenSplat 高斯生成 - 独立验证页面
 *
 * 与「3D生成」同级菜单，作为本地 OpenSplat 高斯泼溅生成的独立入口。
 * 输入：多张图片 或 视频；输出：3D 高斯泼溅(PLY/SOG)，用 UniversalGaussianCardV3 预览。
 * 支持 CPU / GPU 运行设备切换（GPU 为后续扩展，后端按 device 参数下发）。
 */
import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload, Button, Alert, Card, Tag, Typography, Space, Progress, Segmented, Tooltip, Drawer, Slider, InputNumber, Divider, Switch, Tabs, Modal } from 'antd';
import { message } from '@/shared/message';
import {
  ExperimentOutlined, ThunderboltOutlined, CloudServerOutlined, LoadingOutlined,
  SettingOutlined, RedoOutlined,
  StopOutlined, QuestionCircleOutlined, ExclamationCircleOutlined,
} from '@ant-design/icons';
import { getApiBase, getEngineBase, buildApiUrl } from '../../../utils/apiConfig';
import { UniversalGaussianCardV3, PlaycanvasViewer } from '../../../components/3d';
import { readMenuEngine, resolveViewer, type ViewerResolution } from '../../../core/template/resolveViewer';
import type { NavEngineConfig } from '../../../types/template';
import TrainingPhaseBar from './TrainingPhaseBar';

const { Text } = Typography;

// ★ 示例图资源前缀：动态解析（与模型资源一致走 getEngineBase），避免硬编码 /app 路径。
// 后端 example_images 目录不存在时，前端仍能用兜底列表渲染占位，不报错。
function getExampleImageUrl(name: string): string {
  const base = getEngineBase().replace(/\/$/, '');
  return `${base}/app/example_images/${name}`;
}

// ★ 2026-08-11 打通：独立路由直达时无 menuEngine prop，从 API 拉取当前菜单 config.render_engine
function readMenuEngineFromApi(): NavEngineConfig | undefined {
  try {
    const path = window.location.pathname; // e.g. /admin/opensplat/generation
    const raw = localStorage.getItem('navmenu:engine:' + path)
      || localStorage.getItem('navmenu:engine'); // 全局兜底（保存后前端写的缓存）
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return undefined;
}

// 兜底示例图（仅当后端 /api/v1/generation/examples 不可用 / 目录为空时使用）
const FALLBACK_EXAMPLE_IMAGES = [
  '004.png', '052.png', '073.png', '075.png', '1008.png', '101.png', '1022.png', '1029.png', '1037.png', '1079.png',
  '1111.png', '1123.png', '1128.png', '1135.png', '1146.png', '1148.png', '1154.png', '1180.png', '1196.png', '1204.png',
  '1234.png', '1310.png', '1316.png', '1354.png', '1429.png', '1493.png', '1582.png', '1583.png', '1596.png', '1601.png',
  '1603.png', '1626.png', '1627.png', '1654.png', '167.png', '1670.png', '1679.png', '1687.png', '1698.png', '1715.png',
  '1735.png', '1738.png', '1744.png', '1758.png', '1772.png', '1773.png', '1778.png', '179.png', '1898.png', '191.png',
  '195.png', '197.png', '198.png', '202.png', '203.png', '218.png', '219.png', '379.png', '380.png', '419.png',
  '583.png', '888.png', '895.png', 'example_000.png', 'example_002.png'
];

// 精修轮次上限（集中定义，避免与后端 /refine 上限不一致；后端放开时改此处即可）
const REFINE_MAX_ROUNDS = 5;

// ====== 注入大气样式 ======
let cssInjected = false;
const injectCSS = () => {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement('style');
  style.id = '__opensplat_page';
  style.textContent = `
.os-page { max-width: 1200px; margin: 0 auto; padding: 0 0 16px; }
.os-hero {
  position: relative; overflow: hidden;
  border-radius: 14px; padding: 18px 24px; margin-bottom: 14px;
  background: linear-gradient(120deg, #0f172a 0%, #1e293b 45%, #312e81 100%);
  border: 1px solid rgba(99,102,241,0.25);
  box-shadow: 0 8px 28px -10px rgba(79,70,229,0.40);
}
.os-hero::before {
  content: ''; position: absolute; right: -60px; top: -60px; width: 220px; height: 220px;
  background: radial-gradient(circle, rgba(99,102,241,0.35), transparent 70%); filter: blur(8px);
}
.os-hero-title { color: #f8fafc; margin: 0 !important; letter-spacing: .5px; }
.os-hero-sub { color: #cbd5e1; margin-top: 8px !important; max-width: 720px; }
.os-tags { margin-top: 14px; }
.os-tag-soft { background: rgba(255,255,255,0.08); border-color: rgba(255,255,255,0.18); color: #e2e8f0; }
.os-grid { display: grid; grid-template-columns: 1fr 1.7fr; gap: 16px; }
@media (max-width: 920px) { .os-grid { grid-template-columns: 1fr; } }
.os-card {
  border-radius: 14px !important; border: 1px solid #e5e7eb !important;
  box-shadow: 0 4px 18px -12px rgba(15,23,42,0.20) !important; overflow: hidden;
}
.os-card .ant-card-head { border-bottom: 1px solid #f1f5f9; font-weight: 600; padding: 0 16px; min-height: 40px; }
.os-card .ant-card-head-title { padding: 8px 0; font-size: 13.5px; }
.os-card .ant-card-body { padding: 14px 16px; }
.os-drop {
  border: 1.5px dashed #c7d2fe; border-radius: 14px; padding: 26px 18px; text-align: center;
  background: linear-gradient(180deg, #fafaff, #f5f3ff); transition: all .2s ease;
  cursor: pointer;
}
.os-drop:hover { border-color: #818cf8; background: linear-gradient(180deg, #f5f3ff, #eef2ff); }
.os-filetag { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; font-weight: 500; }
.os-devseg .ant-segmented-item { font-weight: 600; }
.os-preview-wrap { width: 100%; height: 640px; margin: 0; padding: 0; border-radius: 10px; overflow: hidden; background: #ffffff; }
.os-steps { display: flex; gap: 6px; margin: 0 0 10px; }
.os-step {
  flex: 1; padding: 7px 8px; border-radius: 8px; background: #f8fafc; border: 1px solid #eef2f7;
  font-size: 11.5px; color: #64748b; text-align: center;
}
.os-step.active { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; font-weight: 600; }
.os-step.done { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
.os-step.refine { background: linear-gradient(135deg, #eef2ff, #ede9fe); border-color: #818cf8; color: #4338ca; font-weight: 700; animation: os-pulse-border 2s ease-in-out infinite; }
@keyframes os-pulse-border { 0%,100% { box-shadow: 0 0 0 0 rgba(99,102,241,.35); } 50% { box-shadow: 0 0 0 5px rgba(99,102,241,0); } }
.os-file-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 10px; }
.os-file-card {
  position: relative; border: 1px solid #e2e8f0; border-radius: 10px; overflow: hidden;
  background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,0.06);
}
.os-file-thumb { width: 100%; aspect-ratio: 1; background: #f1f5f9; display: flex; align-items: center; justify-content: center; }
.os-file-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.os-file-grid-sm { grid-template-columns: repeat(auto-fill, minmax(60px, 1fr)); gap: 6px; }
.os-file-grid-sm .os-file-name { font-size: 9px; padding: 2px 3px; }
.os-file-more-thumb { flex-direction: column; gap: 2px; background: #eef2ff; }
.os-file-more-num { font-size: 20px; font-weight: 700; color: #4338ca; }
.os-file-more-sub { font-size: 10px; color: #64748b; }
.os-file-more { border-style: dashed; }
.os-file-name {
  font-size: 11px; color: #475569; padding: 4px 6px; line-height: 1.2;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.os-file-del { position: absolute; top: 2px; right: 2px; padding: 0 6px; height: 20px; line-height: 20px; font-size: 12px; background: rgba(0,0,0,0.45); color: #fff; border-radius: 6px; }
.os-file-del:hover { background: #ef4444; color: #fff; }
.os-drop-mini {
  border: 1.5px dashed #c7d2fe; border-radius: 10px; padding: 10px 12px; text-align: center;
  background: linear-gradient(180deg, #fafaff, #f5f3ff); cursor: pointer; font-size: 13.5px;
  display: flex; align-items: center; justify-content: center; gap: 6px; transition: all .2s ease;
}
.os-drop-mini:hover { border-color: #818cf8; background: linear-gradient(180deg, #f5f3ff, #eef2ff); }
.os-single-preview {
  position: relative; margin-top: 14px; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #fff;
  box-shadow: 0 2px 10px -6px rgba(0,0,0,0.15);
}
.os-single-thumb { width: 100%; height: 260px; background: #f1f5f9; display: flex; align-items: center; justify-content: center; }
.os-single-thumb img { width: 100%; height: 100%; object-fit: contain; display: block; background: #fff; }
.os-single-name {
  font-size: 12px; color: #475569; padding: 8px 10px; text-align: center;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-top: 1px solid #f1f5f9;
}
.os-single-del {
  position: absolute; top: 6px; right: 6px; height: 22px; padding: 0 8px; font-size: 12px;
  background: rgba(0,0,0,0.5); color: #fff; border-radius: 6px; line-height: 22px;
}
.os-single-del:hover { background: #ef4444; color: #fff; }
.os-examples-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 12px; max-height: calc(100vh - 120px); overflow-y: auto; padding: 8px;
}
.os-example-item {
  aspect-ratio: 1; border: 2px solid #e0e0e0; border-radius: 8px; cursor: pointer;
  transition: all 0.2s; overflow: hidden; background: #fafafa;
}
.os-example-item:hover { border-color: #764ba2; transform: translateY(-2px); box-shadow: 0 6px 16px -8px rgba(118,75,162,0.5); }
.os-example-item.selected { border-color: #667eea; box-shadow: 0 2px 8px rgba(102,126,234,0.4); }
.os-example-image { width: 100%; height: 100%; objectFit: cover; display: block; }
.os-settings { padding: 4px 4px 20px; }
.os-settings .ant-divider { margin: 10px 0; }
.os-settings-desc {
  font-size: 12px; color: #64748b; line-height: 1.5;
  background: #f8fafc; border: 1px solid #eef2f7; border-radius: 8px; padding: 8px 10px; margin-bottom: 10px;
}
.os-set-group { margin-bottom: 2px; }
.os-set-label { font-weight: 600; color: #334155; margin-bottom: 4px; display: flex; align-items: center; font-size: 13px; }
.os-set-tip { font-size: 11px; color: #94a3b8; margin-top: 2px; line-height: 1.4; }
.os-set-tip.warn { color: #d97706; }
.os-set-tip.ok { color: #059669; }
/* ★ v2.11 参数左右紧凑布局：左标签(+帮助图标) / 右控件，减少垂直占用避免拉到底 */
.os-set-row { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
.os-set-row .os-set-lbl { flex: 0 0 168px; font-weight: 600; font-size: 12.5px; color: #334155; display: flex; align-items: center; gap: 5px; }
.os-set-row .os-set-ctl { flex: 1; display: flex; align-items: center; gap: 8px; min-width: 0; }
.os-set-row .os-set-ctl .ant-slider { flex: 1; margin: 4px 0; }
.os-set-row .os-set-ctl .ant-input-number { width: 84px; }
.os-set-row .os-set-ctl .ant-segmented { flex: 1; }
.os-set-helper { color: #f59e0b; font-size: 13px; cursor: help; }
.os-set-card { background: #f8fafc; border: 1px solid #eef2f7; border-radius: 8px; padding: 10px 12px; margin-bottom: 10px; }
.os-set-card-title { font-weight: 700; font-size: 12.5px; color: #4338ca; margin-bottom: 8px; display: flex; align-items: center; gap: 6px; }
.os-set-actions { display: flex; gap: 12px; justify-content: flex-end; margin-top: 4px; }
.os-settings .ant-slider { margin: 6px 6px 8px; }
.os-set-ai-items { display: flex; flex-direction: column; gap: 8px; margin: 8px 0 4px; }
.os-set-ai-item {
  display: flex; align-items: center; justify-content: space-between;
  padding: 8px 10px; background: #f8fafc; border: 1px solid #eef2f7; border-radius: 8px; font-size: 13px;
}
.os-ai-info {
  margin-bottom: 14px; padding: 10px 12px; border-radius: 10px;
  background: linear-gradient(120deg, #ecfdf5, #f0fdf4); border: 1px solid #a7f3d0;
}
.os-ai-title { font-weight: 600; font-size: 13px; color: #047857; margin-bottom: 6px; }
.os-ai-items .ant-tag { margin: 0 6px 6px 0; }
.os-refine-bar {
  margin-top: 8px; padding: 10px 14px; border-radius: 10px;
  background: linear-gradient(135deg, #fafbff, #f5f3ff); border: 1.5px solid #e0e7ff;
  animation: os-slide-up .35s ease-out;
}
@keyframes os-slide-up { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: translateY(0); } }
      /* ★ AI 筛选提示淡入动画（配合 8s 自动隐藏） */
      @keyframes aiInfoFadeIn { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: translateY(0); } }
.os-refine-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.os-refine-title { font-weight: 700; font-size: 14px; color: #3730a3; }
.os-refine-badge { font-size: 11.5px; color: #6366f1; background: #eef2ff; padding: 2px 10px; border-radius: 20px; font-weight: 600; }
.os-refine-params { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 8px 10px; background: #fff; border-radius: 8px; border: 1px solid #e5e7eb; margin-bottom: 8px; }
.os-refine-plabel { font-size: 11.5px; color: #64748b; font-weight: 500; margin-bottom: 2px; }
.os-refine-pval { font-weight: 700; font-size: 15px; color: #3730a3; }
.os-refine-divider { width: 1px; height: 32px; background: #e5e7eb; }
.os-refine-actions { display: flex; gap: 10px; flex-wrap: wrap; }
/* ★ v2.62 精修历史时间线：恢复横向连接线（初训—进度条—精修I）+ 运行中详情移入顶部卡片 */
.os-timeline { margin-top: 10px; padding: 10px; border-radius: 10px; background: #fafbff; border: 1px solid #eef2f7; }
.os-tl-title { font-weight: 600; font-size: 13px; color: #334155; margin-bottom: 8px; }
.os-tl-track { display: flex; align-items: center; position: relative; padding: 4px 0; }
.os-tl-track::before { content: ''; position: absolute; left: 18px; right: 18px; top: 18px; height: 3px; background: linear-gradient(90deg,#22c55e 0%,#6366f1 50%,#e2e8f0 100%); z-index: 0; border-radius: 2px; }
.os-tl-node-wrap { display: flex; flex-direction: column; align-items: center; flex: 1; z-index: 1; }
.os-tl-node { width: 28px; height: 28px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 800; border: 3px solid #fff; background: #fff; flex-shrink: 0; }
.os-tl-node.done { border-color: #22c55e; color: #22c55e; background: #f0fdf4; }
.os-tl-node.current { border-color: #6366f1; color: #6366f1; box-shadow: 0 0 0 4px rgba(99,102,241,.2); animation: os-pulse 2s ease-in-out infinite; }
@keyframes os-pulse { 0%,100%{box-shadow:0 0 0 4px rgba(99,102,241,.2)} 50%{box-shadow:0 0 0 8px rgba(99,102,241,.15)} }
.os-tl-node.fail { border-color: #ef4444; color: #ef4444; background: #fef2f2; }
.os-tl-node.pending { border-color: #cbd5e1; color: #94a3b8; }
.os-tl-label { font-size: 11px; color: #64748b; text-align: center; margin-top: 3px; font-weight: 500; white-space: nowrap; }
.os-tl-stats { font-size: 10px; color: #94a3b8; text-align: center; line-height: 1.4; white-space: nowrap; }
/* ★ 进度条连接线（横向，位于初训与精修I之间，运行中时高亮紫色） */
.os-tl-connector { flex: 1; height: 6px; background: #e2e8f0; border-radius: 3px; margin: 0 4px; overflow: hidden; position: relative; align-self: center; margin-top: -22px; }
.os-tl-connector-fill { height: 100%; background: linear-gradient(90deg,#6366f1,#8b5cf6,#a78bfa); border-radius: 3px; transition: width .5s ease; }
/* ★ v2.62 运行中详情子卡片（并入"迭代精修控制"卡片内） */
.os-running-panel { margin-top: 10px; background: linear-gradient(135deg,#eef2ff 0%,#faf5ff 100%); border: 1px solid #c7d2fe; border-radius: 10px; padding: 10px 12px; }
.os-rp-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.os-rp-title { font-size: 12px; font-weight: 700; color: #3730a3; display: flex; align-items: center; gap: 4px; }
.os-rp-title .os-spin-icon { animation: os-spin 1.5s linear infinite; }
@keyframes os-spin { from{transform:rotate(0deg)} to{transform:rotate(360deg)} }
.os-rp-body { }
.os-rp-fields-row { display: flex; gap: 16px; flex-wrap: wrap; align-items: flex-end; }
.os-rp-field-inline { display: flex; flex-direction: column; gap: 1px; flex: 1 1 0; min-width: 0; }
.os-rp-flabel { font-size: 9.5px; color: #94a3b8; font-weight: 500; text-transform: uppercase; letter-spacing: 0.3px; }
.os-rp-fval { font-size: 13px; font-weight: 700; color: #334155; line-height: 1.3; }
.os-rp-fval.acc { color: #059669; }
.os-rp-fval.warn { color: #d97706; }
.os-rp-fval.primary { color: #4f46e5; }
.os-rp-progress-row { grid-column: 1 / -1; margin-top: 4px; }
.os-rp-pbar-wrap { display: flex; align-items: center; gap: 8px; }
.os-rp-pbar { flex: 1; height: 8px; background: #e5e7eb; border-radius: 4px; overflow: hidden; }
.os-rp-pfill { height: 100%; background: linear-gradient(90deg,#6366f1,#8b5cf6,#a78bfa); border-radius: 4px; transition: width .5s ease; min-width: 3px; }
.os-rp-eta { font-size: 12px; font-weight: 700; color: #d97706; white-space: nowrap; min-width: 52px; text-align: right; }
/* ★ v2.62 时间线下方的"精修训练中..."状态条 */
.os-running-status { margin-top: 10px; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px; border-radius: 8px; background: linear-gradient(135deg,#eef2ff,#faf5ff); border: 1px solid #c7d2fe; font-size: 12px; font-weight: 600; color: #6366f1; }
.os-refine-note { font-size: 11.5px; color: #94a3b8; margin-top: 10px; text-align: center; }
`;
  document.head.appendChild(style);
};

const DEVICE_OPTIONS = [
  { label: (<span><CloudServerOutlined /> CPU</span>), value: 'cpu' },
  { label: (<span><ThunderboltOutlined /> GPU</span>), value: 'gpu' },
];

import type { ImportedRefineModel } from './OpenSplatTabs';

/** OpenSplatGeneration 组件 props */
interface OpenSplatGenerationProps {
  /** 从模型列表导入的精修模型（非 null 时自动进入精修模式） */
  importedModel?: ImportedRefineModel | null;
  /** 生成页消费完 importedModel 后通知 Tabs 清空 */
  onImportConsumed?: () => void;
  /** 训练完成时回调，通知 Tabs 切换到目标页签 */
  onTrainingComplete?: (resultUrl: string | null, isRefine: boolean) => void;
  /** ★ v2.22 进入训练任务（开始生成/导入精修）时回调，通知 Tabs 触发模型日志自动刷新 */
  onTrainingStart?: () => void;
  /** ★ 2026-08-11 打通：菜单级引擎选配（编辑菜单-渲染引擎页签选的引擎在此生效） */
  menuEngine?: NavEngineConfig;
}

// ====== localStorage 持久化 key ======
const OS_STATE_KEY = 'opensplat_generation_state';

/** 需要跨路由持久化的状态快照（不含 files/File 对象，不可序列化） */
interface PersistedState {
  status: string;
  taskId: string | null;
  progress: number;
  stepInfo?: string;
  resultUrl: string | null;
  errorMsg: string | null;
  device: 'cpu' | 'gpu';
  phaseTimings?: Record<string, number>; // ★ v2.21 阶段开始时间戳
  ckptCount?: number; // ★ v2.23 磁盘已落盘周期检查点数量（各阶段可恢复资源）
  phase?: string; // ★ v2.56 后端真实阶段字段（colmap:xxx / opensplat:xxx）
  mode?: string; // ★ v2.57 任务模式（'train' | 'resume' | 'refine'）
  totalIters?: number; // ★ 总步数（后端 total_iters，用于 COLMAP 阶段显示总数）
  refineEnabled: boolean;
  refineHistory: Array<{ round: number; iters: number; gaussians: number; status?: string; error?: string; progress?: number; startedAt?: string; metrics?: Record<string, number> | null }>;
  refineIters: number;
  refineSsim: number;
  refineFreq: number;
  numThreads: number;
  maxImageSize: number;
  trainIters: number;
  keepCheckpoints: number;
  aiEnabled: boolean;
  aiEarlyStop: boolean;
  aiImageFilter: boolean;
  aiParamAdvisor: boolean;
  gpuSupported: boolean | null;
  gpuInfo: string;
  // v1.3 原生精进参数
  resetAlphaEvery: number;
  splitScreenSize: number;
  stopScreenSizeAt: number;
  shDegreeInterval: number;
  downscaleFactor: number;
}

/** 从 localStorage 恢复状态（返回 null 表示无缓存） */
function loadPersistedState(): PersistedState | null {
  try {
    const raw = localStorage.getItem(OS_STATE_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch { return null; }
}

/** 持久化状态到 localStorage */
function savePersistedState(state: PersistedState): void {
  try { localStorage.setItem(OS_STATE_KEY, JSON.stringify(state)); } catch {}
}

/** 清除持久化状态（用户主动重置时调用） */
function clearPersistedState(): void {
  try { localStorage.removeItem(OS_STATE_KEY); } catch {}
}

export const OpenSplatGeneration: React.FC<OpenSplatGenerationProps> = ({
  importedModel,
  onImportConsumed,
  onTrainingComplete,
  onTrainingStart,
  menuEngine,
}) => {
  injectCSS();
  const navigate = useNavigate();
  const goToLlmlConfig = () => navigate('/settings/api-keys');

  // ★ 2026-08-11 打通：菜单级引擎选配（编辑菜单-渲染引擎页签选的引擎在此生效）
  // menuEngine 由 LegacyPage 传入；独立路由直达时无 prop，则从 localStorage / API 读取
  const [menuEngineFromApi, setMenuEngineFromApi] = React.useState<NavEngineConfig | null>(null);
  React.useEffect(() => {
    if (menuEngine) { setMenuEngineFromApi(menuEngine); return; }
    // 独立路由直达：从 localStorage 读（保存后前端已写），否则从 API 拉取
    const stored = readMenuEngineFromApi();
    if (stored) { setMenuEngineFromApi(stored); return; }
    const path = window.location.pathname; // e.g. /admin/opensplat/generation
    fetch(buildApiUrl(`/api/v1/nav-menus?scope=admin&include_hidden=true`), { cache: 'no-store' })
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        const list = data?.data || [];
        // ★ 修复：页面路由 /admin/opensplat/generation 与后台菜单 route /admin/opensplat-group 不一致，
        //   用「前缀匹配」命中菜单（/admin/opensplat 命中 /admin/opensplat-group），使后台绑定的引擎在此生效
        const item =
          list.find((m: any) => m.route === path) ||
          list.find((m: any) => path.startsWith((m.route || '').replace(/\/$/, '')) && (m.route || '').startsWith('/admin/opensplat'));
        if (item?.config) {
          setMenuEngineFromApi(readMenuEngine(item.config));
        }
      })
      .catch(() => {});
  }, [menuEngine]);

  // ★ 修复(2026-08-11)：原 useMemo 同步调用了 async 的 resolveViewer，拿到的 r 是 Promise，
  //   导致 resolved.fromBackend / version / engineType / viewerPath 全部 undefined（绑定引擎形同虚设）。
  //   改为 useEffect + await 异步解析，结果存入 state，渲染区读取真实解析值。
  const [resolvedEngine, setResolvedEngine] = React.useState<{
    usePlaycanvas: boolean;
    resolved: ViewerResolution;
    engineKey: string;
  }>({
    usePlaycanvas: false,
    resolved: { engineType: '', version: 'builtin', fromBackend: false, viewerPath: '' },
    engineKey: '',
  });

  React.useEffect(() => {
    let cancelled = false;
    const eng = menuEngine || menuEngineFromApi;
    (async () => {
      const r: ViewerResolution = await resolveViewer({ menuEngine: eng });
      if (cancelled) return;
      // ★ 修复：引擎 key 字段是 engineType（不是 engineKey），且必须来自 await 后的真实结果
      const key = r.engineType || eng?.engine_key || '';
      // viewer26 / supersplat26 / playcanvas / 任意 iframe 类引擎 → 用 PlaycanvasViewer（操控与官网一致）
      // ★ 2026-08-16 修复：原判断只认包含 '26' 或 'playcanvas' 的 key，导致 engine_key='iframe' / 'supersplat'
      //   等 iframe 类菜单绑定无法切换到 PlaycanvasViewer，实际仍走 Spark，绑定不生效。
      //   resolveViewer 解析出的 engineType 是后端 engine_kind（iframe/spark/threepipe），
      //   viewerPath 为空 = canvas 类引擎（spark/threepipe）→ 走 UniversalGaussianCardV3；
      //   viewerPath 非空 = iframe 类引擎 → 走 PlaycanvasViewer 加载该引擎。
      const usePlaycanvas = !!r.viewerPath && r.engineType !== 'spark' && r.engineType !== 'threepipe';
      setResolvedEngine({ usePlaycanvas, resolved: r, engineKey: key });
    })();
    return () => { cancelled = true; };
  }, [menuEngine, menuEngineFromApi]);

  // ★ 从 localStorage 恢复状态（跨路由切换后保持）
  const cached = useRef<PersistedState | null>(loadPersistedState());

  // ★ v2.53 追踪当前实际运行中的任务 uid（用于 early-stop/cancel 发送正确的 task_id）
  //   精修时 taskId state 是源 uid（如 e4f2440c），但后端注册的进程是 refine_{uid}，
  //   所以 cancel/early-stop 必须发实际的运行 uid，否则后端找不到进程。
  const runningTaskUidRef = useRef<string | null>(null);
  // ★ v2.60 兜底：保留"最后已知运行 uid"。后端重启后前端轮询 404 会触发 TASK_LOST 并清空
  //   runningTaskUidRef，但训练子进程/Docker 容器可能仍在跑。此时 early-stop/cancel 应回退用
  //   lastKnownUidRef 发请求，让后端磁盘/Docker 兜底探测判定真实进程是否还活着（风险点1 修复）。
  const lastKnownUidRef = useRef<string | null>(null);

  const [files, setFiles] = useState<File[]>([]);
  const [device, setDevice] = useState<'cpu' | 'gpu'>(cached.current?.device ?? 'cpu');
  const [taskId, setTaskId] = useState<string | null>(cached.current?.taskId ?? null);
  const [status, setStatus] = useState<'idle' | 'uploading' | 'processing' | 'completed' | 'refining' | 'refined' | 'error' | 'lost' | 'cancelled'>(
    (cached.current?.status as any) ?? 'idle'
  );
  // ★ v1.4：后端重启/任务丢失标记（展示续训遮罩，不清除缓存）
  const [taskLost, setTaskLost] = useState<boolean>(false);
  const [resuming, setResuming] = useState<boolean>(false); // 断点续训进行中
  // ★ v2.26 历史任务列表（用于 idle 状态下选择断点续训）
  const [historyTasks, setHistoryTasks] = useState<any[]>([]);
  const [resumeModalVisible, setResumeModalVisible] = useState(false);
  const [progress, setProgress] = useState(cached.current?.progress ?? 0);
  const [stepInfo, setStepInfo] = useState<string>(cached.current?.stepInfo ?? '');
  // ★ v2.56 后端真实阶段字段（colmap:xxx / opensplat:xxx），驱动进度条阶段判定
  const [phase, setPhase] = useState<string>(cached.current?.phase ?? '');
  // ★ v2.57 任务模式（'train' | 'resume' | 'refine'），从轮询同步，用于进度条判定续训（跳过 COLMAP）
  const [taskMode, setTaskMode] = useState<string>(cached.current?.mode ?? '');
  // ★ 总步数（从后端 total_iters 获取，用于 COLMAP 阶段显示"总计 XXXX 步"）
  const [totalIters, setTotalIters] = useState<number>(cached.current?.totalIters ?? 0);
  // ★ v2.21 阶段分段进度：记录每个阶段的开始时间，用于显示耗时
  const [phaseTimings, setPhaseTimings] = useState<Record<string, number>>(cached.current?.phaseTimings ?? {});
  // ★ v2.23 磁盘周期检查点数量（各阶段可恢复资源）
  const [ckptCount, setCkptCount] = useState<number>(cached.current?.ckptCount ?? 0);
  const [resultUrl, setResultUrl] = useState<string | null>(cached.current?.resultUrl ?? null);
  const [errorMsg, setErrorMsg] = useState<string | null>(cached.current?.errorMsg ?? null);
  const [galleryVisible, setGalleryVisible] = useState(false);

  // 迭代精修状态
  const [refineEnabled, setRefineEnabled] = useState(
    (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('refine') === '1')
      ? true
      : (cached.current?.refineEnabled ?? false)
  );
  // v1.3：从模型列表导入精修时，若后端判定原图不可用，存此状态用于面板告警与禁用开始精修
  const [importedRefineBlock, setImportedRefineBlock] = useState<{ model: string; reason: string } | null>(null);
  const [refineHistory, setRefineHistory] = useState<Array<{ round: number; iters: number; gaussians: number; status?: string; error?: string; progress?: number; startedAt?: string; metrics?: Record<string, number> | null }>>(
    cached.current?.refineHistory ?? []
  );
  const [refineIters, setRefineIters] = useState(cached.current?.refineIters ?? 3000);
  const [refineSsim, setRefineSsim] = useState(cached.current?.refineSsim ?? 0.3);
  // refineFreq 必须是整数（openSplat --refine-every 参数要求 int）
  // 兼容旧缓存：如果缓存值 <= 1.0 说明是旧的浮点比例值（如 0.2），强制修正为 100
  const [refineFreq, setRefineFreq] = useState(() => {
    const val = cached.current?.refineFreq;
    if (val !== undefined && typeof val === 'number' && val <= 1.0) return 100; // 旧缓存修复
    return val ?? 100;
  });
  // 精修检查点保留数量（默认3个，均匀分布；0=不保留中间检查点）
  const [keepCheckpoints, setKeepCheckpoints] = useState(cached.current?.keepCheckpoints ?? 3);

  const galleryLoaded = useRef<Set<string>>(new Set());
  const pollRef = useRef<number | null>(null);
  // ★ v1.4：后端重启探测——连续轮询失败累计，超过阈值判定"任务丢失"（后端已重启）
  const failCountRef = useRef<number>(0);
  const TASK_LOST_THRESHOLD = 3;  // v1.4.1：降低阈值，更快检测后端重启（原5→3） // 约 10s（2s 间隔）内持续 404/失败 → 判定丢失

  // 训练设置
  const [settingsVisible, setSettingsVisible] = useState(false);
  // ★ v2.5 训练设置 Drawer 的活动 Tab（训练设置 / 精修参数）
  //   解决"精修参数抽屉布局"问题：之前精修参数堆在 Drawer 底部，要拉到底才看到。
  //   现在顶部就有 Tabs 切换，避免拉到底部遮挡。
  const [settingsTab, setSettingsTab] = useState<'train' | 'refine'>('train');
  const [numThreads, setNumThreads] = useState(cached.current?.numThreads ?? 4);
  const [maxImageSize, setMaxImageSize] = useState(cached.current?.maxImageSize ?? 2000);
  // ★ v1.7 默认初训步数 7000（用户明确要求），精修仍按 1.5×源步数动态计算
  const [trainIters, setTrainIters] = useState(cached.current?.trainIters ?? 7000);

  // 设备说明
  const [gpuSupported, setGpuSupported] = useState<boolean | null>(cached.current?.gpuSupported ?? null);
  const [gpuInfo, setGpuInfo] = useState(cached.current?.gpuInfo ?? '');

  // AI 智能层
  const [aiEnabled, setAiEnabled] = useState(cached.current?.aiEnabled ?? true);
  const [aiEarlyStop, setAiEarlyStop] = useState(cached.current?.aiEarlyStop ?? true);
  const [aiImageFilter, setAiImageFilter] = useState(cached.current?.aiImageFilter ?? true);
  const [aiParamAdvisor, setAiParamAdvisor] = useState(cached.current?.aiParamAdvisor ?? false);
  const [aiInfo, setAiInfo] = useState<any>(null);

  // ★ 诚实化：实时检测 LLM 是否真的可用（调用后端 /experimental/llm/test 做连通性探测）
  //   仅作真实信号展示，不依赖任何硬编码假设
  //   端点真实返回结构：{ ok:boolean, message:string, results: { aliyun:{ok,model,message}, deepseek:{...} } }
  const [llmStatus, setLlmStatus] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');
  const [llmDetail, setLlmDetail] = useState<string>('');
  const llmCheckedRef = useRef(false);
  React.useEffect(() => {
    if (!settingsVisible || llmCheckedRef.current) return;
    llmCheckedRef.current = true; // 本次会话只探测一次，避免反复打外部 API
    setLlmStatus('checking');
    fetch(buildApiUrl('/api/v1/experimental/llm/test'), {
      method: 'POST',
      body: new URLSearchParams({ provider: 'auto' }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: any) => {
        // results 是 { provider: {ok, model, message} } 字典（非数组）
        const resultsObj: Record<string, any> = data?.results || {};
        const entries = Object.values(resultsObj);
        const anyOk = data?.ok === true || entries.some((x: any) => x.ok);
        const firstFail = entries.find((x: any) => !x.ok);
        // 真实区分三种状态：已接入 / 探测失败 / 未配置（无任何供应商）
        setLlmDetail(
          anyOk
            ? ''
            : firstFail?.message || (entries.length ? '所有模型均不可用' : '未配置任何 LLM 供应商'),
        );
        setLlmStatus(anyOk ? 'ok' : 'fail');
      })
      .catch(() => {
        setLlmDetail('检测接口调用失败');
        setLlmStatus('fail');
      });
  }, [settingsVisible]);
  // ★ AI 筛选提示自动隐藏定时器：收到 aiInfo 后 N 秒自动清空，
  //   避免用户误以为"卡在筛选步骤"而重复点击「开始生成」。
  //   设计要点：
  //   - 筛选是正常信息（蓝色 Tag），不是错误，不应永久占据右侧面板
  //   - 训练继续进行不受影响（后端异步跑 COLMAP + openSplat）
  //   - 8 秒足够用户看清"剔除12张保留126张"，之后淡出让位给进度条
  const aiInfoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 设置 aiInfo 并启动自动隐藏（delayMs 后清空） */
  const setAiInfoAutoHide = (info: any, delayMs = 8000) => {
    if (aiInfoTimerRef.current) clearTimeout(aiInfoTimerRef.current);
    setAiInfo(info);
    // 仅对「图片筛选」类信息做自动隐藏（早停/收敛信息保留到完成）
    if (info && (info.filter_rejected || info.filter_accepted)) {
      aiInfoTimerRef.current = setTimeout(() => {
        setAiInfo((prev: any) => {
          // ★ 只清除筛选字段，保留早停/收敛等更有价值的信息
          if (!prev) return null;
          const { filter_rejected, filter_accepted, ...rest } = prev;
          return Object.keys(rest).length > 0 ? rest : null;
        });
      }, delayMs);
    }
  };

  // v1.3 原生精进参数（精修）
  const [resetAlphaEvery, setResetAlphaEvery] = useState(cached.current?.resetAlphaEvery ?? 30);
  const [splitScreenSize, setSplitScreenSize] = useState(cached.current?.splitScreenSize ?? 0.05);
  const [stopScreenSizeAt, setStopScreenSizeAt] = useState(cached.current?.stopScreenSizeAt ?? 4000);
  // v1.3 原生精进参数（初训）
  const [shDegreeInterval, setShDegreeInterval] = useState(cached.current?.shDegreeInterval ?? 1000);
  const [downscaleFactor, setDownscaleFactor] = useState(cached.current?.downscaleFactor ?? 1);

  // ★ 持久缓存开关：开启时任务状态写入 localStorage（刷新/切菜单后恢复），关闭时不缓存
  const [persistEnabled, setPersistEnabled] = useState<boolean>(() => {
    try { return localStorage.getItem('OS_PERSIST_ON') !== 'false'; } catch { return true; }
  });

  // 示例图片库
  const [exampleImages, setExampleImages] = useState<string[]>(FALLBACK_EXAMPLE_IMAGES);
  // ★ 自动持久化：关键 state 变化时写入 localStorage（受 persistEnabled 开关控制）
  useEffect(() => {
    if (!persistEnabled) return; // ★ 持久缓存关闭时不写入
    savePersistedState({
      status, taskId, progress, stepInfo, resultUrl, errorMsg, device,
      refineEnabled, refineHistory, refineIters, refineSsim, refineFreq,
      numThreads, maxImageSize, trainIters,
      aiEnabled, aiEarlyStop, aiImageFilter, aiParamAdvisor,
      gpuSupported, gpuInfo, keepCheckpoints,
      resetAlphaEvery, splitScreenSize, stopScreenSizeAt, shDegreeInterval, downscaleFactor,
      phaseTimings, ckptCount,
      phase, mode: taskMode, totalIters,
    });
  }, [
    status, taskId, progress, stepInfo, resultUrl, errorMsg, device,
    refineEnabled, refineHistory, refineIters, refineSsim, refineFreq,
    numThreads, maxImageSize, trainIters, keepCheckpoints,
    aiEnabled, aiEarlyStop, aiImageFilter, aiParamAdvisor,
    gpuSupported, gpuInfo, persistEnabled,
    resetAlphaEvery, splitScreenSize, stopScreenSizeAt, shDegreeInterval, downscaleFactor,
  ]);

  // ★ 如果有缓存的进行中任务，恢复轮询（持久缓存开关关闭时不恢复）
  useEffect(() => {
    if (!cached.current) return;
    if (!persistEnabled) { cached.current = null; return; } // ★ 持久缓存关闭，丢弃缓存
    // ★ v2.63 修复 Bug#K：精修进行中(status='refining')刷新后也必须恢复轮询，否则进度卡住/闭环断裂
    if ((cached.current.status === 'processing' || cached.current.status === 'uploading' || cached.current.status === 'refining') && cached.current.taskId) {
      startPolling(cached.current.taskId);
      // ★ v2.63 同步运行 uid：恢复轮询后取消/早停才能发对 uid（runningTaskUidRef 不持久化，刷新后为 null）
      runningTaskUidRef.current = cached.current.taskId;
    }
    cached.current = null; // 只恢复一次
  }, [persistEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

  // 动态拉取示例图片列表（后端 /api/v1/generation/examples 读真实目录）
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(buildApiUrl('/api/v1/generation/examples'), { cache: 'no-store' });
        if (resp.ok) {
          const data = await resp.json();
          if (data?.images?.length) {
            const names = data.images.map((i: any) => i.name);
            if (!cancelled) setExampleImages(names);
            return;
          }
        }
      } catch {
        // 网络错误 → 保持兜底列表
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ★ 跨页签导入精修：模型列表点击「导入精修」→ 自动进入精修模式
  // 设计要点：
  //   - importedModel 非 null 时自动 setRefineEnabled(true) + 设置 resultUrl 预览
  //   - 消费后立即回调 onImportConsumed 清空，避免重复触发
  //   - 不影响正常生成流程（importedModel 为 null 时什么都不做）
  //   - v1.3：若 importedModel.can_refine === false，显示明确警告并禁用"开始精修"
  //   - v1.3 P1-②：导入模型 source_step 未知，按 6000 兜底抬升 refineIters（保证 densify 窗口非空）
  useEffect(() => {
    if (!importedModel) return;
    let url: string = importedModel.result_url || '';
    if (url && url.startsWith('/')) url = buildApiUrl(url);
    if (url) {
      // ★ 关键：先设 status='completed'，再设 resultUrl 和 refineEnabled
      // 确保 refineEnabled && status === 'completed' 条件在同一渲染周期内同时为 true
      setStatus('completed');
      setResultUrl(url);
      setRefineEnabled(true);
      // ★ v2.62 修复 Bug#I：导入精修必须把来源模型 uid 设为精修 source_uid，
      //   否则 startRefine 用错乱的 taskId（上轮 uid 或 null）→ 精修 uid 复用错乱 / 每次生成新任务。
      //   importedModel.uid 带前缀（opensplat_xxx / refine_xxx），与 resultUrl 来源一致。
      setTaskId(importedModel.uid || null);
      const canRefine = importedModel.can_refine !== false; // 缺省视为可精修（兼容老格式）
      if (canRefine) {
        setImportedRefineBlock(null);
        // ★ 使用模型真实 source_step（来自 meta.json）而非训练设置默认值
        // 1) 初训节点显示：源模型实际保存步数（如 4666），不是训练设置默认值（如 7000）
        const realSourceStep = importedModel?.meta?.source_step
          || importedModel?.source_step
          || importedModel?.final_step
          || null;
        if (realSourceStep && realSourceStep > 0) {
          setTrainIters(realSourceStep);
          // 2) 本轮步数兜底：基于真实源步数 1.5 倍（保证 densify 窗口非空）
          const suggestedRefine = Math.ceil(realSourceStep * 1.5);
          if (refineIters < suggestedRefine) {
            setRefineIters(suggestedRefine);
            message.info(`导入精修：源模型 ${realSourceStep} 步，已把本轮步数设为 ${suggestedRefine}（1.5×源步数）`);
          }
        } else {
          // source_step 未知：按 6000 兜底（> 1.5×多数场景 3000~4000）
          if (refineIters < 6000) {
            setRefineIters(6000);
            message.info(`导入精修：已把本轮步数抬到 6000（导入模型源步数未知，兜底保证 densify 窗口非空）`);
          }
        }
        message.success(`已导入模型「${importedModel.name}」进入精修模式`);
      } else {
        const reason = importedModel.refine_reason || '原图/COLMAP 不可用';
        setImportedRefineBlock({ model: importedModel.name, reason });
        message.warning(`已导入模型「${importedModel.name}」，但原图/COLMAP 不可用：${reason}`);
      }
    } else {
      message.warning('该模型无可用预览 URL，无法导入精修');
    }
    onImportConsumed?.();
  }, [importedModel]); // eslint-disable-line react-hooks/exhaustive-deps

  // 从示例图片库选择一张图，作为高斯训练输入加入 files（去重同名）
  const handleExampleClick = async (imageName: string) => {
    try {
      const imagePath = getExampleImageUrl(imageName);
      const response = await fetch(imagePath);
      if (!response.ok) throw new Error('图片加载失败');
      const blob = await response.blob();
      const file = new File([blob], imageName, { type: 'image/png' });
      setFiles((prev) => {
        if (prev.some((f) => f.name === imageName)) return prev;
        return [...prev, file];
      });
      galleryLoaded.current.add(imageName);
      message.success(`已添加示例图：${imageName}`);
      setGalleryVisible(false);
    } catch (err: any) {
      message.error('加载示例图片失败：' + (err?.message || '未知错误'));
    }
  };

  useEffect(() => {
    return () => { if (pollRef.current) window.clearInterval(pollRef.current); };
  }, []);

  // ── 从视频抽帧页一键导入：读取 ?frames=task_id，自动载入抽帧/抠图结果 ──
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tid = params.get('frames');
    if (!tid) return;
    // 抽帧页传入的偏好：type=matted 用抠图图，type=raw 用原图
    let wantMatted = (params.get('type') || '') === 'matted';
    // 用户手动排除的帧集合（抽帧页 excludedIds），回退路径也尊重
    const excludedParam = params.get('excluded');
    const excludedSet = new Set<string>(
      excludedParam ? excludedParam.split(',').map((s) => s.trim()).filter(Boolean) : []
    );
    (async () => {
      try {
        const base = getApiBase();
        // 优先从 localStorage 读取（前端缓存，避免后端重启 task 丢失，且含 dropped/excluded 信息）
        let fr: any[] = [];
        try {
          const cached = localStorage.getItem('vti_to_opensplat');
          if (cached) {
            const p = JSON.parse(cached);
            if (p.taskId === tid && Array.isArray(p.frames)) {
              fr = p.frames;
              // 前端缓存优先带 importType，覆盖 URL 参数
              if (p.importType === 'matted') wantMatted = true;
              else if (p.importType === 'raw') wantMatted = false;
              if (Array.isArray(p.excludedIds)) p.excludedIds.forEach((id: string) => excludedSet.add(id));
            }
          }
        } catch { /* 忽略，回退到后端接口 */ }
        // 回退：从后端接口拉取（后端帧无 dropped 字段，需按 excludedIds 过滤）
        if (fr.length === 0) {
          const resp = await fetch(buildApiUrl(`/api/v1/media/tasks/${tid}`));
          if (!resp.ok) {
            message.error('抽帧任务不存在或已过期（后端已重启），请从视频抽帧页重新送入');
            return;
          }
          const task = await resp.json();
          // 映射后端帧 → 与前端缓存结构一致（补充 matted_url / dropped）
          fr = (task.frames || []).map((f: any) => ({
            name: f.name,
            url: f.url,
            matted_url: f.matted_url || null,
            dropped: !!f.dropped || excludedSet.has(f.name),
            angle_deg: f.angle_deg,
          }));
        }
        // 按偏好选取原图或抠图图；尊重 excludedIds / dropped
        const urls: { url: string; name: string }[] = fr
          .filter((f: any) => !f.dropped && !excludedSet.has(f.name))
          .map((f: any) => {
            const u = wantMatted && f.matted_url ? f.matted_url : f.url;
            if (!u) return null;
            return { url: u.startsWith('http') ? u : `${base}${u}`, name: f.name };
          })
          .filter(Boolean) as { url: string; name: string }[];
        if (urls.length === 0) {
          message.error('该抽帧任务没有可用图片');
          return;
        }
        // 将 URL 转为 File 对象，复用现有上传链路
        const loaded: File[] = [];
        for (const it of urls) {
          try {
            const r = await fetch(it.url);
            const blob = await r.blob();
            const fn = it.name || `frame_${loaded.length}.png`;
            loaded.push(new File([blob], fn, { type: blob.type || 'image/png' }));
          } catch {
            /* 单张失败跳过 */
          }
        }
        if (loaded.length > 0) {
          setFiles(loaded);
          if (loaded.length < 8) {
            message.warning(`导入 ${loaded.length} 张，不足 8 张。高斯生成需 ≥8 张，建议回抽帧页调低模糊阈值或增大角度范围`);
          } else {
            message.success(`已从抽帧任务导入 ${loaded.length} 张（来自 video-imgs）`);
          }
        }
      } catch (e: any) {
        message.error('导入抽帧结果失败：' + (e?.message || '未知错误'));
      }
    })();
  }, []);

  const beforeUpload = (file: File) => {
    setFiles((prev) => [...prev, file]);
    return false;
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  // ★ v2.4 手动早停并保存：调用 /experimental/task/{id}/early-stop
  //   与「取消训练」的本质区别：
  //     取消 → 直接 kill 进程，只能事后扫检查点复制成 final_xxx.ply，**不生成 meta.json**
  //     早停 → 写哨兵文件让训练进程自己优雅收尾，产出标准 <uid>.ply + <uid>.meta.json，
  //            带完整训练上下文（source_work_dir），可直接用于后续精修
  //   注意：早停后**不要**停轮询、不要改 status —— 训练进程还要跑几秒收尾，
  //   让轮询自然收到 completed + RESULT_URL，走正常完成流程。
  const [earlyStopping, setEarlyStopping] = useState(false);
  const earlyStopTraining = async () => {
    // ★ v2.60 与取消统一：优先用实际运行 uid（runningTaskUidRef）；
    //   若为空但 lastKnownUidRef 有值（后端重启触发 TASK_LOST 后），仍用它发请求，
    //   让后端磁盘/Docker 兜底探测判定真实进程是否还在跑（修复"重启后端后早停失效"）。
    const activeUid = runningTaskUidRef.current || lastKnownUidRef.current;
    if (!activeUid) {
      message.warning('当前没有训练中的任务');
      return;
    }
    setEarlyStopping(true);
    try {
      const res = await fetch(buildApiUrl(`/api/v1/experimental/task/${activeUid}/early-stop`), {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      console.log('[EarlyStop] response:', data);
      if (data?.requested) {
        // checkpoint_ready=false 说明还没写过检查点，收尾可能拿不到 PLY，用 warning 提示
        if (data?.checkpoint_ready) {
          message.success(data.message || '早停请求已发出，正在收尾保存模型…', 6);
        } else {
          message.warning(data.message || '早停请求已发出，但尚无检查点，可能无产物', 8);
        }
      } else {
        message.error(data?.message || '早停失败：当前没有运行中的训练进程');
        setEarlyStopping(false);
        return;
      }
      // 保持轮询继续跑，等训练进程自己收尾转 completed
    } catch (err: any) {
      console.error('[EarlyStop] failed:', err);
      message.error(`早停失败: ${err?.message || '未知错误'}`);
    } finally {
      // 收尾通常在下一个 Step 输出时触发（秒级），10s 后恢复按钮可用以便重试
      setTimeout(() => setEarlyStopping(false), 10000);
    }
  };

  // ★ v1.7 取消当前训练：调用后端 /experimental/task/{id}/cancel 终止子进程，
  //   并清理前端状态/轮询。避免"卡死"的训练占用 CPU/GPU。
  const cancelCurrentTraining = async () => {
    // ★ v2.60 修复：先检查是否有正在运行的任务（runningTaskUidRef 是唯一真实来源）
    //   旧版用 `runningTaskUidRef || taskId` 导致：
    //   - 精修完成后 runningTaskUidRef=null，回退到 taskId=初训 uid
    //   - 但初训任务已从 store 清除 → cancel API 返回 cancelled=true 但语义错误
    //   - 更糟的是 HTTP 异常时前端显示「取消未成功」误导用户
    const activeUid = runningTaskUidRef.current || lastKnownUidRef.current;
    if (!activeUid) {
      // 没有运行中的任务 → 直接重置状态，不调后端
      if (typeof stopPolling === 'function') stopPolling();
      setStatus('idle');
      setErrorMsg('');
      setProgress(0);
      setTaskLost(false);
      message.info('当前没有正在运行的训练任务', 3);
      return;
    }
    try {
      const res = await fetch(buildApiUrl(`/api/v1/experimental/task/${activeUid}/cancel`), {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      console.log('[CancelTraining] response:', data);
      // ★ v2.1 优先显示后端返回的详细 message（含 ply_model 生成情况说明）
      if (data?.cancelled) {
        const plyMsg = data?.ply_model
          ? `已生成 ply 模型：${data.ply_model.ply_name}（${data.ply_model.ckpt_step} 步，${data.ply_model.size_mb} MB）`
          : null;
        if (plyMsg) message.success(plyMsg, 6);
        else if (data?.message) message.warning(data.message, 6);
        else message.success(data?.proc_killed
          ? '训练已终止，子进程已清理'
          : '已标记取消（后端无活动进程，可能已结束）');
      } else {
        message.error('取消未成功（接口返回 cancelled=false）');
      }
      // 停止前端轮询
      if (typeof stopPolling === 'function') stopPolling();
      // 重置前端状态到 idle
      setStatus('cancelled');
      setErrorMsg('用户取消训练');
      setProgress(0);
    } catch (err: any) {
      console.error('[CancelTraining] failed:', err);
      message.error(`取消失败: ${err?.message || '未知错误'}`);
    }
  };

  const startGeneration = async () => {
    if (files.length === 0) {
      message.warning('请先上传图片或视频');
      return;
    }
    // 单图无法做 3D 高斯泼溅：需要同物体不同角度的多张图才能重建
    // （COLMAP 需 ≥2 张有视差的图反算相机位姿，单图无匹配对必然失败）
    if (files.length === 1 && files[0].type.startsWith('image')) {
      message.warning(
        '单张图片无法生成 3D 高斯泼溅。请上传同物体不同角度的多张图片（建议 8~30 张）或一段环绕拍摄的视频。'
      );
      return;
    }
    // 高斯生成需 ≥8 张不同视角图（来自 video-imgs 抽帧导入时也遵循此要求）
    const imageCount = files.filter(f => f.type.startsWith('image')).length;
    if (imageCount > 0 && imageCount < 8) {
      message.warning(
        `当前仅 ${imageCount} 张图片。高斯生成需上传 ≥8 张照片（建议 8~30 张），图片越多视角越全，重建质量越高。`
      );
      return;
    }
    setStatus('uploading');
    setErrorMsg(null);
    setResultUrl(null);
    setProgress(8);

    const form = new FormData();
    files.forEach((f) => form.append('files', f));
    form.append('device', device);
    form.append('num_threads', String(numThreads));
    form.append('max_image_size', String(maxImageSize));
    form.append('iters', String(trainIters));
    // AI 智能层开关（引擎无关）
    form.append('ai_enabled', String(aiEnabled));
    form.append('ai_early_stop', String(aiEarlyStop));
    form.append('ai_image_filter', String(aiImageFilter));
    form.append('ai_param_advisor', String(aiParamAdvisor));
    // v1.3 原生精进参数（初训）
    form.append('sh_degree_interval', String(shDegreeInterval));
    form.append('downscale_factor', String(downscaleFactor));
    // ★ 清空上一次的 AI 筛选提示 + 清理自动隐藏定时器
    if (aiInfoTimerRef.current) clearTimeout(aiInfoTimerRef.current);
    setAiInfo(null);

    const url = buildApiUrl('/api/v1/generation/opensplat');
    try {
      const resp = await fetch(url, { method: 'POST', body: form });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt || `HTTP ${resp.status}`);
      }
      const data = await resp.json();
      setTaskId(data.uid || data.task_id || null);
      // 记录后端 GPU 检测结果，供设置面板展示
      if (typeof data.gpu_available === 'boolean') setGpuSupported(data.gpu_available);
      if (data.gpu_info) setGpuInfo(data.gpu_info);
      if (data.device) setDevice(data.device);
      setStatus('processing');
      setProgress(5);
      setStepInfo('');   // ★ 重置步数信息（新训练从零开始）
      setTotalIters(0);  // ★ 重置总步数（等轮询获取）
      // ★ v2.21 记录阶段开始时间
      setPhaseTimings({ overall: Date.now(), colmap_feature: Date.now() });
      startPolling(data.uid || data.task_id);
      // ★ v2.22 进入训练任务 → 跨页签通知「模型日志」启动自动刷新（1s 高频）
      onTrainingStart?.();
    } catch (err: any) {
      setStatus('error');
      setErrorMsg(err?.message || '提交失败');
    }
  };

  // 精修轮询：支持区分"正常训练完成"和"精修完成"
  // 任务类型判断：统一以前端后端返回的 task_type 为准（'refine' | 'train'），
  // 不再依赖调用方手动传入 isRefine 布尔，避免两类任务逻辑错位。
  const startPolling = (uid?: string) => {
    if (!uid) return;
    runningTaskUidRef.current = uid; // ★ v2.53 记录实际运行 uid
    lastKnownUidRef.current = uid;   // ★ v2.60 兜底：保留最后已知运行 uid
    pollRef.current = window.setInterval(async () => {
      try {
        const resp = await fetch(buildApiUrl(`/api/v1/experimental/task/${uid}`));
        // ★ v1.4：404 / 非 2xx → 累计失败次数（后端可能已重启，内存任务丢失）
        if (!resp.ok) {
          failCountRef.current += 1;
          if (failCountRef.current >= TASK_LOST_THRESHOLD) {
            if (pollRef.current) window.clearInterval(pollRef.current);
            failCountRef.current = 0;
            // ★ v2.60：TASK_LOST 只清 runningTaskUidRef（停止轮询），保留 lastKnownUidRef
            //   以便后端重启后用户仍可对"仍在跑的真实进程"执行早停/取消（磁盘/Docker 兜底）。
            runningTaskUidRef.current = null; // ★ v2.53 轮询结束
            setTaskLost(true);
            setStatus('lost');
            message.error('训练任务已失效（可能后端服务重启）。可点击「断点续训」从最近检查点继续。');
          }
          return;
        }
        // 成功响应：清零失败计数
        failCountRef.current = 0;
        const data = await resp.json();

        // ★ v1.4.1：后端返回 resumable = 内存无任务但磁盘有检查点（后端重启场景）
        //   立即停止轮询 + 显示续训按钮，不需要等 5 次失败
        if (data?.status === 'resumable') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          // ★ 关键修复：把断链任务的 uid 锁回 taskId state，
          //   否则后续 resumeTraining 里 `if (!taskId) return` 会静默失败（按钮点了没反应）
          setTaskId(uid);
          setTaskLost(true);
          setStatus('lost');
          // 用检查点进度更新进度条，让用户看到已训练到哪
          const ckptPct = Number(data.progress) || 0;
          if (ckptPct > 0) setProgress((prev) => Math.max(prev, ckptPct));
          if (data.step_info) setStepInfo(data.step_info);
          message.warning(`训练任务中断（可能后端重启），已训练至 ${data.step_info || data.checkpoint_step || '?'}。可点击「断点续训」继续。`);
          return;
        }

        // ★ 权威判断：后端 task_type 字段决定是初训还是精修
        const isRefine = data?.task_type === 'refine';
        // 仅供精修调试日志：后端原始 progress 字段（不再用于面板权威值，避免 round/floor 漂移）
        const backendRawProgress = data?.progress ?? data?.percent ?? 0;
        // v1.3.1：进度条权威值 = max(后端 progress, step_info 的 X/Y 比率)
        //   后端 PROGRESS 解析现已修复（v1.3.1 子串匹配）；但为防任何陈旧，
        //   直接从 step_info 算 step/total 比率，永远与日志 PROGRESS=...step=X/Y 对得上。
        const stepInfoStr = data?.step_info || '';
        const stepMatch = stepInfoStr.match(/(\d+)\/(\d+)/);
        let stepPct = 0;
        let rawStepCur = 0;
        let rawStepTot = 0;
        if (stepMatch) {
          rawStepCur = Number(stepMatch[1]);
          rawStepTot = Number(stepMatch[2]);
          if (rawStepTot > 0) stepPct = Math.floor((rawStepCur * 100) / rawStepTot);
        }
        // ★ v2.60 精修模式：用本轮相对进度（而非累积总步数）
        //   后端 step_info 返回的是绝对步数（含初训+续训），精修需转为"本轮跑了多少"
        // ★ v3.1：进度取「step_info 的 floor 比率」为单一真源，与列表/日志抽屉严格对齐。
        //   原先的 max(numP, stepPct) 会在跨过半步时让后端 round 与前端 floor 各显示 1%，出现「列表 42% / 抽屉 41%」。
        let authoritativePct: number;
        let displayStepInfo: string = stepInfoStr;
        if (isRefine && stepMatch && rawStepTot > 0 && refineIters > 0) {
          // 精修模式：计算本轮相对进度
          // sourceStep = 初训或上轮的 EFFECTIVE_N（精修起始基准步数）
          const prevLast = refineHistory[refineHistory.length - 1];
          const lastEffectiveN = (prevLast && prevLast.metrics && prevLast.metrics.EFFECTIVE_N) || 0;
          const sourceStep = lastEffectiveN || trainIters; // 基准步数
          const relativeCur = Math.max(0, rawStepCur - sourceStep); // 本轮已跑步数
          const relativeTot = Math.max(refineIters, relativeCur + 1); // 本轮目标 = 用户输入的 refineIters
          const refinePct = relativeTot > 0 ? Math.min(100, Math.floor((relativeCur * 100) / relativeTot)) : 0;
          authoritativePct = refinePct; // 精修同样以 step 比率 floor 为准
          // 显示格式："4667/7000"（本轮相对）而非 "4667/11666"（累积）
          displayStepInfo = `${relativeCur.toLocaleString()}/${relativeTot.toLocaleString()}`;
        } else {
          // 初训：单一真源 = step_info 比率（floor），与日志抽屉完全一致；
        //   不再与后端 numP 取 max，避免后端 round 与前端 floor 出现 1% 漂移。
          authoritativePct = stepPct;
        }
        // ★ v1.7 进度条直接用权威值覆盖（不再用 Math.max(prev, ...) 防止 cached 旧值卡住）
        //   之前用 Math.max 会导致前端从缓存恢复 5% 后卡死，真实进度 17% 显示不出来
        if (authoritativePct > 0) setProgress(authoritativePct);
        if (displayStepInfo) setStepInfo(displayStepInfo);
        // ★ v2.56 同步后端真实阶段字段（colmap:xxx / opensplat:xxx），驱动进度条阶段判定
        if (data?.phase) setPhase(data.phase);
        // ★ v2.57 同步任务模式（train/resume/refine），驱动续训进度条跳过 COLMAP 阶段判定
        if (data?.mode) setTaskMode(data.mode);
        // ★ 同步总步数（后端 _tail_opensplat_progress 返回 total_iters）
        if (data?.total_iters) setTotalIters(Number(data.total_iters));
        // ★ v2.23 同步磁盘已落盘周期检查点数量（各阶段可恢复资源）
        if (typeof data?.ckpt_count === 'number') setCkptCount(data.ckpt_count);
        if (data?.ai) setAiInfoAutoHide(data.ai);   // ★ AI 筛选信息自动隐藏（8s后淡出）

        // ★ v2.21 阶段时间追踪：根据 progress 范围推断当前阶段并记录开始时间
        const pct = authoritativePct;
        setPhaseTimings(prev => {
          const next = { ...prev };
          // COLMAP feature_extractor: 5~11%
          if (pct >= 5 && pct < 12 && !next.colmap_feature) next.colmap_feature = Date.now();
          // COLMAP exhaustive_matcher: 12~19%
          if (pct >= 12 && pct < 20 && !next.colmap_matcher) next.colmap_matcher = Date.now();
          // COLMAP mapper: 20~24%
          if (pct >= 20 && pct < 25 && !next.colmap_mapper) next.colmap_mapper = Date.now();
          // openSplat 训练: >=25%（首次出现 step_info 时）
          if (pct >= 25 && stepInfoStr && !next.opensplat) next.opensplat = Date.now();
          return next;
        });

        // ★ 精修模式：实时同步 progress + step_info + 预估时间到历史记录最后一条
        if (isRefine) {
          setRefineHistory((prev) => prev.length > 0 ? [
            ...prev.slice(0, -1),
            { ...prev[prev.length - 1], progress: Math.min(100, Math.max(0, authoritativePct)), stepInfo: displayStepInfo }
          ] : prev);
          // 调试日志：确认轮询数据正确（生产环境可移除）
          console.log('[RefinePoll] progress=', backendRawProgress, 'stepInfo=', displayStepInfo, 'full=', JSON.stringify(data).slice(0, 200));
        }

        if (data?.status === 'completed' || data?.state === 'completed') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          runningTaskUidRef.current = null; // ★ v2.53 轮询结束，清除运行 uid
          let url: string = data.result_url || data.model_url || data.ply_url || '';
          if (url && url.startsWith('/')) url = buildApiUrl(url);
          setResultUrl(url || null);

          // ★ v2.60 修复：完成后同步 taskId 为当前任务的 uid（后端返回的 task_id 或 uid）
          //   旧版不更新 → 精修完成后 taskId 仍为初训 uid → cancel/断点续训用错 key
          const finalUid = data?.task_id || data?.uid || uid;
          if (finalUid) setTaskId(finalUid);

          if (isRefine) {
            // ★ 精修成功：更新历史最后一条记录为完成状态（v1.3：展示真实指标，不再用假高斯数）
            setStatus('refined'); setProgress(100);
            const refineMetrics: Record<string, number> | null =
              (data?.metrics && typeof data.metrics === 'object') ? data.metrics : null;
            setRefineHistory((prev) => prev.length > 0
              ? [...prev.slice(0, -1), { ...prev[prev.length - 1], status: 'done', gaussians: 0, metrics: refineMetrics }]
              : prev
            );
            // v1.3 P1-② 迭代节奏：本轮完成后，自动把下一轮步数抬到 ≥ 1.5×本轮有效总步数
            //   densify 窗口 = (refine_iters - source_step)/2，source_step=上轮 effective 步数
            //   → 下一轮若继续用旧步数，窗口可能再次为负；自动抬升确保"每轮都真实加细节"
            const effN = refineMetrics?.EFFECTIVE_N || 0;
            if (effN > 0) {
              const nextRecommend = Math.min(Math.ceil(effN * 1.5), 20000); // 上限对齐滑块 max
              if (refineIters < nextRecommend) {
                setRefineIters(nextRecommend);
                message.info(`下一轮精修步数已自动抬到 ${nextRecommend.toLocaleString()}（本轮有效总步数 ${effN.toLocaleString()}，建议 ≥ 1.5×）`);
              }
            }
            // v1.3 P1-① SSIM 门禁展示：若指标里有 SSIM before/after，优先展示
            const ssimB = refineMetrics?.SSIM_BEFORE;
            const ssimA = refineMetrics?.SSIM_AFTER;
            const improved = refineMetrics?.IMPROVED;
            if (ssimB != null && ssimA != null) {
              message.success(
                Boolean(improved)
                  ? `精修完成！SSIM ${ssimB.toFixed(3)} → ${ssimA.toFixed(3)} ▲（已提升）`
                  : `精修完成！SSIM ${ssimB.toFixed(3)} → ${ssimA.toFixed(3)}（未提升，仅微调）`
              );
            } else if (refineMetrics && (refineMetrics.OUTPUT_GAUSS || 0) > (refineMetrics.SOURCE_GAUSS || 0)) {
              message.success(`精修完成！高斯 ${(refineMetrics.SOURCE_GAUSS || 0).toLocaleString()} → ${(refineMetrics.OUTPUT_GAUSS || 0).toLocaleString()}`);
            } else {
              message.success('精修完成！模型已更新（本轮未新增高斯，仅微调）');
            }
          } else {
            setStatus('completed'); setProgress(100);
            // ★ v2.21 训练完成：记录最终阶段时间
            setPhaseTimings(prev => ({ ...prev, completed: Date.now() }));
          }
          // ★ 通知父级 Tabs 切换到模型列表页签（预览结果）
          onTrainingComplete?.(url || null, isRefine);
        } else if (data?.status === 'failed' || data?.state === 'failed') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          runningTaskUidRef.current = null; // ★ v2.63 修复 Bug#H：失败后必须清运行 uid，否则后续取消/早停发错 uid
          const errMsg = data?.error || '生成失败';
          setErrorMsg(errMsg);

          if (isRefine) {
            // ★ 精修失败：移除历史中最后一条虚假的"进行中"记录（或标记为失败）
            setStatus('error');
            setRefineHistory((prev) => prev.length > 0
              ? [...prev.slice(0, -1), { ...prev[prev.length - 1], status: 'fail', error: errMsg }]
              : prev
            );
            // ★ v2.7 用户反馈"精修失败提示框太多重复"。不再用 message.error（顶部横幅），
            //   统一在进度条卡片内的 Alert 中显示错误（用户希望只保留这一处）。
          } else {
            setStatus('error');
            // ★ v2.21 训练失败：记录失败时间
            setPhaseTimings(prev => ({ ...prev, failed: Date.now() }));
          }
        }
      } catch { /* 轮询容错 */ }
    }, 2000);
  };

  // ★ 停止轮询（修复 TS2304 stopPolling 未定义 + 取消训练后轮询泄漏）
  const stopPolling = () => {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    failCountRef.current = 0;
  };

  const resetAll = () => {
    if (pollRef.current) window.clearInterval(pollRef.current);
    runningTaskUidRef.current = null; // ★ v2.53 重置运行 uid
    setFiles([]); setTaskId(null); setStatus('idle'); setProgress(0);
    setResultUrl(null); setErrorMsg(null);
    setStepInfo(''); setTotalIters(0);   // ★ 重置步数和总步数
    setRefineEnabled(false);
    setRefineHistory([]);
    setImportedRefineBlock(null); // ★ 修复：重置时清除"导入精修被拦截"状态，避免误禁后续正常训练的精修
    setTaskLost(false);           // ★ v1.4：重置同时清丢失标记
    clearPersistedState(); // ★ 清除持久化缓存
  };

  // ★ v1.4：后端重启后「断点续训」——调用后端 /experimental/task/{uid}/resume
  //   后端从磁盘最近检查点（models/opensplat/_checkpoints/opensplat_<uid>_<step>.ply）
  //   以 opensplat --resume 模式重新启动训练进程，从断点继续优化。
  const resumeTraining = async (uidOverride?: string) => {
    // ★ v2.63 修复 Bug#J：续训基于「源训练 work_dir」，精修产物(refine_xxx)无可续训 COLMAP。
    //   传入 refine_ 前缀 uid 时必须去前缀，否则后端 store_uid=opensplat_refine_xxx 磁盘找不到 → 续训失败。
    const tid = (uidOverride || taskId || '').replace(/^refine_/, '') || undefined;
    if (!tid) { message.warning('没有可续训的任务ID（精修产物不可续训，请重新训练源场景）'); return; }
    setResuming(true);
    try {
      const resp = await fetch(buildApiUrl(`/api/v1/experimental/task/${tid}/resume`), { method: 'POST' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        message.error(`续训启动失败：${data?.detail || data?.message || resp.status}`);
        return;
      }
      if (data?.status === 'no_checkpoint') {
        message.warning('磁盘无训练检查点，无法断点续训，请重新提交生成任务');
        setTaskLost(true); // 保持丢失提示，引导用户重置
        return;
      }
      // 续训已启动（或任务仍在内存中）：恢复轮询
      // ★ 关键修复：后端返回 task_id 带前缀(如 opensplat_xxx)，
      //   必须用此值更新 taskId，否则轮询 key 断链导致 TASK_LOST
      const resolvedTaskId = data?.task_id || tid;
      setTaskId(resolvedTaskId);
      setTaskLost(false);
      setStatus('processing');
      setTaskMode('resume'); // ★ v2.57 立即可用续训标记，避免首屏进度条误判 COLMAP 阶段
      // ★ v2.62 修复 Bug#G：续训进程在后端注册为 opensplat_{uid}，取消/早停必须发实际运行 uid。
      //   必须同步 runningTaskUidRef，否则续训中取消/早停会发错 uid（初训 uid 或 null）而失败。
      runningTaskUidRef.current = resolvedTaskId;
      failCountRef.current = 0;
      if (data?.resumed_from) {
        message.success(`已从检查点 ${data.resumed_from} 断点续训（step ${data.resumed_step ?? '?'})`);
      } else {
        message.success('已在续训中');
      }
      startPolling(resolvedTaskId); // ★ 用带前缀的 uid 轮询，与 store key 一致
    } catch (err: any) {
      message.error(`续训请求异常：${err?.message || err}`);
    } finally {
      setResuming(false);
    }
  };

  // ★ v2.26 idle 状态下弹出历史任务选择器，让用户选一个进行断点续训
  // ★ v2.28 使用专用 /resume-resources API，返回每个任务的阶段/大小/百分比/时间戳
  // ★ v2.32 传 include_blocked=true：连可抢救(mapper失败)任务也返回，避免用户看不到抢救入口
  const showResumeSelector = async () => {
    try {
      // 使用专用续训资源详情 API（返回阶段/大小/百分比/时间戳）
      const resp = await fetch(buildApiUrl('/api/v1/experimental/opensplat/resume-resources?include_blocked=true&limit=30'));
      const data = await resp.json().catch(() => ({ tasks: [] }));
      const items = data?.tasks ?? [];
      if (items.length === 0) {
        message.info('暂无可续训的历史任务（需要之前训练过且有检查点/COLMAP 资源的任务）');
        return;
      }
      // ★ v2.32：区分"可续训"和"仅可抢救"，给用户明确引导
      const resumableItems = items.filter((it: any) => it.resumable);
      const recoverableItems = items.filter((it: any) => !it.resumable && it.recoverable);
      if (resumableItems.length === 0 && recoverableItems.length > 0) {
        // 没有真可续训的，但有可抢救的 → 引导去「🔄 续训资源」页签
        Modal.info({
          title: '暂无直接可续训任务',
          width: 480,
          content: (
            <div style={{ paddingTop: 8, fontSize: 13, lineHeight: 1.8 }}>
              <p>有 <strong style={{ color: '#b8860b' }}>{recoverableItems.length} 个可抢救任务</strong>（mapper 失败但 database.db 有效），</p>
              <p>请前往 <strong>「模型列表 → 🔄 续训资源」页签</strong> 点「仅重跑 mapper」补齐后即可续训。</p>
            </div>
          ),
          okText: '知道了',
        });
        return;
      }
      setHistoryTasks(resumableItems); // 续存选择器只放真能启动训练的
      setResumeModalVisible(true);
    } catch (err: any) {
      message.error(`获取可续训任务列表失败：${err?.message || err}`);
    }
  };

  // ★ 持久缓存开关切换
  const togglePersist = (next: boolean) => {
    setPersistEnabled(next);
    try {
      if (next) {
        localStorage.setItem('OS_PERSIST_ON', 'true');
      } else {
        localStorage.setItem('OS_PERSIST_ON', 'false');
        clearPersistedState(); // ★ 关闭时立即清掉已有缓存，保持干净
      }
    } catch { /* ignore */ }
  };

  // ★ v2.12 计算有效精修轮数：排除末尾连续的失败记录（失败可重试复用，不占名额）
  const getEffectiveRefineCount = (history: any[]) => {
    let count = 0;
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].status === 'fail') continue; // 尾部连续 fail 不计数
      count++;
    }
    return count;
  };

  // ★ 迭代精修：基于当前已完成的 PLY 模型续训练（--resume）
  // 后端 /api/v1/generation/refine 接收 ply_url + 精修参数，返回新 task_uid
  const startRefine = async () => {
    if (!resultUrl) { message.warning('没有可精修的模型产物'); return; }
    // ★ v2.12 上限检查：排除末尾连续的失败轮次（可复用，不占名额）
    const effectiveCount = getEffectiveRefineCount(refineHistory);
    if (effectiveCount >= REFINE_MAX_ROUNDS) { message.warning(`已达上限 ${REFINE_MAX_ROUNDS} 轮`); return; }
    // v1.3：导入精修时若原图不可用，直接拦截（防御性，避免依赖 UI 禁用）
    if (importedRefineBlock) {
      message.error(`该模型原图/COLMAP 不可用，无法精修：${importedRefineBlock.reason}`);
      return;
    }

    // ★ v2.50 自动抬升精修步数到源步数：
    //   若本轮精修步数 < 源步数（初训 trainIters 或上轮 EFFECTIVE_N），
    //   自动抬升到源步数（至少续满源步数，densify 窗口非空）。
    //   不再显示警告让用户手动改——用户明确要求"7000 初训先续满再说"。
    const prevLast = refineHistory[refineHistory.length - 1];
    const lastEffectiveN = (prevLast && prevLast.metrics && prevLast.metrics.EFFECTIVE_N) || 0;
    const sourceStep = lastEffectiveN || trainIters;
    let effectiveIters = refineIters;
    if (effectiveIters < sourceStep) {
      effectiveIters = sourceStep;
      setRefineIters(effectiveIters);
      message.info(`精修步数已自动抬到 ${sourceStep.toLocaleString()}（≥ 源步数，先续满再增量）`);
    }

    // ★ v2.11 失败轮数复用：若上一条精修历史是「失败」，重试时复用同一轮号，
    //   而不是累加成 round+1（用户反馈"失败不应增加轮数，应可重试同一轮"）。
    const isRetryFail = !!(prevLast && prevLast.status === 'fail');
    const round = isRetryFail ? prevLast.round : refineHistory.length + 1;
    setStatus('refining');
    setErrorMsg(null);

    try {
      const base = getApiBase();
      // 提取 resultUrl 的相对路径部分传给后端（后端用 --resume 加载 PLY）
      // resultUrl 可能是完整 URL (http://host:port/static-models/...) 或相对路径 (/static-models/...)
      let plyPath = resultUrl;
      if (plyPath.startsWith(base)) plyPath = plyPath.slice(base.length);
      if (plyPath.startsWith('/')) plyPath = plyPath.slice(1);
      const resp = await fetch(buildApiUrl('/api/v1/generation/opensplat/refine'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ply_path: plyPath,
          // ★ v2.49 同一源 PLY 精修复用 uid：把产生当前 PLY 的源任务 uid 传给后端，
          //   后端据此推导稳定精修 uid（refine_{source_uid}），多次精修复用同一任务记录。
          // ★ v2.63 修复 Bug#E：taskId 在精修完成后已被设为 refine_xxx（L919），
          //   若直接传会生成 refine_refine_xxx（双前缀），闭环精修断裂且与导入精修命名不一致。
          //   必须去掉已存在的 refine_ 前缀，保证 source_uid 始终是「源训练 uid」（opensplat_xxx 或 refine_xxx 去前缀）。
          source_uid: (taskId || '').replace(/^refine_/, '') || undefined,
          iters: effectiveIters,
          ssim_weight: refineSsim,
          split_freq: Math.round(Number(refineFreq) || 100), // 强制 int，避免浮点序列化 '100.0'
          device,
          num_threads: numThreads,
          keep_checkpoints: Math.max(0, Number(keepCheckpoints) || 3),
          // v1.3 原生精进参数（精修）：清 floater + 破大块糊斑 → 更清晰
          reset_alpha_every: Math.max(1, Number(resetAlphaEvery) || 30),
          split_screen_size: Number(splitScreenSize) || 0.05,
          stop_screen_size_at: Math.max(500, Number(stopScreenSizeAt) || 4000),
          // v1.3 商业级补齐：精修也传 max_image_size（COLMAP 重建分辨率一致）+ AI 开关（与训练设置一致）
          max_image_size: Math.max(512, Number(maxImageSize) || 2000),
          ai_enabled: aiEnabled,
          ai_early_stop: aiEarlyStop,
          ai_image_filter: aiImageFilter,
          // P1-① SSIM 质量门禁（开=精修后对比源/精修同视角 SSIM，CPU 大模型可后续关）
          ssim_gate: true,
        }),
      });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(txt || `HTTP ${resp.status}`);
      }
      const data = await resp.json();
      const refineUid = data.uid || data.task_id;
      if (refineUid) {
        setProgress(5); // ★ 重置进度，避免沿用上一次完成的 100% 造成闪烁
        startPolling(refineUid); // ★ 轮询内部按后端 task_type 自动识别精修任务
        // ★ v2.62 修复 Bug#F：精修进程在后端注册为 refine_{uid}，取消/早停必须发实际运行 uid。
        //   必须同步 runningTaskUidRef，否则精修中取消/早停会发错 uid（初训 uid 或 null）而失败。
        runningTaskUidRef.current = refineUid;
        // ★ v2.22 导入精修进入训练 → 跨页签通知「模型日志」启动自动刷新（1s 高频）
        onTrainingStart?.();
      }

      // 添加一条"进行中"记录到历史（status='running' 表示正在训练）
      // ★ v2.11 失败轮数复用：重试时替换上一条 fail 记录（复用同一轮号），否则追加新轮
      // ★ v2.50 iters 存 effectiveIters（自动抬升后的值），精修历史可展示目标步数
      setRefineHistory((prev) => isRetryFail
        ? [...prev.slice(0, -1), { round, iters: effectiveIters, gaussians: 0, status: 'running', progress: 0, startedAt: new Date().toISOString() }]
        : [...prev, { round, iters: effectiveIters, gaussians: 0, status: 'running', progress: 0, startedAt: new Date().toISOString() }]
      );
    } catch (err: any) {
      setStatus('error'); // 真实失败，显示错误而非假装 completed
      const errMsg = err?.message || '精修提交失败';
      setErrorMsg(errMsg);
      // ★ v2.9 用户反馈："失败就不要增加轮数，应该可以重试同一轮"
      //   修复：fetch 异常时把刚 push 的 'running' entry 标记为 'fail'，
      //   让用户重试时 round 不变（不会变成 round+1）。
      setRefineHistory((prev) => prev.length > 0
        ? [...prev.slice(0, -1), { ...prev[prev.length - 1], status: 'fail', error: errMsg }]
        : prev
      );
    }
  };

  const stepClass = (s: number) => {
    if (s === 1 && (status === 'idle')) return 'os-step';
    if (s === 1 && (status !== 'idle')) return 'os-step done';
    // 步骤②：训练中=active(蓝)，训练完成/精修中/精修完成=done(绿)
    if (s === 2 && status === 'processing') return 'os-step active';
    if (s === 2 && (status === 'completed' || status === 'refining' || status === 'refined')) return 'os-step done';
    // 步骤③：有结果预览时=done
    if (s === 3 && (status === 'completed' || status === 'refining' || status === 'refined') && resultUrl) return 'os-step done';
    // 第④步：训练完成并已（或正在）精修时高亮（紫色脉冲）
    // refineEnabled=true 表示已进入精修模式（含导入精修），立即高亮
    if (s === 4 && refineEnabled && (status === 'completed' || status === 'refining' || status === 'refined')) return 'os-step active refine';
    if (s === 4 && status === 'refined') return 'os-step done refine';
    return 'os-step';
  };

  return (
    <div className="os-page">
      <div className="os-steps">
        <div className={stepClass(1)}>① 上传输入</div>
        <div className={stepClass(2)}>② 高斯训练 {device.toUpperCase()}</div>
        <div className={stepClass(3)}>③ 预览结果</div>
        <div className={stepClass(4)}>④ 迭代精修</div>
      </div>

      <div className="os-grid">
        {/* 左侧面板：根据模式动态切换 —— 正常模式=上传输入，精修模式=精修控制 */}
        {refineEnabled && (status === 'completed' || status === 'refining' || status === 'refined' || status === 'error') ? (
          /* ========== 精修模式：左侧显示精修控制面板 ========== */
          <Card
            className="os-card"
            title={
              <span>
                <ThunderboltOutlined style={{ color: '#6366f1', marginRight: 8 }} />
                迭代精修控制
              </span>
            }
            extra={
              <Button
                size="small"
                icon={<SettingOutlined />}
                onClick={() => setSettingsVisible(true)}
              >
                精修参数
              </Button>
            }
          >
            {/* 精修状态概览 */}
            <div className="os-refine-bar" style={{ marginTop: 0 }}>
              <div className="os-refine-head">
                <span className="os-refine-title">⚡ 迭代精修</span>
                <span className="os-refine-badge">第 {getEffectiveRefineCount(refineHistory) + 1} 轮 / 上限 {REFINE_MAX_ROUNDS}</span>
              </div>

              {/* 精修参数快速预览（只读） */}
              <div className="os-refine-params">
                <div>
                  <div className="os-refine-plabel">本轮迭代</div>
                  <div className="os-refine-pval">{refineIters.toLocaleString()} 步</div>
                </div>
                <div className="os-refine-divider" />
                <div>
                  <div className="os-refine-plabel">精修强度</div>
                  <div style={{ fontWeight: 600, fontSize: 13, color: '#6d28d9' }}>⚡ 标准</div>
                </div>
                <div className="os-refine-divider" />
                <div>
                  <div className="os-refine-plabel">设备</div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}><CloudServerOutlined /> {device.toUpperCase()}</div>
                </div>
              </div>

              {/* v1.3：导入精修时若原图/COLMAP 不可用，强提示并禁用开始精修 */}
              {importedRefineBlock && (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginBottom: 10 }}
                  message={`导入的模型「${importedRefineBlock.model}」原图/COLMAP 不可用`}
                  description={`原因：${importedRefineBlock.reason}。开始精修已禁用。请回到「生成」页签重新训练该场景，确保 v1.3 后的模型（原图/COLMAP 已保留）才能精修。`}
                />
              )}

              {/* ★ v2.50 densify 告警已移除：精修步数 < 源步数时自动抬升到源步数（startRefine 内），
                  不再显示警告让用户手动改。用户明确要求"7000 初训先续满再说"。 */}

              {/* 精修操作按钮（运行中时隐藏，由时间线下方状态条替代） */}
              {!refineHistory.some((h) => h.status === 'running') && (
              <div className="os-refine-actions">
                {/* ★ v2.11 用户反馈"精修失败提示框太多重复"：移除上方红色 Alert 大框，
                    错误信息保留在下方精修历史时间线的红色 ✕ 状态里（清晰可见），
                    按钮文字已随 status==='error' 变为「🔄 重试精修」，无需重复横幅。 */}
                <Button
                  type={status === 'error' ? 'default' : 'primary'}
                  size="large"
                  icon={<ThunderboltOutlined />}
                  loading={status === 'refining'}
                  disabled={getEffectiveRefineCount(refineHistory) >= REFINE_MAX_ROUNDS || !!importedRefineBlock}
                  onClick={startRefine}
                  style={{
                    flex: 1, height: 44, fontSize: 15,
                    ...(status === 'error' ? { borderColor: '#ff4d4f', color: '#ff4d4f', background: '#fff0f6' } : {}),
                  }}
                >
                  {importedRefineBlock ? '🚫 原图不可用' : status === 'error' ? '🔄 重试精修' : '⚡ 开始精修'}
                </Button>
              </div>
              )}
            </div>

              {/* ★ v2.63 运行中训练详情子卡片（保留：已用时间/当前步数等） */}
              {refineHistory.some((h) => h.status === 'running') && (() => {
                const h = refineHistory.find((x) => x.status === 'running')!;
                let elapsedStr = '';
                let etaStr = '';
                let elapsedSec = 0;
                if (h.startedAt) {
                  elapsedSec = (Date.now() - new Date(h.startedAt).getTime()) / 1000;
                  if (elapsedSec < 60) elapsedStr = `${Math.floor(elapsedSec)}s`;
                  else if (elapsedSec < 3600) elapsedStr = `${Math.floor(elapsedSec / 60)}:${String(Math.floor(elapsedSec % 60)).padStart(2, '0')}`;
                  else elapsedStr = `${Math.floor(elapsedSec / 3600)}:${String(Math.floor((elapsedSec % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(elapsedSec % 60)).padStart(2, '0')}`;
                  const stepInfoStr = (h as any).stepInfo || '';
                  const sm = stepInfoStr.match(/(\d+)\/(\d+)/);
                  if (sm && h.iters > 0) {
                    const curStep = Number(sm[1]) || 0;
                    const remainSteps = Math.max(0, h.iters - curStep);
                    if (remainSteps > 0 && curStep > 100 && elapsedSec > 10) {
                      const stepRate = curStep / elapsedSec;
                      const etaSec = remainSteps / stepRate;
                      if (etaSec < 60) etaStr = `剩${Math.ceil(etaSec)}s`;
                      else if (etaSec < 3600) etaStr = `剩${Math.ceil(etaSec / 60)}min`;
                      else etaStr = `剩${(etaSec / 3600).toFixed(1)}h`;
                    } else if (remainSteps <= 0) {
                      etaStr = '即将完成';
                    }
                  }
                }
                return (
                  <div className="os-running-panel">
                    <div className="os-rp-body">
                      <div className="os-rp-fields-row">
                        <div className="os-rp-field-inline">
                          <span className="os-rp-flabel">已用时间</span>
                          <span className="os-rp-fval">{elapsedStr || '--'}</span>
                        </div>
                        <div className="os-rp-field-inline">
                          <span className="os-rp-flabel">预估剩余</span>
                          <span className="os-rp-fval warn">{etaStr || '计算中…'}</span>
                        </div>
                        <div className="os-rp-field-inline">
                          <span className="os-rp-flabel">当前步数</span>
                          <span className="os-rp-fval acc">{(h as any).stepInfo || '--'}</span>
                        </div>
                      </div>
                      <div className="os-rp-progress-row">
                        <div className="os-rp-pbar-wrap">
                          <div className="os-rp-pbar">
                            <div className="os-rp-pfill" style={{ width: `${Math.max((h.progress || 0), (h.progress||0)>0?3:0)}%` }} />
                          </div>
                          <span style={{ fontSize: 12, fontWeight: 700, color: '#4f46e5', minWidth: 38 }}>{h.progress || 0}%</span>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

            {/* ★ v2.62 精修历史时间线（独立区块，保持不动） */}
            <div className="os-timeline" style={{ marginTop: 16 }}>
              <div className="os-tl-title">📜 精修历史（链式累积）</div>
              <div className="os-tl-track">
                {/* 源模型/初训节点 */}
                <div className="os-tl-node-wrap">
                  <div className="os-tl-node done">✓</div>
                  <div className="os-tl-label">{importedModel ? '源模型' : '初训'}</div>
                  <div className="os-tl-stats">{trainIters.toLocaleString()}步</div>
                </div>

                {refineHistory.length === 0 && (
                  <div className="os-tl-node-wrap">
                    <div className="os-tl-node pending">1</div>
                    <div className="os-tl-label">精修I</div>
                    <div className="os-tl-stats">待执行</div>
                  </div>
                )}

                {refineHistory.map((h) => {
                  const isRunning = h.status === 'running';
                  const isFail = h.status === 'fail';
                  // ★ 运行中：仅显示节点 + 百分比（详情已上移到控制卡片）

                  // ★ 完成/失败/运行中：紧凑节点
                  return (
                  <div className="os-tl-node-wrap" key={h.round}>
                    <div className={`os-tl-node ${isRunning ? 'current' : isFail ? 'fail' : 'done'}`}>
                      {isRunning ? <LoadingOutlined style={{ fontSize: 12 }} /> : isFail ? '✕' : '✓'}
                    </div>
                    <div className="os-tl-label">
                      {h.round > 1 ? `精修${'I'.repeat(h.round)}` : '精修I'}
                    </div>
                    <div className="os-tl-stats">
                      {isFail
                        ? <span style={{ color: '#ef4444', fontSize: 11 }}>{h.error || '失败'}</span>
                        : isRunning
                          ? <span style={{ fontSize: 10, color: '#6366f1', fontWeight: 600 }}>{h.progress || 0}%</span>
                          : <>
                            {h.iters.toLocaleString()}步
                            {h.metrics && (h.metrics.OUTPUT_GAUSS || 0) > 0 ? (
                              <><br /><span style={{ fontSize: 9, color: '#16a34a', fontWeight: 600 }}>
                                高斯 {(h.metrics.SOURCE_GAUSS || 0).toLocaleString()}→{(h.metrics.OUTPUT_GAUSS || 0).toLocaleString()}
                                {(h.metrics.OUTPUT_GAUSS || 0) > (h.metrics.SOURCE_GAUSS || 0) ? ' ▲' : ''}
                              </span></>
                            ) : null}
                            {h.metrics && h.metrics.SSIM_BEFORE != null && h.metrics.SSIM_AFTER != null ? (
                              <><br /><span style={{ fontSize: 9, fontWeight: 600, color: h.metrics.IMPROVED ? '#16a34a' : '#f59e0b' }}>
                                SSIM {Number(h.metrics.SSIM_BEFORE).toFixed(3)}→{Number(h.metrics.SSIM_AFTER).toFixed(3)}
                                {h.metrics.IMPROVED ? ' ▲' : ''}
                              </span></>
                            ) : null}
                          </>
                      }
                    </div>
                  </div>
                  );
                })}
              </div>

              {/* ★ v2.63 "精修训练中..."状态条（时间线下方） */}
              {refineHistory.some((h) => h.status === 'running') && (
                <div className="os-running-status">
                  <LoadingOutlined spin />
                  精修训练中…
                </div>
              )}

              <div className="os-refine-note">
                {getEffectiveRefineCount(refineHistory) === 0
                  ? '暂无精修记录。调整参数后点击「开始精修」启动续训。'
                  : `已完成 ${getEffectiveRefineCount(refineHistory)} 轮精修，还可继续 ${Math.max(0, REFINE_MAX_ROUNDS - getEffectiveRefineCount(refineHistory))} 轮。`}
              </div>
            </div>

            {/* 切换回初始模式的按钮 */}
            <div style={{ marginTop: 16, textAlign: 'center', display: 'flex', gap: 8, justifyContent: 'center' }}>
              <Button
                onClick={() => { setRefineEnabled(false); resetAll(); }}
                style={{ color: '#94a3b8' }}
              >
                ← 返回初始生成模式
              </Button>
              {/* 一键导入到模型库（官网绑定用） */}
              {resultUrl && (
                <Button
                  type="primary"
                  ghost
                  icon={<ExperimentOutlined />}
                  onClick={async () => {
                    try {
                      const resp = await fetch(buildApiUrl('/api/v1/experimental/opensplat/models/import'), {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          name: `refined_${Date.now()}.ply`,
                          source_url: resultUrl,
                          refine_rounds: refineHistory.length,
                        }),
                      });
                      if (resp.ok) {
                        message.success('已导入模型库，可在「模型列表」页签查看');
                      } else {
                        const err = await resp.json().catch(() => ({}));
                        message.warning(err.detail || '导入失败，但模型已可用');
                      }
                    } catch {
                      message.error('网络错误，模型仍可继续使用');
                    }
                  }}
                  title="将当前精修结果一键导入到模型库，方便官网随时绑定展示"
                  style={{ borderColor: '#6366f1', color: '#4338ca' }}
                >
                  📦 导入模型库
                </Button>
              )}
            </div>
          </Card>
        ) : (
          /* ========== 正常模式：左侧显示上传输入与配置（紧凑布局）========== */
          <Card
            className="os-card"
            title="输入与配置"
            extra={
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {/* ★ v2.28 设备切换迁移到标题栏右侧，释放下方按钮空间 */}
                <Text style={{ whiteSpace: 'nowrap', fontSize: 12, color: '#666' }}>运行设备:</Text>
                <Segmented
                  options={DEVICE_OPTIONS}
                  value={device}
                  onChange={(v) => setDevice(v as 'cpu' | 'gpu')}
                  size="small"
                  className="os-devseg"
                />
                {device === 'gpu' && gpuSupported === false && (
                  <Tag color="orange" style={{ marginLeft: 0, fontSize: 11 }}>无NVIDIA，降级CPU</Tag>
                )}
                <Divider type="vertical" style={{ height: 16 }} />
                <Button
                  size="small"
                  icon={<SettingOutlined />}
                  onClick={() => setSettingsVisible(true)}
                >
                  训练设置
                </Button>
              </div>
            }
          >
            {/* 上传区域：跨行大卡片，超出时内部滚动 */}
            <div
              className="os-drop"
              style={{
                marginBottom: 14,
                maxHeight: 360,
                overflowY: 'auto',
                overflowX: 'hidden',
              }}
            >
              <Upload
                multiple
                beforeUpload={beforeUpload}
                showUploadList={false}
                accept="image/*,video/*"
                style={{ width: '100%' }}
              >
                {files.length === 0 ? (
                  <div style={{ padding: '28px 12px' }}>
                    <CloudServerOutlined style={{ fontSize: 32, color: '#818cf8' }} />
                    <div style={{ marginTop: 10, fontWeight: 600, color: '#4338ca', fontSize: 14 }}>
                      点击选择图片 / 视频
                    </div>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>
                      支持多张图片（同物体不同角度）或一段视频
                    </div>
                    <div style={{
                      marginTop: 10,
                      padding: '6px 14px',
                      borderRadius: 6,
                      background: 'linear-gradient(135deg, #fef3c7, #fde68a)',
                      border: '1px solid #f59e0b',
                      fontSize: 12,
                      color: '#92400e',
                      fontWeight: 500,
                      textAlign: 'center',
                    }}>
                      建议上传 8~30 张图片（同一物体环绕拍摄），效果最佳
                    </div>
                  </div>
                ) : (
                  <div style={{ padding: '12px' }}>
                    <div className="os-file-grid" style={{ margin: '0 auto', maxWidth: 380 }}>
                      {files.slice(0, files.length > 12 ? 11 : 12).map((f, i) => (
                        <div className="os-file-card" key={i}>
                          <div className="os-file-thumb">
                            {f.type.startsWith('video')
                              ? <CloudServerOutlined style={{ fontSize: 22, color: '#818cf8' }} />
                              : <img src={URL.createObjectURL(f)} alt={f.name} />
                            }
                          </div>
                          <div className="os-file-name" title={f.name}>{f.name}</div>
                          <Button
                            size="small"
                            type="text"
                            danger
                            className="os-file-del"
                            onClick={(e) => { e.stopPropagation(); removeFile(i); }}
                          >✕</Button>
                        </div>
                      ))}
                      {files.length > 12 && (
                        <div className="os-file-card os-file-more">
                          <div className="os-file-thumb os-file-more-thumb">
                            <div className="os-file-more-num">+{files.length - 11}</div>
                            <div className="os-file-more-sub">共 {files.length} 张</div>
                          </div>
                          <div className="os-file-name">更多…</div>
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'center', marginTop: 8, paddingBottom: 2 }}>
                      <Text type="secondary" style={{ fontSize: 12 }}>＋ 点击继续添加图片</Text>
                    </div>
                  </div>
                )}
              </Upload>
            </div>

            {/* ★ v2.28 底部操作栏：只保留按钮（设备切换已迁移到标题栏右侧） */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <Button
                type="primary"
                icon={status === 'processing' ? <LoadingOutlined /> : <ExperimentOutlined />}
                loading={status === 'uploading' || status === 'processing'}
                onClick={startGeneration}
                style={{ fontWeight: 600 }}
              >
                {status === 'processing' ? `训练中…` : '开始生成'}
              </Button>
              {/* ★「断点续训」按钮始终显示：idle 状态用于续训历史任务，非 idle 状态续训当前任务 */}
              <Button
                type={status !== 'idle' ? 'primary' : 'default'}
                icon={<RedoOutlined />}
                onClick={() => {
                  if (status !== 'idle' && taskId) {
                    // 有当前任务 → 直接续训
                    resumeTraining(taskId);
                  } else {
                    // idle 状态 → 弹出选择框让用户选要续训的历史任务
                    showResumeSelector();
                  }
                }}
                loading={resuming}
                title={status === 'idle'
                  ? '选择一个有检查点/COLMAP 资源的历史任务进行断点续训'
                  : '从最近检查点断点续训，保留已完成的 COLMAP 阶段和训练进度'}
              >
                断点续训
              </Button>
              {(status !== 'idle') && (
                <Button onClick={resetAll}>重置</Button>
              )}
            </div>
          </Card>
        ) /* end 正常模式左侧面板 */}

        {/* 右：预览（始终显示） */}
        <Card
          className="os-card"
          title="📦 高斯模型预览"
          extra={
            <Space size={8} wrap>
              {/* ★ 四个按钮统一一栏：缓存 / 图片库 / 早停保存 / 取消（无图标，名称精简） */}
              <Tooltip title={persistEnabled ? '持久缓存已开启：刷新/切换菜单后任务进度自动恢复' : '持久缓存已关闭：刷新后回到初始状态'}>
                <Button
                  size="small"
                  type={persistEnabled ? 'primary' : 'default'}
                  onClick={() => togglePersist(!persistEnabled)}
                >
                  缓存
                </Button>
              </Tooltip>
              <Button
                size="small"
                onClick={() => setGalleryVisible(true)}
                style={{
                  background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                  border: 'none',
                  color: 'white',
                }}
              >
                图片库
              </Button>
              {/* ★ v2.4 早停保存：优雅收尾，产出 PLY + meta.json（可直接精修） */}
              {/* ★ v2.63 仅在训练中（processing/refining）可用，避免 completed/failed 后误点 */}
              <Button
                size="small"
                type="primary"
                loading={earlyStopping}
                disabled={!(status === 'processing' || status === 'refining')}
                onClick={earlyStopTraining}
                title="立即停止训练，保存当前进度为 PLY 模型并生成 meta.json（可用于后续精修）"
              >
                早停保存
              </Button>
              {/* ★ v1.7 取消训练按钮：终止后端子进程，释放 CPU/GPU 资源（不生成 meta.json） */}
              <Button
                size="small"
                danger
                disabled={!(status === 'processing' || status === 'refining')}
                onClick={cancelCurrentTraining}
                title="终止训练并释放资源（仅复制检查点，不生成 meta.json）"
              >
                取消
              </Button>
            </Space>
          }
        >
          {status === 'processing' && (
            <TrainingPhaseBar
              phase={phase}
              progress={progress}
              stepInfo={stepInfo}
              totalIters={totalIters}
              trainIters={trainIters}
              status={status}
            />
          )}

          {/* ★ v2.3 已取消状态卡片：与 processing 卡片并列展示 */}
          {status === 'cancelled' && (
            <div style={{ marginBottom: 14, padding: '12px 14px', borderRadius: 8, background: '#fff7e6', border: '1px solid #ffd591' }}>
              <Space>
                <StopOutlined style={{ color: '#fa8c16', fontSize: 16 }} />
                <Text strong style={{ color: '#d46b08' }}>训练已取消</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  任务ID: {taskId?.slice(0, 14) || '—'}
                </Text>
              </Space>
              {errorMsg && (
                <div style={{ marginTop: 6, fontSize: 12, color: '#874d00' }}>
                  {errorMsg}
                </div>
              )}
              {/* ★ v2.19 续训按钮：已终止但有可续训资源时，允许重新续训 */}
              <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                <Button
                  size="small"
                  type="primary"
                  loading={resuming}
                  onClick={() => resumeTraining(taskId || undefined)}
                  title="使用同一 work 目录重新提交训练，已完成的 COLMAP 阶段会自动跳过"
                >
                  重新续训
                </Button>
                <Button size="small" onClick={resetAll}>重置</Button>
              </div>
            </div>
          )}
          {/* ★ v2.7 移除右侧预览卡的"生成失败" Alert（与进度条卡片内 Alert 重复）。
              错误统一在进度条卡片内的 Alert（1047-1054 行）显示。 */}
          {/* ★ v2.19 训练失败状态：显示错误信息 + 重新续训按钮 */}
          {status === 'error' && (
            <div style={{ marginBottom: 14, padding: '12px 14px', borderRadius: 8, background: '#fff2f0', border: '1px solid #ffccc7' }}>
              <Space>
                <ExclamationCircleOutlined style={{ color: '#cf1322', fontSize: 16 }} />
                <Text strong style={{ color: '#cf1322' }}>训练失败</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  任务ID: {taskId?.slice(0, 14) || '—'}
                </Text>
              </Space>
              {errorMsg && (
                <div style={{ marginTop: 6, fontSize: 12, color: '#a8071a', wordBreak: 'break-all' }}>
                  {errorMsg}
                </div>
              )}
              <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                <Button
                  size="small"
                  type="primary"
                  loading={resuming}
                  onClick={() => resumeTraining(taskId || undefined)}
                  title="使用同一 work 目录重新提交训练，已完成的 COLMAP 阶段会自动跳过"
                >
                  重新续训
                </Button>
                <Button size="small" onClick={resetAll}>重置</Button>
              </div>
            </div>
          )}
          {/* ★ v1.4：后端重启/任务丢失 → 断点续训引导 */}
          {taskLost && (
            <Alert
              type="warning"
              showIcon
              style={{ marginBottom: 14 }}
              message="训练任务已失效（后端服务可能已重启）"
              description={
                <div>
                  <div style={{ marginBottom: 8 }}>
                    本地训练进程随后端一起被终止，但训练检查点已保存在磁盘。
                    可点击下方「断点续训」从最近检查点继续优化，无需重新上传图片。
                  </div>
                  <Space>
                    <Button
                      type="primary"
                      icon={<RedoOutlined />}
                      loading={resuming}
                      onClick={() => resumeTraining(taskId || undefined)}
                    >
                      断点续训
                    </Button>
                    <Button onClick={resetAll}>放弃并重置</Button>
                  </Space>
                </div>
              }
            />
          )}
          {/* ★ AI 智能层决策信息（自动隐藏 + 淡出动画） */}
          {aiInfo && (aiInfo.actual_steps || aiInfo.filter_rejected || aiInfo.early_stop_reason) && (
            <div
              className="os-ai-info"
              style={{
                animation: 'aiInfoFadeIn 0.3s ease-in',
              }}
            >
              <div className="os-ai-title">🤖 AI 智能层报告</div>
              <div className="os-ai-items">
                {aiInfo.actual_steps && aiInfo.actual_steps !== '0' && (
                  <Tag color="green">
                    🧠 收敛早停：{aiInfo.actual_steps} 步{aiInfo.saved_ratio ? `（省 ${aiInfo.saved_ratio}% 算力）` : ''}
                  </Tag>
                )}
                {aiInfo.filter_rejected && Number(aiInfo.filter_rejected) > 0 && (
                  <Tag color="blue">
                    🖼️ 图片筛选：已保留 {aiInfo.filter_accepted || '?'} 张优质图{aiInfo.filter_rejected ? `（剔除 ${aiInfo.filter_rejected} 张模糊/重复）` : ''}
                  </Tag>
                )}
                {aiInfo.early_stop_reason && (
                  <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                    {aiInfo.early_stop_reason}
                  </Text>
                )}
              </div>
              {/* ★ 筛选阶段提示：让用户知道训练在后台继续，无需重复点击 */}
              {(status === 'processing') && (aiInfo.filter_rejected || Number(aiInfo.filter_rejected) > 0)
               && !aiInfo.actual_steps && !aiInfo.early_stop_reason && (
                <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px dashed #91caff' }}>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    ⏳ 图片筛选完成，训练正在后台继续进行（COLMAP → 3DGS 训练）...
                  </Text>
                </div>
              )}
              {/* 训练完成后显示操作提示 */}
              {(status === 'completed' || status === 'idle' || status === 'error' || status === 'cancelled') && (
                <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed #d9d9d9' }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    ✅ AI 筛选已完成，可点击「开始生成」继续训练 / 或「迭代精修」优化模型
                  </Text>
                </div>
              )}
            </div>
          )}
          {resultUrl ? (
            <div className="os-preview-wrap">
              {resolvedEngine.usePlaycanvas ? (
                // ★ 2026-08-11 打通：菜单选 viewer26/supersplat26/playcanvas → 用 PlaycanvasViewer（操控与官网一致）
                <div style={{ height: 420 }}>
                  <PlaycanvasViewer
                    modelUrl={resultUrl}
                    className="h-full w-full"
                    // ★ 2026-08-11 打通：把后台绑定引擎解析出的真实 viewer 路径传给组件，浏览器实际加载该引擎
                    viewerBase={resolvedEngine.resolved.viewerPath || undefined}
                    brand={resolvedEngine.resolved.displayName || undefined}
                  />
                </div>
              ) : (
                <UniversalGaussianCardV3
                  modelUrl={resultUrl}
                  modelFormat="ply"
                  autoRotate
                  showStats
                  backgroundColor="#ffffff"
                  title="OpenSplat 生成结果"
                />
              )}
            </div>
              ) : (
                <div className="os-preview-wrap" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
                  {status === 'completed' ? (
                    <Text type="warning">生成完成，但暂无可用占位产物（mock 模式）。接入真实 openSplat 后将显示实际高斯模型。</Text>
                  ) : status === 'processing' ? (
                    <Text type="secondary">训练中，完成后自动加载…</Text>
                  ) : (
                    <Text type="secondary">上传图片并点击「开始生成」后，此处加载 3D 高斯泼溅模型。</Text>
                  )}
                </div>
              )}

              {/* 精修入口：训练完成后显示，点击切换左侧面板到精修模式 */}
              {status === 'completed' && !refineEnabled && (
                <div style={{ textAlign: 'center', marginTop: 16 }}>
                  <Button
                    type="primary"
                    size="large"
                    icon={<ThunderboltOutlined />}
                    onClick={() => {
                      // v1.3 P1-② 迭代节奏：进入精修时自动把本轮步数抬到 ≥ 1.5×source_step
                      //   - source_step 来源：上一轮 metrics.EFFECTIVE_N（精修后） 或 当前 trainIters（首轮）
                      //   - densify 窗口 = (refine_iters - source_step)/2，必须 > 0 才有新细节
                      //   - 上限 20000 对齐滑块 max，避免深链越界
                      setImportedRefineBlock(null); // 正常训练后进入精修，清除历史导入拦截
                      const lastRound = refineHistory[refineHistory.length - 1];
                      const lastEffectiveN = (lastRound && lastRound.metrics && lastRound.metrics.EFFECTIVE_N) || 0;
                      const sourceStep = lastEffectiveN || trainIters;
                      const recommended = Math.min(Math.ceil(sourceStep * 1.5), 20000);
                      if (refineIters < recommended) {
                        setRefineIters(recommended);
                        message.info(`已把本轮精修步数自动抬到 ${recommended.toLocaleString()}（建议 ≥ 1.5×源步数 ${sourceStep}），确保 densify 分裂窗口非空、每轮真实加细节`);
                      }
                      setRefineEnabled(true);
                    }}
                    style={{ borderRadius: 8, height: 44, fontSize: 14 }}
                  >
                    ⚡ 进入迭代精修模式
                  </Button>
                </div>
              )}
          </Card>

        {/* 示例图片库抽屉 */}
        <Drawer
          title="🖼️ 示例图片库"
          placement="right"
          width={800}
          open={galleryVisible}
          onClose={() => setGalleryVisible(false)}
          styles={{ body: { padding: 0 } }}
        >
          <div style={{ padding: 16 }}>
            <div className="os-examples-grid">
              {exampleImages.map((imgName) => (
                <div
                  key={imgName}
                  className={
                    'os-example-item' +
                    (files.some((f) => f.name === imgName) ? ' selected' : '')
                  }
                  onClick={() => handleExampleClick(imgName)}
                >
                  <img
                    src={getExampleImageUrl(imgName)}
                    alt={imgName}
                    className="os-example-image"
                    loading="lazy"
                    onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }}
                  />
                </div>
              ))}
            </div>
          </div>
        </Drawer>

        {/* 训练设置抽屉：顶部 Tabs 切换「训练设置 / 精修参数」，避免拉到底部遮挡 */}
        <Drawer
          title="⚙️ 训练设置与精修参数"
          placement="right"
          width={520}
          open={settingsVisible}
          onClose={() => setSettingsVisible(false)}
        >
          {/* ★ v2.10 顶部 Tabs（粘性吸顶，始终可见）：
              - 用户原话"精修参数应该定位精修参数的页签，训练设置定位训练设置页签"
              - 删除之前 marginTop: -16（Tabs 被 Drawer 标题栏遮挡）
              - 粘性定位（position: sticky + top: 0 + zIndex: 10），滚动时 Tabs 标签栏始终可见
          */}
          <div style={{ position: 'sticky', top: 0, zIndex: 10, background: '#fff', margin: '0 -24px 12px', padding: '0 24px 8px', borderBottom: '1px solid #f0f0f0' }}>
            <Tabs
              activeKey={settingsTab}
              onChange={(k) => setSettingsTab(k as 'train' | 'refine')}
              items={[
                {
                  key: 'train',
                  label: '🛠️ 训练设置',
                children: <div className="os-settings">
            {/* ★ v2.11 用黄色帮助图标(Tooltip)替代大段说明文字，参数改为左右紧凑布局 */}
            <div className="os-set-card">
              <div className="os-set-card-title">
                🖥️ 训练设备与速度
                <Tooltip title="以下参数影响训练速度与质量，可动态调整以匹配你的电脑性能。修改后点击「开始生成」即生效。">
                  <QuestionCircleOutlined className="os-set-helper" />
                </Tooltip>
              </div>
              {/* 运行设备 */}
              <div className="os-set-row">
                <div className="os-set-lbl">
                  运行设备
                  <Tooltip title="GPU 模式使用 CUDA 加速（远快于 CPU）；本机无独立 NVIDIA 显卡时自动降级为 CPU。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Segmented
                    options={DEVICE_OPTIONS}
                    value={device}
                    onChange={(v) => setDevice(v as 'cpu' | 'gpu')}
                    block
                  />
                </div>
              </div>
              {gpuSupported === false && (
                <div className="os-set-tip warn">未检测到 NVIDIA CUDA GPU，GPU 模式将自动降级为 CPU。</div>
              )}
              {gpuSupported === true && (
                <div className="os-set-tip ok">已检测到 NVIDIA GPU：{gpuInfo || 'CUDA 可用'}，训练速度远高于 CPU。</div>
              )}
              {gpuSupported === null && (
                <div className="os-set-tip">GPU 能力将在提交训练时由后端自动检测；本机无独立显卡时请保持 CPU。</div>
              )}
              {/* CPU 线程数 */}
              <div className="os-set-row" style={{ marginTop: 8 }}>
                <div className="os-set-lbl">
                  CPU 线程数
                  <Tooltip title="线程越多越快，但过大可能爆内存。建议设为物理核心数的 1~2 倍，并留出余量给其他进程。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Slider min={1} max={16} value={numThreads} onChange={setNumThreads} style={{ flex: 1 }} />
                  <InputNumber min={1} max={16} value={numThreads} onChange={(v) => setNumThreads(Number(v) || 4)} style={{ width: 70 }} />
                </div>
              </div>
            </div>

            <div className="os-set-card">
              <div className="os-set-card-title">
                📐 重建质量
                <Tooltip title="训练迭代次数与图像尺寸决定重建精度：步数/尺寸越大细节越多，但耗时与显存占用越高。">
                  <QuestionCircleOutlined className="os-set-helper" />
                </Tooltip>
              </div>
              {/* 图像最大尺寸 */}
              <div className="os-set-row">
                <div className="os-set-lbl">
                  图像最大边长(px)
                  <Tooltip title="越小越省内存/越快（对大图自动降采样），但会降低重建细节。高分辨率照片建议 2000。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Slider min={800} max={4000} step={200} value={maxImageSize} onChange={setMaxImageSize} style={{ flex: 1 }} />
                  <InputNumber min={800} max={4000} step={200} value={maxImageSize} onChange={(v) => setMaxImageSize(Number(v) || 2000)} style={{ width: 90 }} />
                </div>
              </div>
              {/* 迭代次数 */}
              <div className="os-set-row">
                <div className="os-set-lbl">
                  训练迭代次数
                  <Tooltip title="初训默认 7000。精修每轮步数 ≥ 1.5×源步数（如 3000→4500→6750…）逐步加细节。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Slider min={1000} max={50000} step={1000} value={trainIters} onChange={setTrainIters} style={{ flex: 1 }} />
                  <InputNumber min={500} max={500000} step={100} value={trainIters} onChange={(v) => setTrainIters(Number(v) || 7000)} style={{ width: 110 }} />
                </div>
              </div>
              {/* SH 色彩提升间隔 */}
              <div className="os-set-row">
                <div className="os-set-lbl">
                  SH 色彩间隔
                  <Tooltip title="每隔多少步重建一次 SH 球谐色彩（控制色彩细节与显存）。调小=更细腻但更慢/占显存。注意：等于 1000 时等价于 openSplat 原生默认值，训练脚本不会把它传给 openSplat（即无效果），需调小才会生效。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Slider min={300} max={2000} step={100} value={shDegreeInterval} onChange={setShDegreeInterval} style={{ flex: 1 }}
                    marks={{ 1000: '1000' }} />
                  <InputNumber min={100} max={5000} step={100} value={shDegreeInterval} onChange={(v) => setShDegreeInterval(Number(v) || 1000)} style={{ width: 80 }} />
                </div>
              </div>
              {/* CPU 草稿模式（输入图缩小倍数） */}
              <div className="os-set-row">
                <div className="os-set-lbl">
                  CPU 草稿倍数
                  <Tooltip title="输入图整体缩小 → COLMAP+训练显著加速（CPU 草稿）。越大越快但细节越少；正式出高清请用 1 并配合精修。注意：等于 1 时等价于原图，训练脚本不会把它传给 openSplat（即无效果），需 >1 才会生效。">
                    <QuestionCircleOutlined className="os-set-helper" />
                  </Tooltip>
                </div>
                <div className="os-set-ctl">
                  <Slider min={1} max={4} step={1} value={downscaleFactor} onChange={setDownscaleFactor} style={{ flex: 1 }}
                    marks={{ 1: '1(原图)', 4: '4(最快)' }} />
                  <InputNumber min={1} max={4} step={1} value={downscaleFactor} onChange={(v) => setDownscaleFactor(Number(v) || 1)} style={{ width: 70 }} />
                </div>
              </div>
            </div>

            <div className="os-set-card">
              <div className="os-set-card-title">
                🤖 AI 智能层
                <Switch size="small" checked={aiEnabled} onChange={setAiEnabled} style={{ marginLeft: 4 }} />
                <Tooltip title="引擎无关的辅助层（非大模型自动调参）：①收敛早停=loss 平台期自动停（规则，省时）；②图片智能筛选=解析训练日志剔除异常图（防失败）；③参数顾问=规则实时建议，仅在已接入 LLM API 时升级为智能分析。">
                  <QuestionCircleOutlined className="os-set-helper" />
                </Tooltip>
                <Tooltip title={llmDetail || (llmStatus === 'ok' ? '已检测到可用 LLM 供应商，参数顾问将启用智能分析' : '点击抽屉可重新检测')}>
                  <Tag
                    color={llmStatus === 'ok' ? 'green' : llmStatus === 'fail' ? 'red' : 'default'}
                    style={{ marginLeft: 6, fontSize: 11 }}
                  >
                    {llmStatus === 'ok'
                      ? 'LLM 已接入'
                      : llmStatus === 'fail'
                        ? llmDetail.includes('insufficient_quota') || /配额不足|403/.test(llmDetail)
                          ? 'LLM 配额耗尽'
                          : llmDetail.includes('未配置')
                            ? 'LLM 未配置'
                            : 'LLM 探测失败'
                        : llmStatus === 'checking'
                          ? '检测中…'
                          : 'LLM 状态未知'}
                  </Tag>
                </Tooltip>
              </div>
              <div className="os-set-ai-items">
                <div className="os-set-ai-item">
                  <span>🧠 收敛早停（loss 平台期自动停，省时）</span>
                  <Switch size="small" checked={aiEarlyStop} disabled={!aiEnabled} onChange={setAiEarlyStop} />
                </div>
                <div className="os-set-ai-item">
                  <span>🖼️ 图片智能筛选（防失败）</span>
                  <Switch size="small" checked={aiImageFilter} disabled={!aiEnabled} onChange={setAiImageFilter} />
                </div>
                <div className="os-set-ai-item">
                  <span>🤖 参数顾问（规则建议；接入 LLM 后升级智能分析）</span>
                  <Switch size="small" checked={aiParamAdvisor} disabled={!aiEnabled} onChange={setAiParamAdvisor} />
                </div>
              </div>
              <Button
                size="small"
                type="dashed"
                block
                icon={<SettingOutlined />}
                onClick={goToLlmlConfig}
                style={{ marginTop: 8 }}
              >
                🔑 配置 AI 模型 API（系统设置）
              </Button>
            </div>

            <Divider />
            <div className="os-set-actions">
              <Button type="primary" onClick={() => setSettingsVisible(false)}>完成</Button>
            </div>
            </div>
              },
              {
                key: 'refine',
                label: '⚡ 精修参数',
                // 精修 Tab 直接复用组件内的 refineIters/refineSsim 等 state
                children: <div className="os-settings">
                  {/* ★ v2.11 黄色帮助图标替代说明文字 */}
                  {refineEnabled ? (
                    <div className="os-set-card">
                      <div className="os-set-card-title">
                        ⚡ 迭代精修参数
                        <Tooltip title="基于初训产物（或已导入模型）继续训练优化。以下参数仅在「迭代精修」时生效，修改后点击「开始精修」下发到后端 /refine 接口。">
                          <QuestionCircleOutlined className="os-set-helper" />
                        </Tooltip>
                      </div>
                      {/* 本轮迭代步数 */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          本轮迭代步数
                          <Tooltip title="自由设置（上限 500000）。建议 ≥ 1.5×源步数以获得真实细节增益。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={500} max={50000} step={500} value={refineIters} onChange={setRefineIters} style={{ flex: 1 }} />
                          <InputNumber
                            min={100}
                            max={500000}
                            step={100}
                            value={refineIters}
                            onChange={(v) => setRefineIters(Math.max(100, Number(v) || 3000))}
                            style={{ width: 110 }}
                          />
                        </div>
                      </div>
                      {/* SSIM 权重 */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          SSIM 结构权重
                          <Tooltip title="越高越保几何结构，建议 0.2~0.4。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={0.1} max={0.5} step={0.05} value={refineSsim} onChange={setRefineSsim} style={{ flex: 1 }} />
                          <InputNumber min={0.1} max={0.5} step={0.05} value={refineSsim} onChange={(v) => setRefineSsim(Number(v) || 0.3)} style={{ width: 70 }} />
                        </div>
                      </div>
                      {/* 分裂频率 */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          分裂/剪枝频率
                          <Tooltip title="越密高斯增长越多但更慢，标准推荐 50。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={20} max={200} step={10} value={refineFreq} onChange={setRefineFreq} style={{ flex: 1 }} />
                          <InputNumber min={20} max={200} step={10} value={refineFreq} onChange={(v) => setRefineFreq(Math.max(20, Number(v) || 50))} style={{ width: 70 }} />
                        </div>
                      </div>
                      {/* 检查点保留数量 */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          检查点保留数量
                          <Tooltip title="精修过程中保留的中间模型数量。设为 0 则不保留中间检查点（仅最终产物）。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={0} max={10} step={1} value={keepCheckpoints} onChange={setKeepCheckpoints} style={{ flex: 1 }}
                            marks={{ 0: '0', 3: '3', 10: '10' }} />
                          <InputNumber min={0} max={20} step={1} value={keepCheckpoints} onChange={(v) => setKeepCheckpoints(Math.max(0, Number(v) || 3))} style={{ width: 70 }} />
                        </div>
                      </div>
                      {/* opacity 重置频率 */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          opacity 重置频率
                          <Tooltip title="每隔 N 次 refine 重置过自信 opacity，清除漂浮糊斑。推荐 30。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={5} max={100} step={5} value={resetAlphaEvery} onChange={setResetAlphaEvery} style={{ flex: 1 }}
                            marks={{ 30: '30' }} />
                          <InputNumber min={1} max={200} step={5} value={resetAlphaEvery} onChange={(v) => setResetAlphaEvery(Math.max(1, Number(v) || 30))} style={{ width: 70 }} />
                        </div>
                      </div>
                      {/* split_screen_size */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          大块分裂阈值
                          <Tooltip title="把占据屏幕超此比例的大块高斯分裂成小块 → 破开糊成一团。推荐 0.05。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={0.02} max={0.15} step={0.01} value={splitScreenSize} onChange={setSplitScreenSize} style={{ flex: 1 }}
                            marks={{ 0.05: '0.05' }} />
                          <InputNumber min={0.01} max={0.5} step={0.01} value={splitScreenSize} onChange={(v) => setSplitScreenSize(Math.max(0.01, Number(v) || 0.05))} style={{ width: 70 }} />
                        </div>
                      </div>
                      {/* stop_screen_size_at */}
                      <div className="os-set-row">
                        <div className="os-set-lbl">
                          停止分裂步数
                          <Tooltip title="超过该步数后不再按屏幕占比分裂大块高斯（避免后期过度分裂）。推荐 4000。">
                            <QuestionCircleOutlined className="os-set-helper" />
                          </Tooltip>
                        </div>
                        <div className="os-set-ctl">
                          <Slider min={1000} max={8000} step={500} value={stopScreenSizeAt} onChange={setStopScreenSizeAt} style={{ flex: 1 }}
                            marks={{ 4000: '4000' }} />
                          <InputNumber min={500} max={20000} step={500} value={stopScreenSizeAt} onChange={(v) => setStopScreenSizeAt(Math.max(500, Number(v) || 4000))} style={{ width: 90 }} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <Alert
                      type="info"
                      showIcon
                      message="尚未进入精修模式"
                      description="完成初训（或导入已有模型）后，此 Tab 将显示精修参数配置。"
                      style={{ marginTop: 12 }}
                    />
                  )}
                  <Divider />
                  <div className="os-set-actions">
                    <Button type="primary" onClick={() => setSettingsVisible(false)}>完成</Button>
                  </div>
                </div>,
              },
            ]}
          />
          </div>
        </Drawer>

        {/* ★ v2.28 增强续训选择器：阶段标志 + 完成百分比 + 资源大小 + 时间戳 */}
        <Modal
          title={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <RedoOutlined />
              <span>断点续训 — 选择可续训任务</span>
              <Tag color="blue" style={{ marginLeft: 4 }}>{historyTasks.length} 个可续训</Tag>
            </div>
          }
          open={resumeModalVisible}
          onCancel={() => setResumeModalVisible(false)}
          footer={null}
          width={720}
          destroyOnHidden
        >
          <div style={{ fontSize: 12, color: '#666', marginBottom: 12, background: '#f6f8fa', padding: '8px 12px', borderRadius: 6 }}>
            只显示有实际资源的任务（PLY 检查点或 COLMAP 中间产物）。点击卡片即可开始断点续训，已完成的阶段会跳过。
          </div>
          {/* 紧凑卡片网格：2 列，每行显示 uid + 阶段标志 + 百分比 + 资源大小 + 时间 */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 8,
            maxHeight: 420,
            overflowY: 'auto',
            padding: '2px 0',
          }}>
            {historyTasks.map((item: any) => {
              const statusColor = item.status === 'completed' ? 'green' : item.status === 'failed' ? 'red' : item.status === 'cancelled' ? 'orange' : item.status === 'interrupted' ? 'blue' : item.status === 'colmap_done' ? 'cyan' : 'default';
              const statusText = ({ completed: '已完成', failed: '失败', cancelled: '已取消', idle: '空闲', interrupted: '已中断', colmap_done: 'COLMAP完成', partial: '部分结果', processing: '训练中' } as Record<string, string>)[item.status] || item.status;
              return (
                <div
                  key={item.uid}
                  onClick={() => {
                    setResumeModalVisible(false);
                    resumeTraining(item.task_uid);
                  }}
                  style={{
                    border: '1px solid #e5e7eb',
                    borderRadius: 8,
                    padding: '10px 12px',
                    cursor: 'pointer',
                    transition: 'all .2s',
                    background: '#fff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                  onMouseEnter={(e) => {
                    (e.currentTarget as HTMLDivElement).style.borderColor = '#6366f1';
                    (e.currentTarget as HTMLDivElement).style.boxShadow = '0 2px 8px rgba(99,102,241,.15)';
                    (e.currentTarget as HTMLDivElement).style.background = '#f8f9ff';
                  }}
                  onMouseLeave={(e) => {
                    (e.currentTarget as HTMLDivElement).style.borderColor = '#e5e7eb';
                    (e.currentTarget as HTMLDivElement).style.boxShadow = 'none';
                    (e.currentTarget as HTMLDivElement).style.background = '#fff';
                  }}
                >
                  {/* 第一行：状态标签 + UID + 续训模式 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Tag color={statusColor} style={{ margin: 0, fontSize: 11, lineHeight: '18px', padding: '0 6px' }}>{statusText}</Tag>
                    <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }} title={item.uid}>
                      {/* ★ v2.60 task_uid 现在统一带 opensplat_ 前缀，显示时去掉前缀保持简洁 */}
                      {(item.task_uid || item.uid).replace('opensplat_', '')}
                    </span>
                    {item.resume_mode && (
                      <Tag color={item.resume_mode.toLowerCase().includes('checkpoint') ? 'green' : 'blue'} style={{ margin: 0, fontSize: 10 }}>
                        {item.resume_mode.toLowerCase().includes('checkpoint') ? '🔄 真续训(从 N+1 步)' : '📐 复用SfM(从 0 重训)'}
                      </Tag>
                    )}
                  </div>

                  {/* 第二行：完成百分比进度条 + 总资源大小 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Progress
                      percent={item.completion_pct || 0}
                      size="small"
                      strokeColor={item.completion_pct >= 75 ? '#52c41a' : item.completion_pct >= 40 ? '#1890ff' : '#faad14'}
                      style={{ flex: 1, marginBottom: 0 }}
                      format={(pct) => `${pct}%`}
                    />
                    <span style={{ fontSize: 11, color: '#999', whiteSpace: 'nowrap' }}>{item.total_size_mb} MB</span>
                  </div>

                  {/* 第三行：四阶段标志（已完成✓ / 未完成○） */}
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {(item.phases || []).map((ph: any) => (
                      <Tooltip key={ph.key} title={`${ph.label}: ${ph.done ? '✅ 已完成' : '⏳ 未完成'}${ph.resource_size_mb ? ` (${ph.resource_size_mb}MB)` : ''}`}>
                        <Tag
                          color={ph.done ? 'success' : 'default'}
                          style={{ margin: 0, fontSize: 10, opacity: ph.done ? 1 : 0.45 }}
                        >
                          {ph.done ? '✓' : '○'} {ph.label.replace('COLMAP ', '').replace('openSplat ', '')}
                          {ph.resource_size_mb > 0 && <span style={{ marginLeft: 2 }}>({ph.resource_size_mb}M)</span>}
                        </Tag>
                      </Tooltip>
                    ))}
                  </div>

                  {/* 第四行：时间戳 + PLY 数量 */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, opacity: .55, flexWrap: 'wrap' }}>
                    <span>🕒 创建: {item.created_at ? item.created_at.slice(5, 16) : '-'}</span>
                    <span>更新: {item.updated_at ? item.updated_at.slice(5, 16) : '-'}</span>
                    {item.ply_count > 0 && <span>📦 {item.ply_count}个PLY</span>}
                  </div>
                </div>
              );
            })}
          </div>
          {historyTasks.length === 0 && (
            <div style={{ textAlign: 'center', padding: 24, opacity: .4, fontSize: 13 }}>暂无可续训的历史任务</div>
          )}
        </Modal>
      </div>
    </div>
  );
};

// ============================================================
export default OpenSplatGeneration;
