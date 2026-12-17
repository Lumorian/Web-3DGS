/**
 * 专业版3D大模型页面 - 腾讯官方混元3D云端API
 * 
 * 特点：
 * 1. 直接对接腾讯官方混元3D模型（hy-3d-3.0、hy-3d-3.1、HY-3D-Express）
 * 2. 显示API额度管理（每次消耗的额度）
 * 3. 额度不足时自动锁定按钮
 * 4. 高质量真实3D生成效果
 */

import React, { useState, useRef, useEffect, Suspense } from 'react';
import { Upload, Button, Alert, Spin, Progress, Drawer, Tag, Popover, Modal } from 'antd';
import { message } from '@/shared/message';
import { buildApiUrl } from '../../../../utils/apiConfig';
import {
  CloudUploadOutlined,
  PlayCircleOutlined,
  PictureOutlined,
  DownloadOutlined,
  ThunderboltOutlined,
  SafetyCertificateOutlined,
  InfoCircleOutlined,
  QuestionCircleOutlined,
  CloseOutlined,
} from '@ant-design/icons';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, useGLTF, useProgress } from '@react-three/drei';
import * as THREE from 'three';

// ==================== 3D 模型生成持久化 ====================
const GENERATION_TASK_KEY = 'professional_generation_task';

interface GenerationTaskState {
  /** 任务唯一标识（腾讯混元用 uid，其他引擎用 task_id） */
  taskId: string | null;
  /** 当前选中的模型 ID */
  modelId: string;
  /** 上传的图片 URL（base64 或远程 URL） */
  imageUrl: string | null;
  /** 当前状态：idle / generating / success / error */
  status: 'idle' | 'generating' | 'success' | 'error';
  /** 生成的模型下载/预览 URL */
  generatedUrl: string | null;
  /** 状态文本（如"正在生成3D模型..."） */
  statusText: string;
  /** 错误信息 */
  errorMessage: string | null;
  /** 开始时间戳（用于恢复时计算已耗时） */
  startedAt: number | null;
  /** 记录时间戳（用于判断数据新鲜度） */
  savedAt: number;
}

/** 持久化任务状态到 localStorage */
function persistGenerationTask(state: Partial<GenerationTaskState>) {
  try {
    const existing = getGenerationTask();
    const merged: GenerationTaskState = {
      taskId: state.taskId ?? existing?.taskId ?? null,
      modelId: state.modelId ?? existing?.modelId ?? '',
      imageUrl: state.imageUrl ?? existing?.imageUrl ?? null,
      status: state.status ?? existing?.status ?? 'idle',
      generatedUrl: state.generatedUrl ?? existing?.generatedUrl ?? null,
      statusText: state.statusText ?? existing?.statusText ?? '',
      errorMessage: state.errorMessage ?? existing?.errorMessage ?? null,
      startedAt: state.startedAt ?? existing?.startedAt ?? null,
      savedAt: Date.now(),
    };
    localStorage.setItem(GENERATION_TASK_KEY, JSON.stringify(merged));
  } catch { /* 静默 */ }
}

/** 从 localStorage 读取生成任务状态 */
function getGenerationTask(): GenerationTaskState | null {
  try {
    const raw = localStorage.getItem(GENERATION_TASK_KEY);
    if (!raw) return null;
    const parsed: GenerationTaskState = JSON.parse(raw);
    // 超过 2 小时的数据视为过期，不恢复
    if (Date.now() - parsed.savedAt > 2 * 60 * 60 * 1000) {
      localStorage.removeItem(GENERATION_TASK_KEY);
      return null;
    }
    return parsed;
  } catch { return null; }
}

/** 清除持久化的生成任务 */
function clearGenerationTask() {
  try { localStorage.removeItem(GENERATION_TASK_KEY); } catch { /* 静默 */ }
}

// 官方示例图片列表
const ALL_EXAMPLE_IMAGES = [
  '004.png', '052.png', '073.png', '075.png', '1008.png', '101.png', '1022.png', '1029.png', '1037.png', '1079.png',
  '1111.png', '1123.png', '1128.png', '1135.png', '1146.png', '1148.png', '1154.png', '1180.png', '1196.png', '1204.png',
  '1234.png', '1310.png', '1316.png', '1354.png', '1429.png', '1493.png', '1582.png', '1583.png', '1596.png', '1601.png',
  '1603.png', '1626.png', '1627.png', '1654.png', '167.png', '1670.png', '1679.png', '1687.png', '1698.png', '1715.png',
  '1735.png', '1738.png', '1744.png', '1758.png', '1772.png', '1773.png', '1778.png', '179.png', '1898.png', '191.png',
  '195.png', '197.png', '198.png', '202.png', '203.png', '218.png', '219.png', '379.png', '380.png', '419.png',
  '583.png', '888.png', '895.png', 'example_000.png', 'example_002.png'
];

// 腾讯混元3D官方模型配置
interface ProfessionalModel {
  id: string;
  icon: string;
  label: string;
  desc: string;
  version: string;
  badges: { text: string; color: string }[];
  endpoint: string;
  costPerUse: number; // 每次消耗的积分
  estimatedTime: string; // 预估生成时间
  tokenCost: string; // Token消耗估算
  disabled?: boolean; // 是否停用（SDK未支持）
  disableReason?: string; // 停用原因说明
  details: {
    title: string;
    mainUse: string;
    scenarios: string[];
    features: string[];
    recommended: string;
  };
}

const PROFESSIONAL_MODELS: ProfessionalModel[] = [
  // 腾讯混元3D 官方模型（仅3个）
  {
    id: 'hunyuan3d-cloud',
    icon: '🎯',
    label: 'hy-3d-3.0 标准版',
    desc: '平衡质量与速度，推荐日常使用',
    version: 'hy-3d-3.0',
    badges: [
      { text: '推荐', color: 'green' },
      { text: '云端', color: 'blue' },
    ],
    endpoint: '/api/v1/experimental/huggingface/upload',
    costPerUse: 10,
    estimatedTime: '30-60秒',
    tokenCost: '~50,000 Tokens/次',
    details: {
      title: '🎯 hy-3d-3.0 标准版 (腾讯混元3D)',
      mainUse: '日常3D生成与快速迭代',
      scenarios: ['✅ 电商产品展示', '✅ 游戏道具原型', '✅ 室内设计预览', '✅ 教育3D素材'],
      features: ['⚡ 速度：30-60秒', '🎨 质量：高(95分)', '💾 格式：GLB/OBJ', '☁️ 云端API无需GPU'],
      recommended: '🌟 日常使用首选，质量速度完美平衡',
    },
  },
  {
    id: 'hunyuan3d-cloud-pro',
    icon: '✨',
    label: 'hy-3d-3.1 专业版',
    desc: '最高质量，适合精细模型',
    version: 'hy-3d-3.1',
    badges: [
      { text: '高质量', color: 'gold' },
      { text: '云端', color: 'blue' },
    ],
    endpoint: '/api/v1/experimental/huggingface/upload',
    costPerUse: 20,
    estimatedTime: '60-120秒',
    tokenCost: '~100,000 Tokens/次',
    details: {
      title: '✨ hy-3d-3.1 专业版 (腾讯混元3D)',
      mainUse: '高质量精细化3D模型',
      scenarios: ['✅ 影视级角色', '✅ 工业设计', '✅ 建筑可视化', '✅ 3D打印'],
      features: ['⚡ 速度：60-120秒', '🎨 质量：极高(98分)', '💾 格式：GLB/OBJ/FBX', '✨ 纹理：4K高清'],
      recommended: '🏆 追求极致质量的首选',
    },
  },
  {
    id: 'hunyuan3d-cloud-express',
    icon: '⚡',
    label: 'HY-3D-Express 极速版',
    desc: '国际站 - 极速生成',
    version: 'HY-3D-Express',
    badges: [
      { text: '极速', color: 'cyan' },
      { text: '国际站', color: 'purple' },
    ],
    endpoint: '/api/v1/experimental/huggingface/upload',
    costPerUse: 1,
    estimatedTime: '10-20秒',
    tokenCost: '~25,000 Tokens/次',
    disabled: false,
    disableReason: '',
    details: {
      title: '⚡ HY-3D-Express 极速版 (腾讯混元3D国际站)',
      mainUse: '快速原型验证与批量生成',
      scenarios: ['✅ 快速验证', '✅ 批量生成', '✅ AR/VR预览', '✅ 社交媒体'],
      features: ['⚡ 速度：10-20秒', '🎨 质量：中(85分)', '💾 格式：GLB', '🌐 国际站'],
      recommended: '🇺🇳 超快速原型验证',
    },
  },
];

