/**
 * 区域 A：视频上传 + 播放器 + 基本信息
 * 阶段 A 纯结构拆分：从 VideoToImgsPage.tsx 抽出，state 仍由主文件持有，本组件仅 props 下行 + 回调上行。
 */
import React from 'react';
import {
  Card, Switch, Tooltip, Button,
  Input,
} from 'antd';
import {
  CloudUploadOutlined, LinkOutlined, InboxOutlined,
  CheckCircleOutlined, SafetyCertificateOutlined, ApiOutlined, InfoCircleOutlined,
} from '@ant-design/icons';
import type { VideoInfoType } from './VideoToImgsPage';

export interface VideoUploadPanelProps {
  videoFile: File | null;
  videoPreview: string | null;
  videoInfo: VideoInfoType | null;
  sourceType: 'file' | 'url';
  videoUrl: string;
  keepVideoLocal: boolean;
  extractMode: 'time' | 'angle';
  frameRate: number;
  angleStep: number;
  fileInputRef: React.RefObject<HTMLInputElement>;
  videoRef: React.RefObject<HTMLVideoElement>;
  calcEstimatedFrames: () => number;
  onSourceTypeChange: (v: 'file' | 'url') => void;
  onKeepVideoLocalChange: (v: boolean) => void;
  onVideoUrlChange: (v: string) => void;
  onFileSelect: (f: File) => void;
  onUrlSubmit: () => void;
}

