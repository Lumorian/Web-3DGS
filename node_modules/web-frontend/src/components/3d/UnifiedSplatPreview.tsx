/**
 * UnifiedSplatPreview - 统一高斯泼溅预览组件
 *
 * 渲染层：@playcanvas/supersplat-viewer (iframe)
 * 交互层：React 叠层工具栏 + 相机控制 + 辐射波纹效果
 *
 * 通过 postMessage 控制 iframe 内的 PlayCanvas Viewer：
 *   'frame'         → 场景居中
 *   'resetCamera'   → 重置视角
 *   'mode:orbit'    → 轨道模式
 *   'mode:fly'      → 飞行模式
 *   'mode:walk'     → 步行模式
 */
import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { Modal, Button, Tooltip, Space, Tag } from 'antd';
import { message } from '@/shared/message';
import {
  ExpandOutlined, CompressOutlined, ReloadOutlined, DownloadOutlined,
  CopyOutlined, CheckCircleOutlined, InfoCircleOutlined, EyeOutlined,
  CloudDownloadOutlined, LoadingOutlined,
} from '@ant-design/icons';
import { useResolvedViewerBase } from '@/core/template/useResolvedViewerBase';
import { useTranslation, getLanguage } from '../../i18n';

// ====== 路径解析 ======
const resolvePlyUrl = (plyPath?: string | null): string => {
  if (!plyPath) return '';
  const normalized = plyPath.replace(/\\/g, '/');
  const match = normalized.match(/supersplat\/([^/]+)\/(.+)$/);
  if (match) return `/static-models/supersplat/${match[1]}/${match[2]}`;
  if (normalized.startsWith('http://') || normalized.startsWith('https://')) return normalized;
  if (normalized.startsWith('/')) return normalized;
  return '';
};
const getPlyUrl = (plyPath?: string | null, outputDir?: string | null): string => {
  if (plyPath) return resolvePlyUrl(plyPath);
  if (outputDir) return resolvePlyUrl(outputDir + '/output.ply');
  return '';
};
// ====== Props ======
export interface SplatModelInfo {
  model_id: string; title?: string | null; gaussian_count?: number | null;
  compressed_size?: number | null; ply_size?: number | null;
  ply_path?: string | null; output_dir?: string | null;
  downloaded_files?: number | null; imported?: boolean;
}
interface UnifiedSplatPreviewProps {
  visible: boolean; model: SplatModelInfo | null;
  onClose: () => void;
  onImport?: (modelId: string) => Promise<void>;
}

// ====== 工具函数 ======
const fmtNum = (n?: number | null) => {
  if (!n && n !== 0) return '-';
  return n >= 10000 ? `${(n / 10000).toFixed(1)}${getLanguage() === 'zh-CN' ? '万' : 'M'}` : n.toLocaleString();
};
const fmtSize = (mb?: number | null) => {
  if (!mb) return '-';
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)}GB` : `${mb.toFixed(1)}MB`;
};

// ====== CSS 关键帧动画（全局注入一次） ======
let cssInjected = false;
const injectCSS = () => {
  if (cssInjected || typeof document === 'undefined') return;
  cssInjected = true;
  const style = document.createElement('style');
  style.id = '__unified_splat_ripple';
  style.textContent = `