// 3D模型预览组件（修复 race condition：生成成功但文件未立即可下载）
const ModelPreview: React.FC<{ url: string }> = ({ url }) => {
  // 阶段：checking（URL 预检，解决 404 race）/ loading（GLB 下载解析）/ error（失败）
  const [phase, setPhase] = useState<'checking' | 'loading' | 'error'>('checking');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [retryNonce, setRetryNonce] = useState(0);
  const [checkProgress, setCheckProgress] = useState(0);
  const MAX_AUTO_RETRIES = 10;
  const CHECK_INTERVAL_MS = 1200;

  // 阶段1：URL 预检（HEAD 请求探测文件是否就绪）
  // 后端 GLB 文件写完到静态服务可访问之间有秒级延迟，
  // 没有这层预检就会立刻触发 useGLTF 404 → 显示「加载失败」。
  useEffect(() => {
    let cancelled = false;
    let attempt = 0;

    const checkUrl = async () => {
      while (attempt < MAX_AUTO_RETRIES && !cancelled) {
        try {
          // 改用 GET Range[0-0]：HEAD 在很多 StaticFiles/CDN 场景下不稳，
          // GET Range 既能验证可访问（拿 0 字节不浪费流量），也能穿透代理层。
          // 接受 200/206/416（服务器响应了即代表文件就绪）。
          const resp = await fetch(url, {
            method: 'GET',
            headers: { Range: 'bytes=0-0' },
            cache: 'no-store',
          });
          if (resp.ok || resp.status === 206 || resp.status === 416) {
            if (!cancelled) setPhase('loading');
            return;
          }
          // 真正的 4xx 错误：打印出来便于排查
          if (resp.status >= 400 && resp.status < 500) {
            console.warn(`[ModelPreview] 资源未就绪 status=${resp.status} url=${url}`);
          }
        } catch (e) {
          // 网络错误继续重试（最后一轮打印，便于排查）
          if (attempt === MAX_AUTO_RETRIES - 1) {
            console.error(`[ModelPreview] 探测失败 url=${url}`, e);
          }
        }
        attempt++;
        if (!cancelled) {
          setCheckProgress(Math.round((attempt / MAX_AUTO_RETRIES) * 100));
        }
        await new Promise((r) => setTimeout(r, CHECK_INTERVAL_MS));
      }
      if (!cancelled) {
        setPhase('error');
        setErrorMsg('模型文件准备超时（生成已完成但下载链接未就绪）');
      }
    };
    checkUrl();
    return () => {
      cancelled = true;
    };
  }, [url, retryNonce]);

  const handleRetry = () => {
    setPhase('checking');
    setErrorMsg('');
    setCheckProgress(0);
    setRetryNonce((n) => n + 1);
  };

  // 阶段1：URL 预检中
  if (phase === 'checking') {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(255, 255, 255, 0.95)',
          borderRadius: 8,
          padding: 24,
        }}
      >
        <Spin size="large" />
        <div style={{ marginTop: 16, color: '#333', fontSize: 14, fontWeight: 500 }}>
          正在从腾讯混元云下载模型到本地服务器...
        </div>
        <div style={{ marginTop: 6, color: '#999', fontSize: 12, textAlign: 'center' }}>
          高清晰度模型（150 万面）首次加载 15-30MB，预计 5-15 秒
        </div>
        <div style={{ marginTop: 20, width: 260 }}>
          <Progress percent={checkProgress} size="small" status="active" />
        </div>
      </div>
    );
  }

  // 阶段3：失败
  if (phase === 'error') {
    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'rgba(255, 255, 255, 0.95)',
          borderRadius: 8,
          padding: 24,
        }}
      >
        <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
        <div style={{ color: '#ff4d4f', fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
          {errorMsg}
        </div>
        <div style={{ color: '#999', fontSize: 13, marginBottom: 16, textAlign: 'center' }}>
          云端文件已生成，但后端到浏览器的链路暂未就绪。可重试或稍等几秒。
        </div>
        <Button type="primary" onClick={handleRetry}>
          重试
        </Button>
      </div>
    );
  }

  // 阶段2：URL 已就绪，进入 GLB 下载与渲染
  return (
    <div style={{ width: '100%', height: '100%', position: 'relative' }}>
      <Canvas
        camera={{ position: [0, 0, 3], fov: 50 }}
        style={{ width: '100%', height: '100%' }}
        gl={{ antialias: true, preserveDrawingBuffer: false }}
        onError={(error) => {
          console.error('[Canvas] WebGL error:', error);
          setPhase('error');
          setErrorMsg('WebGL 渲染失败');
        }}
      >
        <ambientLight intensity={0.6} />
        <directionalLight position={[10, 10, 5]} intensity={1} />
        <directionalLight position={[-10, -10, -5]} intensity={0.3} />
        <pointLight position={[0, 5, 0]} intensity={0.5} />
        <OrbitControls
          autoRotate
          enableDamping
          dampingFactor={0.05}
          minDistance={0.5}
          maxDistance={10}
        />
        <Suspense fallback={null}>
          <GLBModel url={url} />
        </Suspense>
      </Canvas>
      {/* drei 内置进度显示 GLB 下载百分比 */}
      <GlbProgressOverlay />
    </div>
  );
};

// 子组件：useGLTF 是 React Hook，必须在顶层无条件调用，不能 try/catch
const GLBModel: React.FC<{ url: string }> = ({ url }) => {
  const gltf = useGLTF(url);
  if (!gltf || !gltf.scene) return null;

  const box = new THREE.Box3().setFromObject(gltf.scene);
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z);
  const scale = maxDim > 0 ? 2 / maxDim : 1;

  const clonedScene = gltf.scene.clone();
  clonedScene.position.sub(center);
  clonedScene.scale.setScalar(scale);
  return <primitive object={clonedScene} />;
};

// 显示 GLB 下载进度（drei useProgress）
const GlbProgressOverlay: React.FC = () => {
  const { progress, active } = useProgress();
  if (!active) return null;
  return (
    <div
      style={{
        position: 'absolute',
        top: 12,
        left: 12,
        right: 12,
        padding: '8px 14px',
        background: 'rgba(0, 0, 0, 0.7)',
        color: '#fff',
        borderRadius: 6,
        fontSize: 12,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        pointerEvents: 'none',
      }}
    >
      <Spin size="small" />
      <div style={{ flex: 1 }}>
        正在下载 GLB 模型 · {progress.toFixed(0)}%
      </div>
    </div>
  );
};

/**
 * 解析 estimatedTime 字符串（"30-60秒" / "60-120秒" / "10-20秒"）
 * 返回预估时长的中间值（秒）
 */
function parseEstimatedSeconds(estimatedTime: string): number {
  const match = estimatedTime.match(/(\d+)\s*[-~]\s*(\d+)/);
  if (!match) {
    // 兼容 "30秒" 这种单值情况
    const single = estimatedTime.match(/(\d+)/);
    return single ? parseInt(single[1], 10) : 60;
  }
  // 取范围中位数，更贴近用户预期
  return Math.round((parseInt(match[1], 10) + parseInt(match[2], 10)) / 2);
}

/** 把秒数格式化为「X秒」或「M分SS秒」 */
function formatElapsed(seconds: number): string {
  if (seconds < 60) return `${seconds}秒`;
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s === 0 ? `${m}分` : `${m}分${s}秒`;
}

function checkImageResolution(file: File, callback: (width: number, height: number) => void) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    callback(img.naturalWidth, img.naturalHeight);
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

