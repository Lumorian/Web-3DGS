/**
 * StreamingTestPage v5 - 精简版 3D 模型查看器
 *
 * 只保留核心功能：模型选择、查看画布、相机控制
 * 移除了所有复杂的测试/对比/渐进式/注视点/Gaming等无用功能
 */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Button, Segmented, Select, Space, Typography, Tooltip, theme,
} from 'antd';
import {
  ReloadOutlined, DashboardOutlined,
} from '@ant-design/icons';
import { axiosInstance } from '@/admin/core/providers';

const { Title } = Typography;
const { Option } = Select;

interface TestModel {
  id: string; name: string; format: string;
  modelUrl: string; fileSize: number; category: string;
  streamUrl?: string;
  camera_params?: string;  // 保存的相机参数JSON
}

// ★ 使用相对路径访问模型查看器，避免跨域和绝对路径问题
function getViewerBase(): string {
  return '/app/supersplat-viewer26/index.html';
}
const FORMAT_LABELS: Record<string, string> = {
  sog: '🌊 SOG(流式)', 'compressed.ply': '压缩PLY', ply: 'PLY', splat: 'SPLAT',
};

// ====== CSS 动画 ======
let cssInjected = false;
const injectCSS = () => {
  if (cssInjected) return;
  cssInjected = true;
  const style = document.createElement('style');
  style.id = '__streaming_simple';
  style.textContent = `
@keyframes sripple-ring {
  0% { transform: translate(-50%,-50%) scale(0.2); opacity: 0.95; border-width: 3px; }
  40% { transform: translate(-50%,-50%) scale(1.8); opacity: 0.6; border-width: 2px; }
  100% { transform: translate(-50%,-50%) scale(3.5); opacity: 0; border-width: 1px; }
}
@keyframes sripple-ring2 {
  0% { transform: translate(-50%,-50%) scale(0.3); opacity: 0.7; border-width: 2.5px; }
  50% { transform: translate(-50%,-50%) scale(2); opacity: 0.5; border-width: 1.5px; }
  100% { transform: translate(-50%,-50%) scale(3.8); opacity: 0; border-width: 0.5px; }
}
@keyframes sripple-dot {
  0% { opacity: 1; transform: translate(-50%,-50%) scale(1); }
  50% { opacity: 0.85; transform: translate(-50%,-50%) scale(1.6); }
  100% { opacity: 1; transform: translate(-50%,-50%) scale(1); }
}`;
  document.head.appendChild(style);
};

/** 路径转 URL */
const toHttpUrl = (filePath: string): string => {
  if (!filePath) return '';
  if (filePath.startsWith('http://') || filePath.startsWith('https://') || filePath.startsWith('/')) return filePath;
  const normalized = filePath.replace(/\\/g, '/');
  const match = normalized.match(/models\/(.+)$/);
  if (match) return '/static-models/' + match[1];
  // 如果包含 supersplat/，也尝试
  const smatch = normalized.match(/supersplat\/(.+)$/);
  if (smatch) return '/static-models/supersplat/' + smatch[1];
  return normalized;
};

