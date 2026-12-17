/**
 * UniversalGaussianCardV3 - 通用高斯卡片组件（重构版）
 * 
 * 基于新架构重构的组件，使用核心引擎层和装饰模块
 * 完全对齐 UniversalGaussianCardV2，作为其直接替代品
 * 
 * 架构分层：
 * - 核心引擎层：SmartCenteringEngine, ModelLoader, CameraManager
 * - 基础组件层：Base3DViewer
 * - 统一控制层：DecorationControlProps（装饰控制协议）
 * - 业务组件层：UniversalGaussianCardV3（本组件）
 * 
 * @version 3.2.0
 */

import { useRef, useEffect, useCallback, useState, useMemo, forwardRef, useImperativeHandle } from 'react';
import { Base3DViewer } from './Base3DViewer';
import type { Base3DViewerRef, Base3DViewerProps } from './Base3DViewer';
import type { DecorationControlProps } from './types/decorations';
import type { CameraConfig } from './engines/CameraManager';
import './UniversalGaussianCardV3.css';

export interface UniversalGaussianCardV3Props extends
  Omit<Base3DViewerProps, 'decorations' | 'decorationControls'>,
  DecorationControlProps {
  className?: string;
  onScreenshot?: (dataUrl: string) => void;
  onCameraConfigSave?: (config: CameraConfig) => void;
  showCameraToolbar?: boolean;
}

export const UniversalGaussianCardV3 = forwardRef<Base3DViewerRef, UniversalGaussianCardV3Props>(({
  modelUrl,
  modelFormat,
  isStreaming,
  autoCenter = true,
  margin = 2.5,
  layout = 'grid',
  enableControls,
  autoRotate,
  autoRotateSpeed,
  fov,
  cameraMode,
  showCameraToolbar,
  backgroundColor,
  showTitle,
  title,
  subtitle,
  showStats,
  showParticles,
  showPlatform,
  showLabels,
  labelCount,
  products,
  language,
  particleSize,
  customCameraConfig,
  modelTransform,
  orbitEnabled,
  orbitDuration,
  orbitMode,
  orbitModeParams,
  orbitSpeed,
  orbitCenterYOffset,
  orbitPreset,
  onOrbitStateChange,
  onOrbitCycleComplete,
  onCameraConfigSave,
  onLoadComplete,
  onError,
  onProgress,
  onClick,
  onDoubleClick,
  onInteraction,
  className = '',
}: UniversalGaussianCardV3Props, ref) => {
  const viewerRef = useRef<Base3DViewerRef>(null);
  const [loading, setLoading] = useState(true);
  const [modelLoaded, setModelLoaded] = useState(false);

  useImperativeHandle(ref, () => ({
    getModel: () => viewerRef.current?.getModel() || null,
    getCamera: () => viewerRef.current?.getCamera?.() || null,
    getModelScale: () => viewerRef.current?.getModelScale?.() ?? 1,
    pickPoint: (x: number, y: number) => viewerRef.current?.pickPoint?.(x, y) || null,
    getStats: () => viewerRef.current?.getStats() || { pointCount: 0, loaded: false, loading: true, progress: 0, fps: 0 },
    reload: () => viewerRef.current?.reload(),
    toggleAutoRotate: () => viewerRef.current?.toggleAutoRotate(),
    screenshot: () => viewerRef.current?.screenshot() || '',
    dispose: () => viewerRef.current?.dispose(),
    saveCameraConfig: () => viewerRef.current?.saveCameraConfig() as CameraConfig,
    loadCameraConfig: (config: CameraConfig) => viewerRef.current?.loadCameraConfig(config),
    resetCamera: () => viewerRef.current?.resetCamera(),
    startOrbit: (d) => viewerRef.current?.startOrbit(d),
    stopOrbit: () => viewerRef.current?.stopOrbit(),
    getOrbitController: () => viewerRef.current?.getOrbitController() || null,
    setCameraMode: (mode: 'orbit' | 'fly' | 'walk') => viewerRef.current?.setCameraMode(mode),
    getCameraMode: () => viewerRef.current?.getCameraMode() || 'orbit',
  }), []);

  const handleLoadComplete = useCallback(() => {
    setModelLoaded(true);
    setLoading(false);
    onLoadComplete?.();
  }, [onLoadComplete]);

  const handleError = useCallback((error: Error) => {
    console.error('\u274C \u6A21\u578B\u52A0\u8F7D\u5931\u8D25:', error);
    setLoading(false);
    onError?.(error);
  }, [onError]);

  useEffect(() => {
    return () => {};
  }, []);

  const decorationControlsMemo = useMemo<DecorationControlProps>(() => ({
    showParticles, showPlatform, showLabels, labelCount, products, language, particleSize,
  }), [showParticles, showPlatform, showLabels, labelCount, products, language, particleSize]);

  return (
    <div className={`universal-gaussian-card-v3 ${className}`}>
      <div className="viewer-container">
        <Base3DViewer
          ref={viewerRef}
          modelUrl={modelUrl}
          modelFormat={modelFormat}
          isStreaming={isStreaming}
          cameraMode={cameraMode}
          showCameraToolbar={showCameraToolbar}
          autoCenter={autoCenter}
          margin={margin}
          layout={layout}
          enableControls={enableControls}
          autoRotate={autoRotate}
          autoRotateSpeed={autoRotateSpeed}
          fov={fov}
          backgroundColor={backgroundColor}
          showTitle={showTitle}
          title={title}
          subtitle={subtitle}
          showStats={showStats}
          decorationControls={decorationControlsMemo}
          orbitEnabled={orbitEnabled}
          orbitDuration={orbitDuration}
          orbitMode={orbitMode}
          orbitModeParams={orbitModeParams}
          orbitSpeed={orbitSpeed}
          orbitCenterYOffset={orbitCenterYOffset}
          orbitPreset={orbitPreset}
          onOrbitStateChange={onOrbitStateChange}
          onOrbitCycleComplete={onOrbitCycleComplete}
          customCameraConfig={customCameraConfig}
          modelTransform={modelTransform}
          onCameraConfigSave={onCameraConfigSave}
          onLoadComplete={handleLoadComplete}
          onError={handleError}
          onProgress={onProgress}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onInteraction={onInteraction}
        />

        {/* 错误提示 */}
        {!loading && modelLoaded === false && (
          <div className="error-overlay">
            <div className="error-icon">{'\u26A0\uFE0F'}</div>
            <div className="error-text">{'\u6A21\u578B\u52A0\u8F7D\u5931\u8D25'}</div>
          </div>
        )}
      </div>
    </div>
  );
});

export default UniversalGaussianCardV3;