export const ProfessionalGenerationPage: React.FC = () => {
  const [currentModel, setCurrentModel] = useState<string>('hunyuan3d-cloud');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewImage, setPreviewImage] = useState<string>('');
  const [showUploadArea, setShowUploadArea] = useState(true); // 控制上传区域显示
  
  // ---- 多视角图片状态 ----
  const [imageMode, setImageMode] = useState<'single' | 'multi'>('single');
  const MAIN_VIEWS = [
    { key: 'front', label: '正面视图', required: true, desc: '主图（正面）' },
    { key: 'back', label: '背面视图', required: false, desc: '背面' },
    { key: 'left', label: '左侧视图', required: false, desc: '左侧' },
    { key: 'right', label: '右侧视图', required: false, desc: '右侧' },
  ] as const;
  const EXTRA_VIEWS = [
    { key: 'top', label: '顶视图', required: false, desc: '顶视图（仅3.1版支持）' },
    { key: 'bottom', label: '底视图', required: false, desc: '底视图（仅3.1版支持）' },
    { key: 'left_front', label: '左前45°', required: false, desc: '左前45°视图（仅3.1版支持）' },
    { key: 'right_front', label: '右前45°', required: false, desc: '右前45°视图（仅3.1版支持）' },
  ] as const;
  const [multiViewFiles, setMultiViewFiles] = useState<Record<string, File | null>>({
    front: null, back: null, left: null, right: null,
    top: null, bottom: null, left_front: null, right_front: null
  });
  const [multiViewPreviews, setMultiViewPreviews] = useState<Record<string, string>>({
    front: '', back: '', left: '', right: '',
    top: '', bottom: '', left_front: '', right_front: ''
  });
  const [extraViewsModalVisible, setExtraViewsModalVisible] = useState(false);
  
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);             // 已用秒数（每秒自增）
  const [estimatedTotalSec, setEstimatedTotalSec] = useState(0); // 模型预计总耗时（秒）
  const [generatedUrl, setGeneratedUrl] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<string>('');
  const [imageSizeWarning, setImageSizeWarning] = useState<string>(''); // 分辨率超限警告
  const uploadRef = useRef<any>(null);
  const pollTimerRef = useRef<any>(null);
  const elapsedTimerRef = useRef<any>(null);                   // 已用时长计时器
  const startTimeRef = useRef<number>(0);                       // 任务开始时间戳
  const currentTaskIdRef = useRef<string | null>(null);         // ★ 当前生成任务ID（持久化恢复用）
  
  // 使用统计 - 从后端API获取（额度由腾讯云API直接管理）
  const [usedQuota, setUsedQuota] = useState<number>(0);
  // quotaLoading 状态暂未在UI中使用，保留setQuotaLoading调用以便将来扩展
  
  // 示例图片抽屉
  const [examplesDrawerVisible, setExamplesDrawerVisible] = useState(false);

  // ==================== 生成任务持久化（自动保存 + 刷新恢复） ====================
  
  /** 核心状态变化时自动持久化 */
  useEffect(() => {
    if (loading || generatedUrl || error) {
      persistGenerationTask({
        taskId: currentTaskIdRef.current,
        modelId: currentModel,
        imageUrl: previewImage || null,
        status: loading ? 'generating' : (generatedUrl ? 'success' : (error ? 'error' : 'idle')),
        generatedUrl: generatedUrl || null,
        statusText,
        errorMessage: error || null,
        startedAt: startTimeRef.current || null,
      });
    }
  }, [loading, generatedUrl, error, currentModel, previewImage, statusText]);

  /** 页面加载时恢复进行中的任务（刷新后自动重连轮询） */
  useEffect(() => {
    const saved = getGenerationTask();
    if (!saved || saved.status === 'idle' || saved.status === 'success') return;

    // 恢复 UI 状态
    setCurrentModel(saved.modelId);
    if (saved.imageUrl) setPreviewImage(saved.imageUrl);
    if (saved.statusText) setStatusText(saved.statusText);
    if (saved.errorMessage) setError(saved.errorMessage);
    setLoading(saved.status === 'generating');
    setGeneratedUrl(saved.generatedUrl || '');
    
    if (saved.startedAt) {
      startTimeRef.current = saved.startedAt;
      // 恢复已耗时
      const elapsedSoFar = Math.floor((Date.now() - saved.startedAt) / 1000);
      setElapsedSec(elapsedSoFar);
      // 重启计时器
      elapsedTimerRef.current = setInterval(() => {
        setElapsedSec(prev => prev + 1);
      }, 1000);
    }

    // 如果任务仍在进行中，重新启动轮询
    if (saved.taskId && saved.status === 'generating') {
      currentTaskIdRef.current = saved.taskId;
      
      // 根据模型类型选择对应的轮询函数
      if (['hunyuan3d-cloud', 'hunyuan3d-pro', 'hunyuan3d-express'].includes(saved.modelId)) {
        pollTaskStatus(saved.taskId);       // 腾讯混元轮询
      } else {
        pollGenerationStatus(saved.taskId); // 其他引擎轮询
      }
    }
  }, []); // 仅组件挂载时执行一次

  // ==================== 模型API配置状态（动态获取） ====================
  const [modelApiStatus, setModelApiStatus] = useState<Record<string, {
    configured: boolean;
    available: boolean;
    missingKeys: string[];
    enabled: boolean;
  }>>({});

  // 帮助指引折叠状态
  const [helpExpanded, setHelpExpanded] = useState(false);

  // 页面加载时获取模型可用性状态
  const fetchModelApiStatus = async () => {
    try {
      const token = localStorage.getItem('access_token');
      const response = await fetch(buildApiUrl('/api/v1/settings/available-models'), {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {},
      });
      if (response.ok) {
        const data = await response.json();
        const statusMap: Record<string, any> = {};
        for (const model of data.models || []) {
          statusMap[model.id] = {
            configured: model.configured,
            available: model.available,
            missingKeys: model.missing_keys || [],
            enabled: model.enabled,
            endpoint: model.endpoint,
            apiCategory: model.api_category,
          };
        }
        setModelApiStatus(statusMap);
        console.log('[Generation] Model API status loaded:', statusMap);
      }
    } catch (e) {
      console.warn('[Generation] Failed to fetch model API status:', e);
    }
  };

  // 检查模型是否可用（已配置API密钥且已启用）
  const isModelAvailable = (modelId: string): boolean => {
    const status = modelApiStatus[modelId];
    if (!status) {
      // 尝试匹配父模型（如 hunyuan3d-cloud-pro 查找 hunyuan3d-cloud）
      const parentMatch = Object.keys(modelApiStatus).find(k => modelId.startsWith(k));
      if (parentMatch) {
        return modelApiStatus[parentMatch].available;
      }
      return true; // 尚未加载状态，默认可用
    }
    return status.available;
  };

  // 获取模型配置状态提示
  const getModelConfigTip = (modelId: string): string | null => {
    const status = modelApiStatus[modelId];
    if (!status) {
      // 尝试匹配父模型
      const parentMatch = Object.keys(modelApiStatus).find(k => modelId.startsWith(k));
      if (parentMatch) {
        const parentStatus = modelApiStatus[parentMatch];
        if (!parentStatus.configured && parentStatus.missingKeys.length > 0) {
          return `需配置: ${parentStatus.missingKeys.join(', ')}`;
        }
        if (!parentStatus.enabled) return '已禁用';
        return null;
      }
      return null;
    }
    if (!status.configured && status.missingKeys.length > 0) {
      return `需配置: ${status.missingKeys.join(', ')}`;
    }
    if (!status.enabled) return '已禁用';
    return null;
  };

  useEffect(() => {
    // 页面加载时获取真实使用统计
    fetchUsageStats();
    // 获取模型API配置状态
    fetchModelApiStatus();
    
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  // 从后端获取使用统计
  const fetchUsageStats = async () => {
    // setQuotaLoading(true);  // 暂未在UI中使用加载状态
    try {
      const token = localStorage.getItem('access_token');
      
      // 检查是否已登录
      if (!token) {
        console.warn('User not logged in, skipping stats fetch');
        setUsedQuota(0);
        return;
      }
      
      const response = await fetch(buildApiUrl('/api/v1/quota/balance'), {
        headers: {
          'Authorization': `Bearer ${token}`,
        },
      });
      
      // 处理401未授权错误
      if (response.status === 401) {
        console.warn('Token expired or invalid, user needs to login');
        message.warning('登录已过期，请重新登录');
        // 清除无效token
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        // 延迟跳转到登录页
        setTimeout(() => {
          window.location.href = '/admin/login';
        }, 2000);
        return;
      }
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      
      const result = await response.json();
      
      if (result.success && result.data) {
        setUsedQuota(result.data.used_quota || 0);
        console.log(`[Quota] 从后端加载: 已使用=${result.data.used_quota || 0} 次`);
      }
    } catch (err: any) {
      console.error('Failed to fetch usage stats:', err);
      // 不显示错误提示，使用默认值
      setUsedQuota(0);
    } finally {
      // setQuotaLoading(false);  // 暂未在UI中使用加载状态
    }
  };

  const selectModel = (modelId: string) => {
    // 检查是否停用的模型
    const selectedModel = PROFESSIONAL_MODELS.find(m => m.id === modelId);
    if (selectedModel?.disabled) {
      message.warning('该模型版本即将开放，敬请期待！');
      return;
    }
    setCurrentModel(modelId);
  };

  const handleUploadChange = (info: any) => {
    const { fileList: newFileList } = info;
    if (newFileList.length > 0 && newFileList[0].originFileObj) {
      const file = newFileList[0].originFileObj as File;
      setSelectedFile(file);
      
      const reader = new FileReader();
      reader.onload = (event) => {
        setPreviewImage(event.target?.result as string);
      };
      reader.readAsDataURL(file);

      // 检测图片分辨率，超过腾讯混元3D限制（5000px）时给出提示
      setImageSizeWarning('');
      checkImageResolution(file, (w: number, h: number) => {
        if (w > 5000 || h > 5000) {
          setImageSizeWarning(
            `⚠️ 您上传的图片分辨率为 ${w}x${h}，其中一边超过腾讯混元3D API 上限 5000px。` +
            `系统将自动等比缩放后处理，不影响图片内容。` +
            `建议使用单边不超过 5000px 的图片以获得最佳生成效果。`
          );
        }
      });
      
      // 选择图片后隐藏上传区域
      setShowUploadArea(false);
    } else {
      setSelectedFile(null);
      setPreviewImage('');
      setImageSizeWarning('');
      // 清除图片后显示上传区域
      setShowUploadArea(true);
    }
    setGeneratedUrl('');
    setError('');
    setSuccess('');
    // ★ 用户更换图片时清除持久化任务
    clearGenerationTask();
  };

  // ---- 多视角图片上传处理 ----
  const handleMultiViewUpload = (viewKey: string) => {
    // 创建一个隐藏的file input
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (e: any) => {
      const file = e.target?.files?.[0];
      if (file) {
        const reader = new FileReader();
        reader.onload = (event) => {
          setMultiViewFiles(prev => ({ ...prev, [viewKey]: file }));
          setMultiViewPreviews(prev => ({ ...prev, [viewKey]: event.target?.result as string }));
          
          // 如果是front视图，同步到selectedFile（兼容生成逻辑）
          if (viewKey === 'front') {
            setSelectedFile(file);
            setPreviewImage(event.target?.result as string);
            setShowUploadArea(false);
          }
        };
        reader.readAsDataURL(file);
        
        // 多视角图片也检测分辨率
        checkImageResolution(file, (w: number, h: number) => {
          if (w > 5000 || h > 5000) {
            setImageSizeWarning(
              `⚠️ 「${viewKey}」视图图片分辨率为 ${w}x${h}，其中一边超过腾讯混元3D API 上限 5000px。` +
              `系统将自动等比缩放后处理。`
            );
          }
        });
      }
    };
    input.click();
  };

  // 移除多视角图片
  const handleRemoveMultiView = (viewKey: string) => {
    setMultiViewFiles(prev => ({ ...prev, [viewKey]: null }));
    setMultiViewPreviews(prev => ({ ...prev, [viewKey]: '' }));
    if (viewKey === 'front') {
      setSelectedFile(null);
      setPreviewImage('');
      // 检查是否还有其他视图保留
      const hasOther = Object.entries(multiViewFiles).some(([k, v]) => k !== 'front' && v);
      if (!hasOther) {
        setShowUploadArea(true);
      }
    }
  };

  const handleExampleClick = async (imageName: string) => {
    try {
      const imagePath = `/app/example_images/${imageName}`;
      const response = await fetch(imagePath);
      if (!response.ok) {
        throw new Error('图片加载失败');
      }
      const blob = await response.blob();
      const file = new File([blob], imageName, { type: 'image/png' });
      setSelectedFile(file);
      
      const reader = new FileReader();
      reader.onload = (event) => {
        setPreviewImage(event.target?.result as string);
      };
      reader.readAsDataURL(file);
      
      // 选择示例图片后隐藏上传区域
      setShowUploadArea(false);
      
      setGeneratedUrl('');
      setError('');
      setSuccess('');
    } catch (err: any) {
      setError('加载示例图片失败：' + (err.message || '未知错误'));
    }
  };

  const startGeneration = async () => {
    if (imageMode === 'single') {
      if (!selectedFile) {
        setError('请先选择图片');
        return;
      }
    } else {
      // 多图模式：front必须上传
      if (!multiViewFiles.front) {
        setError('请至少上传正面视图图片');
        return;
      }
    }

    const model = PROFESSIONAL_MODELS.find(m => m.id === currentModel);
    if (!model) {
      setError('无效的模型选择');
      return;
    }

    setLoading(true);
    setProgress(0);
    setStatusText('正在上传图片...');
    setGeneratedUrl('');
    setError('');
    setSuccess('');
    setElapsedSec(0);
    // 启动已用时长计时器（每秒自增，与轮询器解耦）
    startTimeRef.current = Date.now();
    if (elapsedTimerRef.current) clearInterval(elapsedTimerRef.current);
    elapsedTimerRef.current = setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1000);
    // 设置模型预估总耗时（用于显示 "已用 X秒 / 预估 Y秒"）
    setEstimatedTotalSec(parseEstimatedSeconds(model.estimatedTime));

    try {
      const formData = new FormData();
      
      // 单图模式：发送主图
      if (imageMode === 'single') {
        formData.append('file', selectedFile!);
      } else {
        // 多图模式：发送所有图片
        formData.append('file', multiViewFiles.front!);
        
        // 附加多视角图片（全部8视角）
        const extraViewKeys = ['left', 'right', 'back', 'top', 'bottom', 'left_front', 'right_front'] as const;
        for (const viewKey of extraViewKeys) {
          if (multiViewFiles[viewKey]) {
            formData.append(`multi_view_images[${viewKey}]`, multiViewFiles[viewKey]!);
          }
        }
        
        // 开启PBR材质
        formData.append('enable_pbr', 'true');
      }
      
      formData.append('model_version', model.version);

      // 使用模型特定的端点（动态端点）
      const endpoint = model.endpoint || '/api/v1/experimental/huggingface/upload';
      console.log('[Generation] Using endpoint:', endpoint, 'for model:', model.id);

      const response = await fetch(buildApiUrl(endpoint), {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${localStorage.getItem('access_token')}`,
        },
        body: formData,
      });

      // 处理401未授权错误
      if (response.status === 401) {
        message.warning('登录已过期，请重新登录');
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        setTimeout(() => {
          window.location.href = '/admin/login';
        }, 2000);
        setLoading(false);
        return;
      }

      // 处理APIDisabled错误
      if (response.status === 503) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.detail || '该模型服务暂不可用，请先配置API密钥');
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }

      const result = await response.json();
      // 支持两种响应格式：task_id（experimental API）和 uid（generation API）
      const taskId = result.task_id || result.uid;
      if (!taskId) {
        throw new Error('服务端未返回任务ID');
      }
      // ★ 保存 taskId 到 ref，供持久化使用
      currentTaskIdRef.current = taskId;
      setSuccess('任务已提交，正在生成3D模型...');
      
      // 不再前端扣费，额度由云端API直接管理
      fetchUsageStats();
      
      // 根据模型类型选择轮询方式
      if (result.task_id) {
        pollTaskStatus(taskId); // experimental API 轮询
      } else {
        pollGenerationStatus(taskId); // generation API 轮询
      }

    } catch (err: any) {
      setError('生成失败：' + (err.message || '未知错误'));
      setLoading(false);
    }
  };

  const pollTaskStatus = (taskId: string) => {
    setStatusText('正在生成3D模型...');

    let retryCount = 0;
    const maxRetries = 180; // 5秒/次 × 180 = 15分钟（覆盖后端 5-10 分钟 + 网络延迟）

    pollTimerRef.current = setInterval(async () => {
      try {
        retryCount++;

        if (retryCount > maxRetries) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          const totalElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setError(`生成超时（已等待 ${formatElapsed(totalElapsed)}），请稍后重试`);
          setLoading(false);
          return;
        }
        
        const response = await fetch(buildApiUrl(`/api/v1/experimental/task/${taskId}`), {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('access_token')}`,
          },
        });
        
        // 处理401未授权错误
        if (response.status === 401) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          message.warning('登录已过期，请重新登录');
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          setTimeout(() => {
            window.location.href = '/admin/login';
          }, 2000);
          setLoading(false);
          return;
        }
        
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        
        const taskStatus = await response.json();
        
        // 更新进度
        if (taskStatus.progress !== undefined) {
          setProgress(taskStatus.progress);
        }

        // 实时更新状态消息 + 已用时间（让用户清楚看到到底用了多久）
        const currentElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
        const elapsedText = formatElapsed(currentElapsed);
        const estimatedText = estimatedTotalSec > 0 ? ` / 预估 ${formatElapsed(estimatedTotalSec)}` : '';
        if (taskStatus.message) {
          setStatusText(`${taskStatus.message}  ·  ⏱️ 已用 ${elapsedText}${estimatedText}`);
        } else {
          setStatusText(`正在生成3D模型  ·  ⏱️ 已用 ${elapsedText}${estimatedText}`);
        }
        
        // 检查是否完成
        if (taskStatus.status === 'completed') {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setProgress(100);
          const totalElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setStatusText(`生成完成！耗时 ${formatElapsed(totalElapsed)}`);
          
          // 构建下载URL
          const modelUrl = buildApiUrl(`/api/v1/experimental/download/${taskId}`);
          setGeneratedUrl(modelUrl);
          setSuccess('🎉 3D模型生成成功！');
          setLoading(false);
          // ★ 持久化成功状态
          persistGenerationTask({ status: 'success', generatedUrl: modelUrl, statusText: `生成完成！耗时 ${formatElapsed(totalElapsed)}` });
          
          console.log('[ProfessionalGeneration] Model generated successfully:', modelUrl);
        }
        
        // 检查是否失败
        if (taskStatus.status === 'failed') {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setError(`生成失败：${taskStatus.message || '未知错误'}`);
          setLoading(false);
          // ★ 持久化失败状态
          persistGenerationTask({ status: 'error', errorMessage: `生成失败：${taskStatus.message || '未知错误'}` });
        }
      } catch (err: any) {
        console.error('[ProfessionalGeneration] Poll error:', err);

        // 如果是网络错误，继续重试
        if (retryCount < maxRetries) {
          console.log(`[ProfessionalGeneration] Retry ${retryCount}/${maxRetries}`);
        } else {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setError('获取状态失败：' + (err.message || '未知错误'));
          setLoading(false);
        }
      }
    }, 5000); // 每5秒轮询一次（与后端轮询节奏对齐，大幅减少服务器压力）
  };

  // ==================== Generation API 轮询（用于 sf3d/triposr/instantmesh/trellis2/gamba/tongyi3d） ====================
  const pollGenerationStatus = (uid: string) => {
    setStatusText('正在生成3D模型...');
    
    let retryCount = 0;
    const maxRetries = 180;
    
    pollTimerRef.current = setInterval(async () => {
      try {
        retryCount++;
        
        if (retryCount > maxRetries) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          const totalElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setError(`生成超时（已等待 ${formatElapsed(totalElapsed)}），请稍后重试`);
          setLoading(false);
          return;
        }

        const response = await fetch(buildApiUrl(`/api/v1/generation/status/${uid}`), {
          headers: {
            'Authorization': `Bearer ${localStorage.getItem('access_token')}`,
          },
        });

        if (response.status === 401) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          message.warning('登录已过期，请重新登录');
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          setTimeout(() => { window.location.href = '/admin/login'; }, 2000);
          setLoading(false);
          return;
        }

        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const genStatus = await response.json();

        if (genStatus.progress !== undefined) setProgress(genStatus.progress);

        // 实时更新状态消息 + 已用时间
        const currentElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
        const elapsedText = formatElapsed(currentElapsed);
        const estimatedText = estimatedTotalSec > 0 ? ` / 预估 ${formatElapsed(estimatedTotalSec)}` : '';
        if (genStatus.message) {
          setStatusText(`${genStatus.message}  ·  ⏱️ 已用 ${elapsedText}${estimatedText}`);
        } else {
          setStatusText(`正在生成3D模型  ·  ⏱️ 已用 ${elapsedText}${estimatedText}`);
        }
        
        if (genStatus.status === 'completed') {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setProgress(100);
          const totalElapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
          setStatusText(`生成完成！耗时 ${formatElapsed(totalElapsed)}`);
          
          const modelUrl = buildApiUrl(`/api/v1/generation/download/${uid}`);
          setGeneratedUrl(modelUrl);
          setSuccess('🎉 3D模型生成成功！');
          setLoading(false);
          // ★ 持久化成功状态（其他引擎）
          persistGenerationTask({ status: 'success', generatedUrl: modelUrl, statusText: `生成完成！耗时 ${formatElapsed(totalElapsed)}` });
        }
        
        if (genStatus.status === 'failed') {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setError(`生成失败：${genStatus.message || '未知错误'}`);
          setLoading(false);
          // ★ 持久化失败状态（其他引擎）
          persistGenerationTask({ status: 'error', errorMessage: `生成失败：${genStatus.message || '未知错误'}` });
        }
      } catch (err: any) {
        if (retryCount >= maxRetries) {
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          if (elapsedTimerRef.current) {
            clearInterval(elapsedTimerRef.current);
            elapsedTimerRef.current = null;
          }
          setError('获取状态失败：' + (err.message || '未知错误'));
          setLoading(false);
        }
      }
    }, 5000); // 每5秒轮询一次（与后端轮询节奏对齐，大幅减少服务器压力）
  };

  const handleDownload = () => {
    if (generatedUrl) {
      window.open(generatedUrl, '_blank');
    }
  };

  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => setError(''), 5000);
      return () => clearTimeout(timer);
    }
  }, [error]);

  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(''), 5000);
      return () => clearTimeout(timer);
    }
  }, [success]);

  // 组件卸载时清理所有计时器，避免内存泄漏
  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (elapsedTimerRef.current) {
        clearInterval(elapsedTimerRef.current);
        elapsedTimerRef.current = null;
      }
    };
  }, []);

  const currentModelConfig = PROFESSIONAL_MODELS.find(m => m.id === currentModel);

  return (
    <div style={styles.mainLayout}>
      {/* 顶部额度信息栏 - 增强版：含混元3D官方指引链接 */}
      <div style={styles.quotaBar}>
        <div style={styles.quotaInfo}>
          <SafetyCertificateOutlined style={{ fontSize: 20, color: '#1677ff', marginRight: 8 }} />
          <span style={{ fontWeight: 700, fontSize: 15, marginRight: 20, color: '#1a1a1a' }}>腾讯混元3D 官方API</span>
          
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Tag color="blue" icon={<ThunderboltOutlined />} style={{ fontSize: 12 }}>腾讯云官方</Tag>
            <Tag color="green" icon={<SafetyCertificateOutlined />} style={{ fontSize: 12 }}>真实效果</Tag>
            
            {/* 官方指引链接 */}
            <div style={{ borderLeft: '1px solid #d9d9d9', paddingLeft: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
              <span style={{ fontSize: 12, color: '#666', fontWeight: 500 }}>| 指引：</span>
              <a
                href="https://cloud.tencent.com/product/hunyuan3d"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 12, color: '#1677ff', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, fontWeight: 500 }}
                title="混元3D产品首页"
              >
                产品介绍
                <svg viewBox="0 0 1024 1024" width="12" height="12" fill="#1677ff"><path d="M853.333333 469.333333H300.8L533.333333 236.8c16-16 16-42.666667 0-59.733333-16-16-42.666667-16-59.733333 0L183.466667 467.2c-8.533333 8.533333-12.8 19.2-12.8 29.866667s4.266667 21.333333 12.8 29.866666l290.133333 290.133334c8.533333 8.533333 19.2 12.8 29.866667 12.8s21.333333-4.266667 29.866666-12.8c16-16 16-42.666667 0-59.733334l-232.533333-232.533333H853.333333c23.466667 0 42.666667-19.2 42.666667-42.666667s-19.2-42.666667-42.666667-42.666666z" transform="rotate(-45 512 497)"/></svg>
              </a>
              <a
                href="https://console.cloud.tencent.com/cam/capi"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 12, color: '#fa8c16', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, fontWeight: 500 }}
                title="前往腾讯云控制台获取 SecretId/SecretKey"
              >
                获取密钥
                <svg viewBox="0 0 1024 1024" width="12" height="12" fill="#fa8c16"><path d="M853.333333 469.333333H300.8L533.333333 236.8c16-16 16-42.666667 0-59.733333-16-16-42.666667-16-59.733333 0L183.466667 467.2c-8.533333 8.533333-12.8 19.2-12.8 29.866667s4.266667 21.333333 12.8 29.866666l290.133333 290.133334c8.533333 8.533333 19.2 12.8 29.866667 12.8s21.333333-4.266667 29.866666-12.8c16-16 16-42.666667 0-59.733334l-232.533333-232.533333H853.333333c23.466667 0 42.666667-19.2 42.666667-42.666667s-19.2-42.666667-42.666667-42.666666z" transform="rotate(-45 512 497)"/></svg>
              </a>
              <a
                href="https://cloud.tencent.com/document/product/1804"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 12, color: '#1677ff', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, fontWeight: 500 }}
                title="混元3D API开发文档"
              >
                API文档
                <svg viewBox="0 0 1024 1024" width="12" height="12" fill="#1677ff"><path d="M853.333333 469.333333H300.8L533.333333 236.8c16-16 16-42.666667 0-59.733333-16-16-42.666667-16-59.733333 0L183.466667 467.2c-8.533333 8.533333-12.8 19.2-12.8 29.866667s4.266667 21.333333 12.8 29.866666l290.133333 290.133334c8.533333 8.533333 19.2 12.8 29.866667 12.8s21.333333-4.266667 29.866666-12.8c16-16 16-42.666667 0-59.733334l-232.533333-232.533333H853.333333c23.466667 0 42.666667-19.2 42.666667-42.666667s-19.2-42.666667-42.666667-42.666666z" transform="rotate(-45 512 497)"/></svg>
              </a>
              <a
                href="https://cloud.tencent.com/document/product/1804/120757"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 12, color: '#1677ff', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, fontWeight: 500 }}
                title="混元3D快速入门指南"
              >
                快速入门
                <svg viewBox="0 0 1024 1024" width="12" height="12" fill="#1677ff"><path d="M853.333333 469.333333H300.8L533.333333 236.8c16-16 16-42.666667 0-59.733333-16-16-42.666667-16-59.733333 0L183.466667 467.2c-8.533333 8.533333-12.8 19.2-12.8 29.866667s4.266667 21.333333 12.8 29.866666l290.133333 290.133334c8.533333 8.533333 19.2 12.8 29.866667 12.8s21.333333-4.266667 29.866666-12.8c16-16 16-42.666667 0-59.733334l-232.533333-232.533333H853.333333c23.466667 0 42.666667-19.2 42.666667-42.666667s-19.2-42.666667-42.666667-42.666666z" transform="rotate(-45 512 497)"/></svg>
              </a>
              <a
                href="/admin/settings/api-keys"
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 12, color: '#52c41a', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 2, fontWeight: 600 }}
                title="在本系统中配置API密钥"
              >
                配置密钥
                <svg viewBox="0 0 1024 1024" width="12" height="12" fill="#52c41a"><path d="M853.333333 469.333333H300.8L533.333333 236.8c16-16 16-42.666667 0-59.733333-16-16-42.666667-16-59.733333 0L183.466667 467.2c-8.533333 8.533333-12.8 19.2-12.8 29.866667s4.266667 21.333333 12.8 29.866666l290.133333 290.133334c8.533333 8.533333 19.2 12.8 29.866667 12.8s21.333333-4.266667 29.866666-12.8c16-16 16-42.666667 0-59.733334l-232.533333-232.533333H853.333333c23.466667 0 42.666667-19.2 42.666667-42.666667s-19.2-42.666667-42.666667-42.666666z" transform="rotate(-45 512 497)"/></svg>
              </a>
            </div>
          </div>
        </div>
        
        <div style={styles.quotaStats}>
          <div style={{ ...styles.quotaItem, background: 'rgba(22, 119, 255, 0.06)', padding: '4px 12px', borderRadius: 6 }}>
            <span style={{ ...styles.quotaLabel, color: '#1677ff' }}>本月已使用：</span>
            <span style={{ ...styles.quotaValue, color: '#1677ff' }}>{usedQuota} 次</span>
          </div>
          <div style={styles.quotaItem}>
            <Tag color="blue" icon={<SafetyCertificateOutlined />} style={{ fontSize: 11 }}>由腾讯云API直接计费</Tag>
          </div>
        </div>
      </div>

      {/* 混元3D API配置帮助 - 未配置时只显示图标，点击展开 */}
      {(() => {
        const hunyuanStatus = modelApiStatus['hunyuan3d-cloud'];
        const isHunyuanConfigured = hunyuanStatus && hunyuanStatus.configured;
        if (isHunyuanConfigured) return null;
        return (
          <div style={{ position: 'relative', flexShrink: 0 }}>
            {!helpExpanded ? (
              <div
                onClick={() => setHelpExpanded(true)}
                style={styles.helpIconFloat}
                title="腾讯混元3D API 配置指引"
              >
                <QuestionCircleOutlined style={{ fontSize: 20, color: '#fff' }} />
              </div>
            ) : (
              <div style={styles.hunyuanGuideBanner}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                  <div style={{
                    width: 36, height: 36,
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, #fa8c16, #fa541c)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    flexShrink: 0,
                    marginTop: 2,
                  }}>
                    <span style={{ fontSize: 18, color: 'white' }}>🔑</span>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, color: '#333' }}>
                        腾讯混元3D API 还未配置 — 请按以下步骤获取密钥
                      </div>
                      <CloseOutlined
                        style={{ fontSize: 14, color: '#999', cursor: 'pointer', marginLeft: 12 }}
                        onClick={() => setHelpExpanded(false)}
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={styles.guideNumber}>1</span>
                        <span style={{ fontSize: 12, color: '#555' }}>登录</span>
                        <a href="https://console.cloud.tencent.com/hunyuan3d" target="_blank" rel="noopener noreferrer"
                           style={{ fontSize: 12, color: '#1677ff', fontWeight: 600, textDecoration: 'none' }}>
                          腾讯混元3D控制台 →
                        </a>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={styles.guideNumber}>2</span>
                        <span style={{ fontSize: 12, color: '#555' }}>开通混元3D服务，前往</span>
                        <a href="https://console.cloud.tencent.com/cam/capi" target="_blank" rel="noopener noreferrer"
                           style={{ fontSize: 12, color: '#fa8c16', fontWeight: 600, textDecoration: 'none' }}>
                          密钥管理页面 →
                        </a>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={styles.guideNumber}>3</span>
                        <span style={{ fontSize: 12, color: '#555' }}>获取 SecretId + SecretKey</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span style={styles.guideNumber}>4</span>
                        <a href="/admin/settings/api-keys" target="_blank"
                           style={{ fontSize: 12, color: '#52c41a', fontWeight: 700, textDecoration: 'none',
                                    background: 'rgba(82,196,26,0.1)', padding: '3px 10px', borderRadius: 4 }}>
                          在此配置密钥 →
                        </a>
                      </div>
                    </div>
                    <div style={{ marginTop: 8, fontSize: 11, color: '#999', lineHeight: 1.6 }}>
                      💡 提示：腾讯混元3D采用腾讯云计费体系，按调用量计费。
                      <a href="https://cloud.tencent.com/document/product/1804/120757" target="_blank" rel="noopener noreferrer"
                         style={{ color: '#1677ff', marginLeft: 8 }}>
                        查看完整API文档 →
                      </a>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })()}

      {/* 顶部模型选择栏 */}
      <div style={styles.topModesBar}>
        <div style={styles.modesRow}>
          {PROFESSIONAL_MODELS.map(model => {
            const isDisabled = model.disabled === true;
            
            return (
              <div
                key={model.id}
                style={{
                  ...styles.modeChip,
                  ...(currentModel === model.id ? styles.modeChipActive : {}),
                  ...(isDisabled ? styles.modeChipDisabled : {}),
                  cursor: isDisabled ? 'not-allowed' : 'pointer',
                  opacity: isDisabled ? 0.6 : 1,
                }}
                onClick={() => !isDisabled && selectModel(model.id)}
              >
                {isDisabled && (
                  <div style={styles.disabledBadge}>
                    即将开放
                  </div>
                )}
                
                <div style={styles.modeChipInfo}>
                  <div style={styles.modeChipHeader}>
                    <div style={styles.modeChipLabel}>
                      {model.icon} {model.label}
                      <Popover
                        content={
                          <div style={{ maxWidth: 320 }}>
                            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8, color: '#333' }}>
                              {model.details.title}
                            </div>
                            <div style={{ marginBottom: 12 }}>
                              <div style={{ fontSize: 13, color: '#666', marginBottom: 4 }}>📌 主要用途：</div>
                              <div style={{ fontSize: 13, color: '#1890ff', fontWeight: 600 }}>{model.details.mainUse}</div>
                            </div>
                            <div style={{ marginBottom: 12 }}>
                              <div style={{ fontSize: 13, color: '#666', marginBottom: 4 }}>🎯 适用场景：</div>
                              <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                                {model.details.scenarios.map((s, i) => (
                                  <div key={i}>{s}</div>
                                ))}
                              </div>
                            </div>
                            <div style={{ marginBottom: 12 }}>
                              <div style={{ fontSize: 13, color: '#666', marginBottom: 4 }}>⚙️ 技术特性：</div>
                              <div style={{ fontSize: 12, lineHeight: 1.8 }}>
                                {model.details.features.map((f, i) => (
                                  <div key={i}>{f}</div>
                                ))}
                              </div>
                            </div>
                            <div style={{ 
                              padding: '8px 12px', 
                              background: '#e6f7ff', 
                              borderRadius: 6,
                              borderLeft: '3px solid #1890ff'
                            }}>
                              <span style={{ fontSize: 12, color: '#1890ff', fontWeight: 600 }}>
                                {model.details.recommended}
                              </span>
                            </div>
                          </div>
                        }
                        title={null}
                        trigger="click"
                        placement="bottom"
                      >
                        <InfoCircleOutlined 
                          style={{ 
                            fontSize: 14, 
                            color: '#1890ff', 
                            cursor: 'pointer',
                            marginLeft: 4
                          }} 
                          onClick={(e) => e.stopPropagation()}
                        />
                      </Popover>
                    </div>
                  </div>
                  <div style={styles.modeChipDesc}>{model.desc}</div>
                  
                  {/* API配置状态指示器 */}
                  {(() => {
                    const configTip = getModelConfigTip(model.id);
                    const available = isModelAvailable(model.id);
                    if (!configTip) return null;
                    return (
                      <div style={{
                        marginTop: 4,
                        padding: '2px 8px',
                        background: available ? 'rgba(82, 196, 26, 0.08)' : 'rgba(255, 77, 79, 0.08)',
                        borderRadius: 4,
                        fontSize: 10,
                        color: available ? '#52c41a' : '#ff4d4f',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 4,
                        cursor: 'pointer',
                      }} onClick={() => window.open('/admin/settings/api-keys', '_blank')}>
                        <span>{available ? '✅' : '⚠️'}</span>
                        <span>{configTip}</span>
                      </div>
                    );
                  })()}
                  
                  <div style={styles.modeChipFooter}>
                    <div style={styles.modeChipBadges}>
                      {model.badges.map((badge, idx) => (
                        <Tag key={idx} color={badge.color} style={{ fontSize: 10, margin: 0 }}>
                          {badge.text}
                        </Tag>
                      ))}
                    </div>
                  </div>
                  
                  <div style={{ fontSize: 10, color: '#999', textAlign: 'center' }}>
                    ⏱️ {model.estimatedTime}
                  </div>
                </div>
                
                {currentModel === model.id && <div style={styles.activeCheck}>✓</div>}
              </div>
            );
          })}
        </div>
      </div>

      {/* 主内容区域 */}
      <div style={styles.contentArea}>
        {/* 左侧面板 */}
        <div style={styles.leftPanel}>

          {error && (
            <Alert message={error} type="error" showIcon style={{ marginBottom: 8 }} />
          )}
          {success && (
            <Alert message={success} type="success" showIcon style={{ marginBottom: 8 }} />
          )}
          {imageSizeWarning && (
            <Alert 
              message={imageSizeWarning} 
              type="warning" 
              showIcon 
              closable 
              onClose={() => setImageSizeWarning('')}
              style={{ marginBottom: 8 }} 
            />
          )}

          {/* ---- 图片上传区域 ---- */}
          {showUploadArea ? (
            <div style={styles.uploadSection}>
              {/* 单图/多图切换按钮（仅专业版3.1显示） */}
              {currentModel === 'hunyuan3d-cloud-pro' && (
                <div style={{
                  display: 'flex',
                  gap: 6,
                  marginBottom: 10,
                  background: '#f5f5f5',
                  borderRadius: 6,
                  padding: 3,
                }}>
                  <div
                    onClick={() => {
                      setImageMode('single');
                      // 清除多视图状态
                      setMultiViewFiles({ front: null, back: null, left: null, right: null, top: null, bottom: null, left_front: null, right_front: null });
                      setMultiViewPreviews({ front: '', back: '', left: '', right: '', top: '', bottom: '', left_front: '', right_front: '' });
                    }}
                    style={{
                      flex: 1,
                      padding: '5px 10px',
                      borderRadius: 4,
                      cursor: 'pointer',
                      textAlign: 'center',
                      fontSize: 12,
                      fontWeight: 600,
                      transition: 'all 0.2s',
                      background: imageMode === 'single' ? '#667eea' : 'transparent',
                      color: imageMode === 'single' ? '#fff' : '#666',
                    }}
                  >
                    📷 单张图片
                  </div>
                  <div
                    onClick={() => setImageMode('multi')}
                    style={{
                      flex: 1,
                      padding: '5px 10px',
                      borderRadius: 4,
                      cursor: 'pointer',
                      textAlign: 'center',
                      fontSize: 12,
                      fontWeight: 600,
                      transition: 'all 0.2s',
                      background: imageMode === 'multi' ? '#667eea' : 'transparent',
                      color: imageMode === 'multi' ? '#fff' : '#666',
                    }}
                  >
                    🖼️ 多张图片
                  </div>
                </div>
              )}

              {imageMode === 'single' ? (
                <>
                  <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>上传图片：</div>
                  <Upload
                    ref={uploadRef}
                    listType="picture-card"
                    fileList={previewImage ? [{ uid: '1', name: 'image', status: 'done', url: previewImage }] : []}
                    onChange={handleUploadChange}
                    beforeUpload={() => false}
                    accept="image/*"
                    maxCount={1}
                    style={{ width: '100%' }}
                  >
                    <div>
                      <CloudUploadOutlined />
                      <div style={{ marginTop: 8 }}>拖拽图片到此处，或点击上传</div>
                    </div>
                  </Upload>
                </>
              ) : (
                <>
                  {/* 多视角上传网格 */}
                  <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>
                    多视角上传 <span style={{ color: '#999', fontWeight: 400, fontSize: 11 }}>（多图生成更高品质，仅专业版3.1支持）</span>
                  </div>
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 8,
                  }}>
                    {MAIN_VIEWS.map(v => {
                      const hasFile = !!multiViewFiles[v.key];
                      const preview = multiViewPreviews[v.key];
                      return (
                        <div
                          key={v.key}
                          onClick={() => !hasFile && handleMultiViewUpload(v.key)}
                          style={{
                            aspectRatio: '1',
                            borderRadius: 8,
                            border: hasFile
                              ? '2px solid #667eea'
                              : '1.5px dashed #d9d9d9',
                            background: hasFile ? 'transparent' : '#fafafa',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: hasFile ? 'default' : 'pointer',
                            transition: 'all 0.2s',
                            position: 'relative',
                            overflow: 'hidden',
                            minHeight: 100,
                          }}
                          onMouseEnter={(e) => {
                            if (!hasFile) {
                              (e.currentTarget as HTMLElement).style.borderColor = '#667eea';
                              (e.currentTarget as HTMLElement).style.background = '#f0f0ff';
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (!hasFile) {
                              (e.currentTarget as HTMLElement).style.borderColor = '#d9d9d9';
                              (e.currentTarget as HTMLElement).style.background = '#fafafa';
                            }
                          }}
                        >
                          {hasFile && preview ? (
                            <>
                              <img
                                src={preview}
                                alt={v.label}
                                style={{
                                  width: '100%',
                                  height: '100%',
                                  objectFit: 'cover',
                                  display: 'block',
                                }}
                              />
                              {/* 移除按钮 */}
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveMultiView(v.key);
                                }}
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  right: 3,
                                  width: 20,
                                  height: 20,
                                  borderRadius: '50%',
                                  background: 'rgba(0,0,0,0.5)',
                                  color: '#fff',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: 12,
                                  cursor: 'pointer',
                                  lineHeight: 1,
                                }}
                              >
                                ×
                              </div>
                            </>
                          ) : (
                            <div style={{ textAlign: 'center', padding: 4 }}>
                              <PictureOutlined style={{ fontSize: 22, color: '#bbb' }} />
                              <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>{v.label}</div>
                              {v.required && <span style={{ color: '#ff4d4f', fontSize: 11 }}>（必填）</span>}
                            </div>
                          )}
                          {/* 视图标签 */}
                          <div style={{
                            position: 'absolute',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            padding: '2px 4px',
                            background: 'rgba(0,0,0,0.45)',
                            color: '#fff',
                            fontSize: 10,
                            textAlign: 'center',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}>
                            {hasFile ? v.label : ''}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {/* 更多视角按钮 */}
                  <div style={{
                    marginTop: 8,
                    display: 'flex',
                    gap: 8,
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}>
                    <Button
                      size="small"
                      icon={<PictureOutlined />}
                      onClick={() => setExtraViewsModalVisible(true)}
                      style={{
                        fontSize: 12,
                      }}
                    >
                      更多视角（{['top', 'bottom', 'left_front', 'right_front'].filter(k => multiViewFiles[k]).length}/4）
                    </Button>
                    <span style={{ fontSize: 11, color: '#52c41a' }}>
                      已上传 {Object.values(multiViewFiles).filter(Boolean).length}/8 张
                    </span>
                  </div>
                  {/* 提示信息 */}
                  <div style={{
                    marginTop: 8,
                    padding: '6px 10px',
                    background: '#fff7e6',
                    borderRadius: 4,
                    borderLeft: '3px solid #faad14',
                    fontSize: 11,
                    color: '#666',
                    lineHeight: 1.5,
                  }}>
                    上传多个视角图片可获得更好的3D重建效果。
                    <span style={{ color: '#ff4d4f' }}>正面视图是必需的</span>。
                    建议同时上传左/右/背面视图以获得最佳效果。
                  </div>
                </>
              )}
            </div>
          ) : (
            // 已选择图片后显示预览和重新选择按钮
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div style={{ fontSize: 13, color: '#666' }}>
                  {imageMode === 'multi' ? '已选择图片（多视角）：' : '已选择图片：'}
                </div>
                <Button 
                  size="small" 
                  type="link"
                  onClick={() => {
                    setSelectedFile(null);
                    setPreviewImage('');
                    // 清除多视图状态
                    setMultiViewFiles({ front: null, back: null, left: null, right: null });
                    setMultiViewPreviews({ front: '', back: '', left: '', right: '' });
                    setShowUploadArea(true);
                    setGeneratedUrl('');
                    setError('');
                    setSuccess('');
                  }}
                  style={{ padding: 0, fontSize: 12 }}
                >
                  🔄 重新选择
                </Button>
              </div>
              
              {imageMode === 'single' ? (
                <div style={{
                  width: '100%',
                  height: 120,
                  borderRadius: 8,
                  overflow: 'hidden',
                  border: '2px solid #667eea',
                  boxShadow: '0 2px 8px rgba(102, 126, 234, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  background: '#f5f5f5'
                }}>
                  <img 
                    src={previewImage} 
                    alt="preview" 
                    style={{ 
                      maxWidth: '100%', 
                      maxHeight: '100%', 
                      objectFit: 'contain' 
                    }} 
                  />
                </div>
              ) : (
                <>
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 1fr',
                    gap: 6,
                  }}>
                    {MAIN_VIEWS.map(v => {
                      const preview = multiViewPreviews[v.key];
                      const hasFile = !!multiViewFiles[v.key];
                      return (
                        <div
                          key={v.key}
                          onClick={() => !hasFile && handleMultiViewUpload(v.key)}
                          style={{
                            aspectRatio: '1',
                            borderRadius: 8,
                            border: hasFile
                              ? '2px solid #667eea'
                              : '1.5px dashed #d9d9d9',
                            background: hasFile ? 'transparent' : '#fafafa',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: hasFile ? 'default' : 'pointer',
                            transition: 'all 0.2s',
                            position: 'relative',
                            overflow: 'hidden',
                          }}
                          onMouseEnter={(e) => {
                            if (!hasFile) {
                              (e.currentTarget as HTMLElement).style.borderColor = '#667eea';
                              (e.currentTarget as HTMLElement).style.background = '#f0f0ff';
                            }
                          }}
                          onMouseLeave={(e) => {
                            if (!hasFile) {
                              (e.currentTarget as HTMLElement).style.borderColor = '#d9d9d9';
                              (e.currentTarget as HTMLElement).style.background = '#fafafa';
                            }
                          }}
                        >
                          {hasFile && preview ? (
                            <>
                              <img
                                src={preview}
                                alt={v.label}
                                style={{
                                  width: '100%',
                                  height: '100%',
                                  objectFit: 'cover',
                                  display: 'block',
                                }}
                              />
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveMultiView(v.key);
                                }}
                                style={{
                                  position: 'absolute',
                                  top: 3,
                                  right: 3,
                                  width: 20,
                                  height: 20,
                                  borderRadius: '50%',
                                  background: 'rgba(0,0,0,0.5)',
                                  color: '#fff',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  fontSize: 12,
                                  cursor: 'pointer',
                                  lineHeight: 1,
                                }}
                              >
                                ×
                              </div>
                            </>
                          ) : (
                            <div style={{ textAlign: 'center', padding: 4 }}>
                              <PictureOutlined style={{ fontSize: 22, color: '#bbb' }} />
                              <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>{v.label}</div>
                              {v.required && <span style={{ color: '#ff4d4f', fontSize: 11 }}>（必填）</span>}
                              <div style={{ fontSize: 10, color: '#667eea', marginTop: 2 }}>点击上传</div>
                            </div>
                          )}
                          <div style={{
                            position: 'absolute',
                            bottom: 0,
                            left: 0,
                            right: 0,
                            padding: '2px 4px',
                            background: 'rgba(0,0,0,0.45)',
                            color: '#fff',
                            fontSize: 10,
                            textAlign: 'center',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}>
                            {v.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {/* 更多视角按钮 */}
                  <div style={{
                    marginTop: 6,
                    display: 'flex',
                    justifyContent: 'flex-end',
                    gap: 8,
                    alignItems: 'center',
                  }}>
                    <Button
                      size="small"
                      icon={<PictureOutlined />}
                      onClick={() => setExtraViewsModalVisible(true)}
                      style={{ fontSize: 12 }}
                    >
                      更多视角（{['top', 'bottom', 'left_front', 'right_front'].filter(k => multiViewFiles[k]).length}/4）
                    </Button>
                  </div>
                </>
              )}
              
              <div style={{ 
                marginTop: 6, 
                fontSize: 12, 
                color: '#52c41a',
                display: 'flex',
                alignItems: 'center',
                gap: 4
              }}>
                <span>✓</span>
                <span>{imageMode === 'multi' ? `${Object.values(multiViewFiles).filter(Boolean).length} 张图片已就绪，可以开始生成` : '图片已就绪，可以开始生成'}</span>
              </div>
            </div>
          )}

          {/* 开始按钮 */}
          <Button
            type="primary"
            block
            size="large"
            loading={loading}
            disabled={imageMode === 'single' ? (!selectedFile || currentModelConfig?.disabled === true) : (!multiViewFiles.front || currentModelConfig?.disabled === true)}
            onClick={startGeneration}
            icon={
              currentModelConfig?.disabled === true
                ? <InfoCircleOutlined />
                : <PlayCircleOutlined />
            }
            style={{
              background: currentModelConfig?.disabled === true
                ? '#f0f0f0'
                : 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              border: 'none',
              height: 44,
              fontSize: 16,
              fontWeight: 600,
            }}
          >
            {loading ? '🔄 生成中...' : 
             currentModelConfig?.disabled === true ? '🔜 即将开放' :
             '🚀 开始生成'}
          </Button>

          {/* 进度显示 */}
          {loading && (
            <div style={styles.progressArea}>
              <div style={styles.progressBarContainer}>
                <div style={{ ...styles.progressBar, width: `${progress}%` }}>
                  {progress}%
                </div>
              </div>
              <div style={styles.statusText}>{statusText}</div>
              {/* 时间统计：实时显示已用时长，让用户清楚知道到底用了多少时间 */}
              <div style={{
                marginTop: 6,
                fontSize: 12,
                color: '#666',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
                <span style={{ color: estimatedTotalSec > 0 && elapsedSec > estimatedTotalSec ? '#fa541c' : '#666' }}>
                  ⏱️ 已用 {formatElapsed(elapsedSec)}
                </span>
                <span style={{ color: '#999' }}>
                  {estimatedTotalSec > 0 && (
                    <>预估 {formatElapsed(estimatedTotalSec)}</>
                  )}
                  {estimatedTotalSec > 0 && elapsedSec > estimatedTotalSec && (
                    <span style={{ color: '#fa541c', marginLeft: 8 }}>
                      ⚠️ 已超出预估时间
                    </span>
                  )}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* 右侧预览区 */}
        <div style={styles.rightPanel}>
          <div style={styles.previewHeader}>
            <div style={styles.previewTitle}>📦 3D模型预览</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Button
                icon={<PictureOutlined />}
                onClick={() => setExamplesDrawerVisible(true)}
                style={{
                  background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                  border: 'none',
                  color: 'white',
                }}
              >
                示例图片库
              </Button>
              {generatedUrl && (
                <Button
                  type="primary"
                  icon={<DownloadOutlined />}
                  onClick={handleDownload}
                  style={{
                    background: 'linear-gradient(135deg, #11998e 0%, #38ef7d 100%)',
                    border: 'none',
                  }}
                >
                  ⬇️ 下载GLB
                </Button>
              )}
            </div>
          </div>

          <div style={styles.modelViewerContainer}>
            {generatedUrl ? (
              <ModelPreview url={generatedUrl} />
            ) : (
              <div style={styles.emptyState}>
                <div style={styles.emptyIcon}>🎨</div>
                <div style={styles.emptyText}>上传图片并点击"开始生成"</div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 示例图片抽屉 */}
      <Drawer
        title="🖼️ 示例图片库"
        placement="right"
        width={800}
        onClose={() => setExamplesDrawerVisible(false)}
        open={examplesDrawerVisible}
        styles={{
          body: { padding: 0 }
        }}
      >
        <div style={{ padding: '16px' }}>
          <div style={styles.examplesGrid}>
            {ALL_EXAMPLE_IMAGES.map((imgName) => (
              <div
                key={imgName}
                style={{
                  ...styles.exampleItem,
                  borderColor: selectedFile?.name === imgName ? '#667eea' : '#e0e0e0',
                  boxShadow: selectedFile?.name === imgName ? '0 2px 8px rgba(102, 126, 234, 0.3)' : 'none',
                }}
                onClick={() => {
                  handleExampleClick(imgName);
                  setExamplesDrawerVisible(false);
                }}
              >
                <img
                  src={`/app/example_images/${imgName}`}
                  alt={imgName}
                  style={styles.exampleImage}
                  loading="lazy"
                />
              </div>
            ))}
          </div>
        </div>
      </Drawer>

      {/* 更多视角弹框 */}
      <Modal
        title="📐 更多视角图片上传"
        open={extraViewsModalVisible}
        onCancel={() => setExtraViewsModalVisible(false)}
        footer={[
          <Button key="close" onClick={() => setExtraViewsModalVisible(false)}>
            关闭
          </Button>,
        ]}
        width={500}
        destroyOnHidden
      >
        <div style={{
          fontSize: 13,
          color: '#666',
          marginBottom: 14,
          padding: '10px 12px',
          background: '#fff7e6',
          borderRadius: 6,
          borderLeft: '3px solid #faad14',
          lineHeight: 1.6,
        }}>
          上传更多视角图片可获得更精准的3D重建效果。
          <span style={{ color: '#ff4d4f' }}>以下视角仅专业版3.1支持</span>。
          选填，上传越多视图，模型细节越精确。
        </div>
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 12,
        }}>
          {EXTRA_VIEWS.map(v => {
            const hasFile = !!multiViewFiles[v.key];
            const preview = multiViewPreviews[v.key];
            return (
              <div
                key={v.key}
                onClick={() => !hasFile && handleMultiViewUpload(v.key)}
                style={{
                  aspectRatio: '1',
                  borderRadius: 8,
                  border: hasFile
                    ? '2px solid #667eea'
                    : '1.5px dashed #d9d9d9',
                  background: hasFile ? 'transparent' : '#fafafa',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: hasFile ? 'default' : 'pointer',
                  transition: 'all 0.2s',
                  position: 'relative',
                  overflow: 'hidden',
                  minHeight: 100,
                }}
                onMouseEnter={(e) => {
                  if (!hasFile) {
                    (e.currentTarget as HTMLElement).style.borderColor = '#667eea';
                    (e.currentTarget as HTMLElement).style.background = '#f0f0ff';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!hasFile) {
                    (e.currentTarget as HTMLElement).style.borderColor = '#d9d9d9';
                    (e.currentTarget as HTMLElement).style.background = '#fafafa';
                  }
                }}
              >
                {hasFile && preview ? (
                  <>
                    <img
                      src={preview}
                      alt={v.label}
                      style={{
                        width: '100%',
                        height: '100%',
                        objectFit: 'cover',
                        display: 'block',
                      }}
                    />
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveMultiView(v.key);
                      }}
                      style={{
                        position: 'absolute',
                        top: 3,
                        right: 3,
                        width: 20,
                        height: 20,
                        borderRadius: '50%',
                        background: 'rgba(0,0,0,0.5)',
                        color: '#fff',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 12,
                        cursor: 'pointer',
                        lineHeight: 1,
                      }}
                    >
                      ×
                    </div>
                  </>
                ) : (
                  <div style={{ textAlign: 'center', padding: 4 }}>
                    <PictureOutlined style={{ fontSize: 22, color: '#bbb' }} />
                    <div style={{ fontSize: 11, color: '#999', marginTop: 4 }}>{v.label}</div>
                    <div style={{ fontSize: 10, color: '#999', marginTop: 2 }}>选填</div>
                  </div>
                )}
                <div style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  padding: '2px 4px',
                  background: 'rgba(0,0,0,0.45)',
                  color: '#fff',
                  fontSize: 10,
                  textAlign: 'center',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}>
                  {v.label}
                </div>
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
};

// 样式定义
const styles: Record<string, React.CSSProperties> & Record<string, any> = {
  mainLayout: {
    display: 'flex',
    flexDirection: 'column',
    height: 'calc(100vh - 120px)',
    gap: 8,
  },
  
  // 额度信息栏
  quotaBar: {
    background: 'linear-gradient(135deg, #e3f2fd 0%, #bbdefb 100%)',
    borderRadius: 8,
    padding: '12px 20px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    flexShrink: 0,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  quotaInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  quotaStats: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
  },
  quotaItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  quotaLabel: {
    fontSize: 13,
    color: '#666',
  },
  quotaValue: {
    fontSize: 16,
    fontWeight: 700,
    color: '#333',
  },

  // 混元3D API配置指引横幅
  hunyuanGuideBanner: {
    background: 'linear-gradient(135deg, rgba(250,140,22,0.08) 0%, rgba(255,255,255,1) 60%)',
    border: '1px solid rgba(250,140,22,0.25)',
    borderRadius: 10,
    padding: '14px 18px',
    boxShadow: '0 1px 6px rgba(250,140,22,0.08)',
    flexShrink: 0,
  },
  helpIconFloat: {
    position: 'absolute',
    right: 12,
    top: -10,
    zIndex: 10,
    width: 36,
    height: 36,
    borderRadius: '50%',
    background: 'linear-gradient(135deg, #fa8c16, #fa541c)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    boxShadow: '0 2px 8px rgba(250,140,22,0.35)',
    transition: 'transform 0.2s',
  },
  guideNumber: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
    height: 20,
    borderRadius: '50%',
    background: 'linear-gradient(135deg, #fa8c16, #fa541c)',
    color: 'white',
    fontSize: 11,
    fontWeight: 700,
    flexShrink: 0,
  },
  
  topModesBar: {
    background: 'white',
    borderRadius: 8,
    padding: '6px 10px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    flexShrink: 0,
  },
  modesRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 8,
  },
  modeChip: {
    padding: '8px 10px',
    borderWidth: 2,
    borderStyle: 'solid',
    borderColor: '#e0e0e0',
    borderRadius: 8,
    cursor: 'pointer',
    transition: 'all 0.2s',
    background: 'white',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    position: 'relative',
    minHeight: 80,
  },
  modeChipLocked: {
    opacity: 0.6,
    cursor: 'not-allowed',
    background: '#f5f5f5',
  },
  modeChipDisabled: {
    opacity: 0.5,
    cursor: 'not-allowed',
    background: '#fafafa',
    border: '1px dashed #d9d9d9',
  },
  disabledBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    padding: '2px 8px',
    background: '#f0f0f0',
    color: '#999',
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
  },
  lockIcon: {
    position: 'absolute',
    top: 8,
    right: 8,
    fontSize: 16,
    color: '#ff4d4f',
  },
  modeChipActive: {
    borderColor: '#667eea',
    background: 'linear-gradient(135deg, rgba(102, 126, 234, 0.15) 0%, rgba(118, 75, 162, 0.1) 100%)',
    boxShadow: '0 4px 12px rgba(102, 126, 234, 0.3)',
  },
  activeCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    background: '#667eea',
    color: 'white',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 11,
    fontWeight: 'bold',
  },
  modeChipInfo: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  modeChipHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  modeChipLabel: {
    fontWeight: 600,
    color: '#333',
    fontSize: 13,
    whiteSpace: 'nowrap',
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  modeChipDesc: {
    fontSize: 11,
    color: '#666',
    lineHeight: 1.4,
  },
  modeChipFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    paddingTop: 4,
  },
  modeChipBadges: {
    display: 'flex',
    gap: 4,
    flexWrap: 'wrap',
  },
  contentArea: {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: '400px 1fr',
    gap: 8,
    overflow: 'hidden',
  },
  leftPanel: {
    background: 'white',
    borderRadius: 12,
    padding: '12px 14px',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    overflow: 'auto',
  },
  panelTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: '#333',
    paddingBottom: 10,
    borderBottom: '2px solid #667eea',
    flexShrink: 0,
  },
  uploadSection: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
  },
  progressArea: {
    flexShrink: 0,
  },
  progressBarContainer: {
    background: '#e0e0e0',
    borderRadius: 6,
    height: 24,
    overflow: 'hidden',
  },
  progressBar: {
    height: '100%',
    background: 'linear-gradient(90deg, #667eea 0%, #764ba2 100%)',
    transition: 'width 0.3s',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'white',
    fontSize: 12,
    fontWeight: 600,
  },
  statusText: {
    textAlign: 'center',
    fontSize: 13,
    color: '#666',
    marginTop: 8,
  },
  rightPanel: {
    background: 'white',
    borderRadius: 12,
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
    overflow: 'hidden',
  },
  previewHeader: {
    padding: '16px 20px',
    borderBottom: '1px solid #e0e0e0',
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexShrink: 0,
  },
  previewTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: '#333',
  },
  modelViewerContainer: {
    flex: 1,
    position: 'relative',
    background: '#fafafa',
  },
  emptyState: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)',
    textAlign: 'center',
    color: '#999',
    pointerEvents: 'none',
  },
  emptyIcon: {
    fontSize: 64,
    marginBottom: 16,
  },
  emptyText: {
    fontSize: 16,
  },
  examplesGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))',
    gap: 12,
    maxHeight: 'calc(100vh - 120px)',
    overflowY: 'auto',
    padding: '8px',
  },
  exampleItem: {
    aspectRatio: '1',
    border: '2px solid #e0e0e0',
    borderRadius: 8,
    cursor: 'pointer',
    transition: 'all 0.2s',
    overflow: 'hidden',
    background: '#fafafa',
  },
  exampleImage: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
};

export default ProfessionalGenerationPage;