const StreamingTestPage: React.FC = () => {
  useEffect(() => { injectCSS(); }, []);

  const { token } = theme.useToken();

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mousePosRef = useRef({ x: 0, y: 0 });
  const rippleTimerRef = useRef<NodeJS.Timeout | null>(null);
  const clickTimerRef = useRef<NodeJS.Timeout | null>(null);

  const [models, setModels] = useState<TestModel[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [modelLoading, setModelLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [cameraMode, setCameraMode] = useState<'orbit' | 'fly' | 'walk'>('orbit');
  const [showRipple, setShowRipple] = useState(false);
  const [clickPos, setClickPos] = useState<{ x: number; y: number } | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cameraParams, setCameraParams] = useState<string | null>(null);  // 当前模型的保存镜头

  // ====== 当前模型（在 useCallback 之前声明） ======
  const currentModel = useMemo(() => models.find(m => m.id === selectedModel), [models, selectedModel]);
  const modelUrl = currentModel?.modelUrl || '';

  // ====== 相机保存/恢复 ======
  // 保存镜头到数据库
  const saveCamera = useCallback(async (paramsStr: string) => {
    const cm = models.find(m => m.id === selectedModel);
    if (!cm?.id || cm.id.startsWith('local-')) return;
    setCameraParams(paramsStr);
    try {
      await axiosInstance.put(`/models/${cm.id}`, { camera_params: paramsStr });
    } catch { /* 保存失败不影响体验 */ }
  }, [models, selectedModel]);

  // 请求 viewer 发送当前镜头（postMessage 自动序列化对象，不需要 JSON.stringify）
  const handleSaveCamera = useCallback(() => {
    try { iframeRef.current?.contentWindow?.postMessage({ command: 'save-camera' }, '*'); } catch {}
  }, []);

  // ====== 涟漪 ======
  const triggerRipple = useCallback((x?: number, y?: number) => {
    if (x !== undefined && y !== undefined) setClickPos({ x, y }); else setClickPos(null);
    setShowRipple(true);
    if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = setTimeout(() => setShowRipple(false), 2500);
  }, []);

  // ====== 模型加载 ======
  const fetchModels = useCallback(async () => {
    setModelLoading(true);
    const allModels: TestModel[] = [];
    // 1. 扫描本地目录
    try {
      const scanRes = await axiosInstance.get('/settings/model-convert/scan-local-dirs', { timeout: 10000 });
      const scanData = ((scanRes.data || []) as any[]);
      const prioritized = [...scanData].sort((a: any, b: any) => {
        const scoreA = ['sog', 'ply', 'splat'].includes(a.format || '') ? 1 : 0;
        const scoreB = ['sog', 'ply', 'splat'].includes(b.format || '') ? 1 : 0;
        if (scoreA !== scoreB) return scoreB - scoreA;
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      });
      for (const f of prioritized) {
        const url = toHttpUrl(f.path);
        if (!url) continue;
        allModels.push({
          id: `local-${f.path}`, name: f.name || '未命名',
          format: f.format || 'ply', modelUrl: url,
          fileSize: f.size_bytes || 0, category: 'local',
        });
      }
    } catch { /* 忽略 */ }
    // 2. 模型库
    try {
      const res = await axiosInstance.get('/models/public', { params: { page: 1, pageSize: 100 } });
      const libModels: TestModel[] = ((res.data as any)?.data || []).map((m: any) => ({
        id: m.id, name: m.name || m.displayName || '未命名',
        format: m.format || 'ply', modelUrl: m.modelUrl || '',
        fileSize: m.fileSize || 0, category: m.category || 'other',
        streamUrl: m.streamUrl || undefined,
        camera_params: m.cameraParams || undefined,
      }));
      allModels.push(...libModels);
      // 如果当前选中的模型在库中，从第一个模型加载 camera_params
      if (allModels.length > 0 && !selectedModel) {
        setCameraParams(allModels[0].camera_params || null);
      }
    } catch { /* 忽略 */ }
    setModels(allModels);
    if (allModels.length > 0 && !selectedModel) setSelectedModel(allModels[0].id);
    setModelLoading(false);
  }, []);

  useEffect(() => { fetchModels(); }, [fetchModels]);


  // ====== Viewer URL ======
  const viewerUrl = useMemo(() => {
    if (!modelUrl) return '';
    // 有 stream_url (JSON+WebP) 用流式，没有则直接用源文件 (ply/spz/splat/glb)
    const renderUrl = currentModel?.streamUrl || modelUrl;
    const params = new URLSearchParams();
    params.set('content', renderUrl);
    // 显式指定 settings（使用相对路径）
    params.set('settings', '/app/supersplat-viewer26/settings.json');

    // 强制使用 WebGL（WebGPU 在某些浏览器不可用，会导致黑屏）
    params.set('webgl', '1');
    // 加载模型时如果有保存的镜头则恢复
    if (cameraParams) {
      params.set('camera', cameraParams);
    }
    return `${getViewerBase()}?${params.toString()}`;
  }, [modelUrl, currentModel?.streamUrl, cameraParams]);

  // ====== postMessage ======
  const postMsg = useCallback((cmd: string) => {
    try { iframeRef.current?.contentWindow?.postMessage(cmd, '*'); } catch { /* 忽略 */ }
  }, []);

  const handleFrame = useCallback(() => { postMsg('frame'); triggerRipple(); }, [postMsg]);
  const handleReset = useCallback(() => { postMsg('resetCamera'); }, [postMsg]);
  const setCamera = useCallback((mode: 'orbit' | 'fly' | 'walk') => {
    postMsg(`mode:${mode}`); setCameraMode(mode);
  }, [postMsg]);

  // ====== 鼠标位置跟踪 ======
  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) mousePosRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }, []);

  // ====== 接收 viewer 消息 ======
  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (typeof data !== 'string') return;
      // viewer 加载完成
      if (data === 'viewer-loaded') {
        return;
      }
      // frame 触发
      if (data === 'frame-triggered') {
        triggerRipple();
        return;
      }
      // 相机保存响应：camera-saved:{"p":[...],"a":[...],"d":...}
      if (data.startsWith('camera-saved:')) {
        const paramsStr = data.slice('camera-saved:'.length);
        saveCamera(paramsStr);
        return;
      }
      // 模式切换
      if (data.startsWith('mode-changed:')) {
        const mode = data.slice(13) as 'orbit' | 'fly' | 'walk';
        if (['orbit', 'fly', 'walk'].includes(mode)) setCameraMode(mode);
        return;
      }
      // 原生双击焦点
      if (data.startsWith('focus-detect:')) {
        const parts = data.split(':');
        if (parts.length === 3) {
          const nx = parseFloat(parts[1]), ny = parseFloat(parts[2]);
          if (!isNaN(nx) && !isNaN(ny) && containerRef.current) {
            triggerRipple(nx * containerRef.current.clientWidth, ny * containerRef.current.clientHeight);
          }
        }
        return;
      }
      // 原生单击
      if (data.startsWith('click-detect:')) {
        const parts = data.split(':');
        if (parts.length === 3) {
          const nx = parseFloat(parts[1]), ny = parseFloat(parts[2]);
          if (!isNaN(nx) && !isNaN(ny) && containerRef.current) {
            triggerRipple(nx * containerRef.current.clientWidth, ny * containerRef.current.clientHeight);
          }
        }
        return;
      }
    };
    window.addEventListener('message', handler);
    return () => window.removeEventListener('message', handler);
  }, [triggerRipple, postMsg, saveCamera]);

  // ====== 键盘快捷键 ======
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
      switch (e.key) {
        case '1': setCamera('orbit'); break;
        case '2': setCamera('fly'); break;
        case '3': setCamera('walk'); break;
        case 'f': case 'F': handleFrame(); break;
        case 'r': case 'R': handleReset(); break;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // ====== 全屏 ======
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  // 全屏切换
  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) { containerRef.current.requestFullscreen?.(); setIsFullscreen(true); }
    else { document.exitFullscreen?.(); setIsFullscreen(false); }
  }, []);

  // 清理
  useEffect(() => {
    return () => {
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    };
  }, []);

  // ====== 涟漪颜色 ======
  const rippleColors = useMemo(() => {
    const isOrbit = cameraMode === 'orbit';
    const isFly = cameraMode === 'fly';
    const r = isOrbit ? 220 : isFly ? 100 : 255;
    const g = isOrbit ? 230 : isFly ? 255 : 220;
    const b = isOrbit ? 255 : isFly ? 180 : 100;
    const base = `rgba(${r},${g},${b}`;
    return {
      ring1: `${base},0.85)`, ring2: `${base},0.5)`,
      glow: `radial-gradient(circle, ${base},0.2) 0%, transparent 70%)`,
      shadow1: `0 0 10px ${base},0.6), inset 0 0 4px ${base},0.3)`,
      shadow2: `inset 0 0 6px ${base},0.4)`,
      dotGlow: `0 0 6px ${base},1), 0 0 12px ${base},0.6)`,
    };
  }, [cameraMode]);

  return (
    <div style={{ padding: '0 0 12px 0', height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* ====== 顶部工具栏 ====== */}
      <div style={{
        display: 'flex', justifyContent: 'space-between',
        alignItems: 'center', padding: '8px 0', flexShrink: 0,
        borderBottom: `1px solid ${token.colorBorderSecondary}`, marginBottom: 8,
      }}>
        <Space size={12}>
          <Title level={5} style={{ margin: 0, whiteSpace: 'nowrap' }}>
            <DashboardOutlined /> 3D 模型查看器
          </Title>
          <Select
            value={selectedModel}
            onChange={(v) => {
              setSelectedModel(v);
              const m = models.find(m => m.id === v);
              setCameraParams(m?.camera_params || null);
              setRefreshKey(k => k + 1);
            }}
            style={{ width: 320 }}
            loading={modelLoading}
            showSearch
            filterOption={(input, option) =>
              (option?.children as any)?.toString().toLowerCase().includes(input.toLowerCase())
            }
            placeholder="选择模型..."
          >
            {models.map(m => (
              <Option key={m.id} value={m.id}>
                {m.name} {m.fileSize > 0 ? `(${(m.fileSize / 1024 / 1024).toFixed(0)}MB)` : ''}
              </Option>
            ))}
          </Select>
        </Space>

        <Space size={8} wrap>
          {/* 相机模式：用 Segmented 统一呈现，选中态由 antd 主题驱动 */}
          <Segmented
            value={cameraMode}
            onChange={(v) => setCamera(v as 'orbit' | 'fly' | 'walk')}
            options={[
              { label: '🔄 轨道', value: 'orbit' },
              { label: '✈ 飞行', value: 'fly' },
              { label: '🚶 步行', value: 'walk' },
            ]}
          />
          <Tooltip title="居中场景 [F]">
            <Button size="small" onClick={handleFrame}>📐 居中</Button>
          </Tooltip>
          <Tooltip title="重置视角 [R]">
            <Button size="small" onClick={handleReset}>↺ 重置</Button>
          </Tooltip>
          <Tooltip title="保存当前镜头位置，下次加载自动恢复">
            <Button
              size="small"
              type={cameraParams ? 'primary' : 'default'}
              onClick={handleSaveCamera}
            >
              📷 {cameraParams ? '镜头已存' : '保存镜头'}
            </Button>
          </Tooltip>
          <Tooltip title="刷新">
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => { setRefreshKey(k => k + 1); triggerRipple(); }}
            >
              刷新
            </Button>
          </Tooltip>
        </Space>
      </div>

      {/* ====== 查看器画布 ====== */}
      <div ref={containerRef} style={{
        flex: 1, background: '#000', borderRadius: 8, overflow: 'hidden',
        position: 'relative', minHeight: 300,
      }} onMouseMove={handleMouseMove}>
        {viewerUrl ? (
          <>
            <iframe
              ref={iframeRef}
              key={refreshKey}
              src={viewerUrl}
              allow="xr-spatial-tracking; fullscreen"
              style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            />

            {/* 涟漪 */}
            {showRipple && (
              <div style={{
                position: 'absolute', top: clickPos ? clickPos.y : '50%',
                left: clickPos ? clickPos.x : '50%',
                transform: 'translate(-50%,-50%)', pointerEvents: 'none', zIndex: 200,
              }}>
                <div style={{ width: 44, height: 44, borderRadius: '50%', border: `2.5px solid ${rippleColors.ring1}`, animation: 'sripple-ring 1.5s ease-out infinite', position: 'absolute' }} />
                <div style={{ width: 44, height: 44, borderRadius: '50%', border: `2px solid ${rippleColors.ring2}`, animation: 'sripple-ring2 1.5s ease-out 0.2s infinite', position: 'absolute' }} />
                <div style={{ position: 'relative', width: 32, height: 32 }}>
                  <div style={{ position: 'absolute', width: 32, height: 32, borderRadius: '50%', background: rippleColors.glow, animation: 'sripple-dot 1s ease-in-out infinite' }} />
                  <div style={{ width: 26, height: 26, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.75)', boxShadow: rippleColors.shadow1, position: 'absolute', top: 3, left: 3 }} />
                  <div style={{ width: 5, height: 5, borderRadius: '50%', background: '#fff', boxShadow: rippleColors.dotGlow, position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', zIndex: 1 }} />
                </div>
              </div>
            )}

            {/* 模型信息 - 左下 */}
            <div style={{
              position: 'absolute', bottom: 14, left: 10, padding: '4px 8px',
              background: 'rgba(0,0,0,0.5)', borderRadius: 6, fontSize: 11, color: '#aaa',
              zIndex: 100, pointerEvents: 'none',
            }}>
              {currentModel && (
                <span>
                  {FORMAT_LABELS[currentModel.format] || currentModel.format.toUpperCase()}
                  {(currentModel.fileSize > 0) && ` · ${(currentModel.fileSize / 1024 / 1024).toFixed(0)}MB`}
                  {cameraMode !== 'orbit' && ` · ${cameraMode === 'fly' ? '✈' : '🚶'}`}
                </span>
              )}
            </div>

            {/* 全屏按钮 - 右下 */}
            <Tooltip title={isFullscreen ? '退出全屏' : '全屏'}>
              <span onClick={toggleFullscreen} style={{
                position: 'absolute', bottom: 14, right: 10, zIndex: 100,
                padding: '3px 8px', borderRadius: 4, cursor: 'pointer', fontSize: 12,
                background: 'rgba(0,0,0,0.4)', color: '#aaa',
              }}>
                {isFullscreen ? '⬇ 退出全屏' : '⬆ 全屏'}
              </span>
            </Tooltip>
          </>
        ) : (
          <div style={{
            width: '100%', height: '100%', display: 'flex',
            flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            color: '#666', gap: 12,
          }}>
            <div style={{ fontSize: 48, opacity: 0.3 }}>🖼️</div>
            <div style={{ fontSize: 16, color: '#999' }}>选择模型开始查看</div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StreamingTestPage;