const VideoUploadPanel: React.FC<VideoUploadPanelProps> = ({
  videoFile,
  videoPreview,
  videoInfo,
  sourceType,
  videoUrl,
  keepVideoLocal,
  extractMode,
  frameRate,
  angleStep,
  fileInputRef,
  videoRef,
  calcEstimatedFrames,
  onSourceTypeChange,
  onKeepVideoLocalChange,
  onVideoUrlChange,
  onFileSelect,
  onUrlSubmit,
}) => {
  return (
    <Card
      className="vti-card"
    >
      {/* 来源切换 Tab + 保存视频开关 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div className="vti-source-tabs" style={{ flex: 1, marginBottom: 0 }}>
          <div
            className={`vti-source-tab ${sourceType === 'file' ? 'active' : ''}`}
            onClick={() => onSourceTypeChange('file')}
          >
            <CloudUploadOutlined style={{ marginRight: 6 }} /> 从设备
          </div>
          <div
            className={`vti-source-tab ${sourceType === 'url' ? 'active' : ''}`}
            onClick={() => onSourceTypeChange('url')}
          >
            <LinkOutlined style={{ marginRight: 6 }} /> 从 URL
          </div>
        </div>
        {/* ★ 保存视频到本地 Switch — 放在从设备按钮右边（用户要求更直观） */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
          <Switch
            size="small"
            checked={keepVideoLocal}
            onChange={onKeepVideoLocalChange}
          />
          <span style={{ fontSize: 12, color: '#64748b' }}>保存视频本地</span>
          {!keepVideoLocal && (
            <Tooltip title="开启后视频文件会保存到项目目录；关闭则仅用于抽帧，抽完即释放">
              <InfoCircleOutlined style={{ color: '#3b82f6', fontSize: 13 }} />
            </Tooltip>
          )}
        </div>
      </div>

      {sourceType === 'file' ? (
        <>
          {!videoFile ? (
            <div
              className="vti-upload-zone"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); e.currentTarget.style.borderColor = '#3b82f6'; }}
              onDragLeave={e => { e.currentTarget.style.borderColor = '#93c5fd'; }}
              onDrop={e => {
                e.preventDefault();
                e.currentTarget.style.borderColor = '#93c5fd';
                const f = e.dataTransfer.files[0];
                if (f) onFileSelect(f);
              }}
            >
              {/* 左右两侧特性文字 + 中间上传区（三栏布局） */}
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, width: '100%' }}>
                {/* 左侧2句 — 有意义，控制在2行内 */}
                <div style={{ flex: '1', display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, minWidth: 0 }}>
                  <div className="vti-feature-item-row">
                    <CheckCircleOutlined className="vti-feature-check" />
                    <span>经过优化的视频帧提取器，可提供清晰结果</span>
                  </div>
                  <div className="vti-feature-item-row">
                    <CheckCircleOutlined className="vti-feature-check" />
                    <span>将视频转换为 JPG、PNG、WebP 格式</span>
                  </div>
                </div>

                {/* 中间上传区 */}
                <div style={{ flex: '0 0 240px', textAlign: 'center' }}>
                  <div className="vti-upload-icon"><InboxOutlined /></div>
                  <div className="vti-upload-title">在这里上传你的视频</div>
                  <div className="vti-upload-hint">或点击从您的设备浏览</div>
                  <div className="vti-upload-formats">支持 MP4、MOV、AVI、MKV、FLV、WebM 等 50 多种格式。</div>
                  <Button type="primary" icon={<CloudUploadOutlined />} className="vti-upload-btn" size="large">
                    选择视频文件
                  </Button>
                </div>

                {/* 右侧2句 — 有意义，控制在2行内 */}
                <div style={{ flex: '1', display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, minWidth: 0 }}>
                  <div className="vti-feature-item-row">
                    <CheckCircleOutlined className="vti-feature-check" />
                    <span>批量或按帧速率从视频中提取帧</span>
                  </div>
                  <div className="vti-feature-item-row">
                    <CheckCircleOutlined className="vti-feature-check" />
                    <span>浏览器专属处理，视频不上传服务器</span>
                  </div>
                </div>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                style={{ display: 'none' }}
                onChange={e => { const f = e.target.files?.[0]; if (f) onFileSelect(f); }}
              />
              {/* 底部安全提示 */}
              <div className="vti-features" style={{ marginTop: 10, marginBottom: -4 }}>
                <span className="vti-feature-item"><SafetyCertificateOutlined /> 100% 隐私</span>
                <span className="vti-feature-item"><ApiOutlined /> 浏览器处理</span>
                <span className="vti-feature-item"><CheckCircleOutlined /> 无需上传</span>
              </div>
            </div>
          ) : (
            <div>
              {/* 视频预览 */}
              {videoPreview && (
                <video
                  ref={videoRef}
                  src={videoPreview}
                  controls
                  style={{ width: '100%', borderRadius: 10, maxHeight: 360, background: '#000' }}
                />
              )}

              {/* 视频信息 — 紧凑单行，不浪费空间 */}
              {videoInfo && (
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap',
                  padding: '8px 12px', background: '#f8fafc', borderRadius: 8,
                  border: '1px solid #e2e8f0', marginTop: 10, fontSize: 13,
                }}>
                  <span>时长 <strong>{videoInfo.duration}</strong></span>
                  <span style={{ color: '#cbd5e1' }}>|</span>
                  <span>分辨率 <strong>{videoInfo.resolution}</strong></span>
                  <span style={{ color: '#cbd5e1' }}>|</span>
                  <span>大小 <strong>{videoInfo.size}</strong></span>
                  <span style={{ color: '#cbd5e1' }}>|</span>
                  <span>预估帧数 <strong>{calcEstimatedFrames().toLocaleString()}</strong>
                    <span style={{ fontSize: 11, fontWeight: 400, color: '#94a3b8', marginLeft: 4 }}>
                      {extractMode === 'angle' ? `(${angleStep}°/帧)` : `(${frameRate} fps)`}
                    </span>
                  </span>
                </div>
              )}

              {/* 操作栏：保存视频开关放到顶部从设备按钮旁边，替换视频按钮已移除（用户反馈没用） */}
            </div>
          )}
        </>
      ) : (
        /* URL 模式 - 参考截图1布局 */
        <div
          style={{
            border: '2px dashed #93c5fd', borderRadius: 12, padding: '28px 24px',
            background: '#f8faff', textAlign: 'center',
          }}
        >
          {/* 图标 + 标题 */}
          <div style={{ marginBottom: 16 }}>
            <div
              style={{
                width: 52, height: 52, borderRadius: 12,
                background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                color: '#fff', fontSize: 24, display: 'inline-flex',
                alignItems: 'center', justifyContent: 'center', marginBottom: 10,
              }}
            >
              <LinkOutlined />
            </div>
            <div style={{ fontSize: 16, fontWeight: 600, color: '#1e293b' }}>从 URL 加载</div>
            <div style={{ fontSize: 13, color: '#64748b', marginTop: 4 }}>请在下方粘贴视频链接。</div>
          </div>

          {/* 输入框 + 按钮 */}
          <div style={{ display: 'flex', gap: 8, maxWidth: 480, margin: '0 auto' }}>
            <Input
              placeholder="https://example.com/video.mp4"
              value={videoUrl}
              onChange={e => onVideoUrlChange(e.target.value)}
              onPressEnter={() => videoUrl && onUrlSubmit()}
              style={{ flex: 1, borderRadius: 8, fontSize: 14 }}
            />
            <Button
              type="primary"
              onClick={() => onUrlSubmit()}
              disabled={!videoUrl.trim()}
              style={{ borderRadius: 8, padding: '0 20px', height: 38 }}
            >
              加载
            </Button>
          </div>

          {/* 提示条 */}
          <div
            style={{
              marginTop: 16, padding: '8px 14px', borderRadius: 8,
              background: '#fefce8', border: '1px solid #fde68a',
              fontSize: 12.5, color: '#92400e', textAlign: 'left', maxWidth: 480, margin: '16px auto 0',
            }}
          >
            注意：服务器必须支持 CORS。不支持 YouTube、Vimeo 和类似平台。
          </div>
        </div>
      )}
    </Card>
  );
};

export default VideoUploadPanel;