@keyframes ripple-ring {
  0% { transform: translate(-50%, -50%) scale(0.2); opacity: 0.95; border-width: 3px; }
  40% { transform: translate(-50%, -50%) scale(1.8); opacity: 0.6; border-width: 2px; }
  100% { transform: translate(-50%, -50%) scale(3.5); opacity: 0; border-width: 1px; }
}
@keyframes ripple-ring2 {
  0% { transform: translate(-50%, -50%) scale(0.3); opacity: 0.7; border-width: 2.5px; }
  50% { transform: translate(-50%, -50%) scale(2); opacity: 0.5; border-width: 1.5px; }
  100% { transform: translate(-50%, -50%) scale(3.8); opacity: 0; border-width: 0.5px; }
}
@keyframes ripple-dot {
  0% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
  50% { opacity: 0.85; transform: translate(-50%, -50%) scale(1.6); }
  100% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}`;
  document.head.appendChild(style);
};

// ====== 组件 ======
export const UnifiedSplatPreview: React.FC<UnifiedSplatPreviewProps> = ({
  visible, model, onClose, onImport,
}) => {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [importLoading, setImportLoading] = useState(false);
  const [showRipple, setShowRipple] = useState(false);
  const [clickPos, setClickPos] = useState<{ x: number; y: number } | null>(null);
  const [cameraMode, setCameraMode] = useState<'orbit' | 'fly' | 'walk'>('orbit');
  const mousePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rippleTimerRef = useRef<NodeJS.Timeout | null>(null);

  // 注入 CSS 动画
  useEffect(() => { injectCSS(); }, []);

  // ★ 动态解析渲染引擎（默认全局 stable 的 iframe 引擎），后台可改/绑定，避免硬编码 viewer26
  const { base: resolvedViewerBase, loading: viewerLoading } = useResolvedViewerBase('iframe');

  const plyUrl = useMemo(() => getPlyUrl(model?.ply_path, model?.output_dir), [model]);
  const hasPly = !!model?.ply_path;

  const viewerUrl = useMemo(() => {
    if (!plyUrl) return '';
    // 流式加载：自动切换到 meta.json（如果存在）
    const streamUrl = plyUrl.replace('/output.ply', '/meta.json');
    // 不传 fullload=1，让 viewer 使用默认 LOD 流式加载（渐进式）
    // ★ Hook 已返回含入口的完整路径；解析完成前 base 为空，等待 loading 守卫
    if (!resolvedViewerBase) return '';
    return `${resolvedViewerBase}?content=${encodeURIComponent(streamUrl)}&ministats=true`;
  }, [plyUrl, resolvedViewerBase]);

  /** 发送 postMessage 到 iframe */
  const postMsg = useCallback((cmd: string) => {
    try { iframeRef.current?.contentWindow?.postMessage(cmd, '*'); } catch (e) {}
  }, []);

  /** 显示辐射波纹 */
  const triggerRipple = useCallback((x?: number, y?: number) => {
    if (x !== undefined && y !== undefined) {
      setClickPos({ x, y });
    } else {
      setClickPos(null); // null = center
    }
    setShowRipple(true);
    if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = setTimeout(() => setShowRipple(false), 2500);
  }, []);

  // 跟踪鼠标在容器内的位置
  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      mousePosRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
  }, []);

  /** 根据归一化坐标在容器中显示涟漪 */
  const showRippleAtNormalized = useCallback((nx: number, ny: number) => {
    const container = containerRef.current;
    if (!container) return;
    const px = nx * container.clientWidth;
    const py = ny * container.clientHeight;
    triggerRipple(px, py);
  }, [triggerRipple]);

  // 接收 iframe 发来的消息（原生事件反馈）
  useEffect(() => {
    let frameTimeout: NodeJS.Timeout | null = null;
    let frameAttempts = 0;
    const FRAME_DELAYS = [500, 1500, 3000, 5000, 8000];

    const handler = (event: MessageEvent) => {
      const data = event.data;
      if (typeof data !== 'string') return;
      // viewer-loaded → 自动居中
      if (data === 'viewer-loaded') {
        frameAttempts = 0;
        const sendFrame = () => {
          frameAttempts++;
          postMsg('frame');
          if (frameAttempts < FRAME_DELAYS.length) {
            frameTimeout = setTimeout(sendFrame, FRAME_DELAYS[frameAttempts - 1]);
          }
        };
        sendFrame();
        return;
      }
      // frame-triggered → 显示涟漪（居中）
      if (data === 'frame-triggered' && containerRef.current) {
        triggerRipple(); // 居中
      }
      // mode-changed → 同步相机模式
      if (data.startsWith('mode-changed:')) {
        const mode = data.slice(13) as 'orbit' | 'fly' | 'walk';
        if (mode === 'orbit' || mode === 'fly' || mode === 'walk') {
          setCameraMode(mode);
        }
        return;
      }
      // focus-detect: → 原生双击焦点（显示涟漪 + 聚焦效果）
      if (data.startsWith('focus-detect:')) {
        const parts = data.split(':');
        if (parts.length === 3) {
          const nx = parseFloat(parts[1]);
          const ny = parseFloat(parts[2]);
          if (!isNaN(nx) && !isNaN(ny)) showRippleAtNormalized(nx, ny);
        }
        return;
      }
      // click-detect: → 原生单击（飞行/步行模式下移动镜头）
      if (data.startsWith('click-detect:')) {
        const parts = data.split(':');
        if (parts.length === 3) {
          const nx = parseFloat(parts[1]);
          const ny = parseFloat(parts[2]);
          if (!isNaN(nx) && !isNaN(ny)) showRippleAtNormalized(nx, ny);
        }
        return;
      }
    };
    window.addEventListener('message', handler);
    return () => {
      window.removeEventListener('message', handler);
      if (frameTimeout) clearTimeout(frameTimeout);
    };
  }, [triggerRipple, showRippleAtNormalized, postMsg]);

  // 全屏
  const handleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen?.();
      setIsFullscreen(true);
    } else { document.exitFullscreen?.(); setIsFullscreen(false); }
  }, []);
  useEffect(() => {
    const handler = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const handleRefresh = useCallback(() => { setRefreshKey(k => k + 1); }, []);
  const handleDownload = useCallback(() => {
    if (plyUrl && model) {
      const a = document.createElement('a');
      a.href = plyUrl; a.download = `${model.model_id}.ply`; a.click();
      message.success(t.viewer.startDownload);
    }
  }, [plyUrl, model]);
  const handleCopyId = useCallback(() => {
    if (model) { navigator.clipboard.writeText(model.model_id); message.success(t.viewer.copyIdCopied); }
  }, [model]);
  const handleImport = useCallback(async () => {
    if (!model || !onImport) return;
    setImportLoading(true);
    try { await onImport(model.model_id); } finally { setImportLoading(false); }
  }, [model, onImport]);

  // ====== 涟漪模式颜色（必须在上层 return 之前声明，不能放在 if(!model) 之后） ======
  const rippleColors = useMemo(() => {
    const isOrbit = cameraMode === 'orbit';
    const isFly = cameraMode === 'fly';
    const r = isOrbit ? 100 : isFly ? 80 : 255;
    const g = isOrbit ? 200 : isFly ? 255 : 176;
    const b = isOrbit ? 255 : isFly ? 150 : 64;
    const base = `rgba(${r},${g},${b}`;
    const ring1 = `${base},0.7)`;
    const ring2 = `${base},0.4)`;
    const glow = `${base},0.2) 0%, transparent 70%)`;
    const shadow1 = `0 0 10px ${base},0.5), inset 0 0 4px ${base},0.2)`;
    const shadow2 = `inset 0 0 6px ${base},0.3)`;
    const xhair = `linear-gradient(90deg, transparent, ${base},0.9) 50%, transparent)`;
    const yhair = `linear-gradient(180deg, transparent, ${base},0.9) 50%, transparent)`;
    const dotGlow = `0 0 6px ${base},1), 0 0 12px ${base},0.5)`;
    const badgeBg = `${base},0.3)`;
    return { base, ring1, ring2, glow, shadow1, shadow2, xhair, yhair, dotGlow, badgeBg, isFly, isWalk: cameraMode === 'walk' };
  }, [cameraMode]);

  if (!model) return null;

  const modalWidth = isFullscreen ? '100vw' : 1100;
  const modalBodyHeight = isFullscreen ? 'calc(100vh - 110px)' : 680;

  // ====== 渲染 ======
  return (
    <Modal
      title={
        <Space size={8}>
          <EyeOutlined />
          <span>{t.viewer.previewTitle}</span>
          <Tag color="blue" style={{ cursor: 'pointer' }} onClick={handleCopyId}>{model.model_id}</Tag>
          {model.gaussian_count ? <Tag color="purple">{fmtNum(model.gaussian_count)} {getLanguage() === 'zh-CN' ? '点' : 'Points'}</Tag> : null}
          {model.ply_size ? <Tag>{fmtSize(model.ply_size)}</Tag> : null}
        </Space>
      }
      open={visible}
      onCancel={onClose}
      width={modalWidth}
      style={isFullscreen ? { top: 0, paddingBottom: 0, maxWidth: '100vw' } : {}}
      styles={{ body: { padding: 0, height: modalBodyHeight, overflow: 'hidden' } }}
      footer={
        <Space>
          {hasPly && (
            <>
              <Button icon={<ReloadOutlined />} onClick={handleRefresh}>{t.viewer.refresh}</Button>
              <Button icon={<DownloadOutlined />} onClick={handleDownload}>{t.viewer.downloadPly}</Button>
              {onImport && !model.imported && (
                <Button type="primary" icon={<CheckCircleOutlined />} onClick={handleImport} loading={importLoading}>
                  {t.viewer.importManage}
                </Button>
              )}
              {model.imported && <Tag color="success" icon={<CheckCircleOutlined />}>{t.viewer.importedTag}</Tag>}
            </>
          )}
          <Button icon={<CloudDownloadOutlined />}
            onClick={() => window.open(`https://superspl.at/s?id=${model.model_id}`, '_blank')}>
            {t.viewer.viewOfficial}
          </Button>
        </Space>
      }
      destroyOnHidden maskClosable={false}
    >
      <div ref={containerRef} style={{ width: '100%', height: '100%', background: '#000', borderRadius: '0 0 8px 8px', overflow: 'hidden', position: 'relative' }}>
        {viewerLoading && hasPly ? (
          /* 引擎 base 解析中：显示 loading 骨架，避免首帧误入 Three.js 分支 / 闪烁 */
          <div style={{
            position: 'absolute', inset: 0, zIndex: 10,
            display: 'flex', flexDirection: 'column', gap: 12,
            alignItems: 'center', justifyContent: 'center', color: '#888',
          }}>
            <LoadingOutlined style={{ fontSize: 32, color: '#667eea' }} />
            <span style={{ fontSize: 13 }}>渲染引擎解析中...</span>
          </div>
        ) : hasPly && viewerUrl ? (
          <>
            {/* ===== PlayCanvas Viewer iframe ===== */}
            <iframe
              ref={iframeRef}
              key={refreshKey}
              src={viewerUrl}
              allow="xr-spatial-tracking; fullscreen"
              style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
            />

            {/* ===== 动态坐标涟漪效果（跟随相机模式） ===== */}
            {showRipple && (
              <div style={{
                position: 'absolute',
                top: clickPos ? clickPos.y : '50%',
                left: clickPos ? clickPos.x : '50%',
                transform: 'translate(-50%, -50%)',
                pointerEvents: 'none', zIndex: 200,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <div style={{ width: 44, height: 44, borderRadius: '50%', border: `2.5px solid ${rippleColors.ring1}`, animation: 'ripple-ring 1.5s ease-out infinite', position: 'absolute' }} />
                <div style={{ width: 44, height: 44, borderRadius: '50%', border: `2px solid ${rippleColors.ring2}`, animation: 'ripple-ring2 1.5s ease-out 0.2s infinite', position: 'absolute' }} />

                <div style={{ position: 'relative', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ position: 'absolute', top: 0, left: 0, width: 32, height: 32, borderRadius: '50%', background: `radial-gradient(circle, ${rippleColors.glow}`, animation: 'ripple-dot 1s ease-in-out infinite' }} />
                  <div style={{ position: 'absolute', width: 26, height: 26, borderRadius: '50%', border: '2px solid rgba(255,255,255,0.7)', boxShadow: rippleColors.shadow1 }} />
                  <div style={{ position: 'absolute', width: 14, height: 14, borderRadius: '50%', border: '1.5px solid rgba(255,255,255,0.85)', boxShadow: rippleColors.shadow2 }} />
                  <div style={{ position: 'absolute', top: '50%', left: 4, width: 24, height: 1.5, background: rippleColors.xhair, transform: 'translateY(-50%)' }} />
                  <div style={{ position: 'absolute', top: 4, left: '50%', width: 1.5, height: 24, background: rippleColors.yhair, transform: 'translateX(-50%)' }} />
                  <div style={{ width: 5, height: 5, borderRadius: '50%', background: '#fff', boxShadow: rippleColors.dotGlow, zIndex: 1 }} />
                  {rippleColors.isWalk && <div style={{ position: 'absolute', bottom: -10, fontSize: 10, color: '#fff', textShadow: '0 0 4px rgba(0,0,0,0.8)', whiteSpace: 'nowrap', background: rippleColors.badgeBg, padding: '1px 6px', borderRadius: 8, lineHeight: '16px' }}>🚶</div>}
                  {rippleColors.isFly && <div style={{ position: 'absolute', bottom: -10, fontSize: 10, color: '#fff', textShadow: '0 0 4px rgba(0,0,0,0.8)', whiteSpace: 'nowrap', background: rippleColors.badgeBg, padding: '1px 6px', borderRadius: 8, lineHeight: '16px' }}>✈</div>}
                </div>
              </div>
            )}

            {/* ===== 透明覆盖层（仅用于涟漪，不拦截事件） ===== */}
            <div
              onMouseMove={handleMouseMove}
              style={{
                position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                pointerEvents: 'none',
                zIndex: 150,
              }}
            />

            {/* ===== 悬浮工具栏 — 右上角 ===== */}
            <div style={{
              position: 'absolute', top: 8, right: 8, display: 'flex', alignItems: 'center',
              gap: 4, padding: '3px 6px', background: 'rgba(0,0,0,0.6)', borderRadius: 8,
              backdropFilter: 'blur(12px)', zIndex: 100,
            }}>
              <Tooltip title={t.viewer.copyId}><Button type="text" size="small" icon={<CopyOutlined />} onClick={handleCopyId} style={{ color: '#ccc' }} /></Tooltip>
              <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.15)' }} />
              <Tooltip title={t.viewer.refresh}><Button type="text" size="small" icon={<ReloadOutlined />} onClick={handleRefresh} style={{ color: '#ccc' }} /></Tooltip>
              <Tooltip title={t.viewer.downloadPly}><Button type="text" size="small" icon={<DownloadOutlined />} onClick={handleDownload} style={{ color: '#ccc' }} /></Tooltip>
              <div style={{ width: 1, height: 14, background: 'rgba(255,255,255,0.15)' }} />
              <Tooltip title={isFullscreen ? t.viewer.exitFullscreen : t.viewer.enterFullscreen}>
                <Button type="text" size="small" icon={isFullscreen ? <CompressOutlined /> : <ExpandOutlined />} onClick={handleFullscreen} style={{ color: '#ccc' }} />
              </Tooltip>
            </div>

            {/* ===== 模型信息浮标 — 左下 ===== */}
            <div style={{
              position: 'absolute', bottom: 14, left: 10, padding: '5px 10px',
              background: 'rgba(0,0,0,0.5)', borderRadius: 6, backdropFilter: 'blur(6px)',
              zIndex: 100, fontSize: 11, color: '#aaa', lineHeight: 1.5, pointerEvents: 'none',
            }}>
              {model.gaussian_count && <div>{t.viewer.gaussianPoints}: {fmtNum(model.gaussian_count)}</div>}
              {model.compressed_size && <div>{t.viewer.compressed}: {fmtSize(model.compressed_size)}</div>}
              {model.ply_size && <div>PLY: {fmtSize(model.ply_size)}</div>}
            </div>
          </>
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16 }}>
            <div style={{ fontSize: 48 }}>📦</div>
            <div style={{ fontSize: 16, color: '#ccc' }}>{t.viewer.plyUnavailable}</div>
            <div style={{ fontSize: 13, color: '#999', maxWidth: 400, textAlign: 'center' }}>{t.viewer.plyUnavailableHint}</div>
            <Button type="primary" icon={<InfoCircleOutlined />}
              onClick={() => window.open(`https://superspl.at/s?id=${model.model_id}`, '_blank')}>
              {t.viewer.viewOfficial}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
};

export default UnifiedSplatPreview;
