/**
 * 区域 C：抽帧结果展示 + 缓存/下载/清空 + 单图/批量抠图入口 + 放大框选 Modal
 * 阶段 A 纯结构拆分：从 VideoToImgsPage.tsx 抽出，state/函数仍由主文件持有，本组件仅 props 下行 + 回调上行。
 * （matting 逻辑容器 MattingPanel 为独立组件，本组件只承载结果展示与抠图触发回调。）
 */
import React from 'react';
import {
  Card, Space, Tag, Button, InputNumber, Progress, Divider, message, Tooltip, Modal,
} from 'antd';
import {
  FileImageOutlined, ClockCircleOutlined, CalendarOutlined, ThunderboltOutlined,
  ReloadOutlined, DownloadOutlined, VideoCameraOutlined, SyncOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import PolygonSelectModal from './PolygonSelectModal';
import type { VideoSession } from './types';
import { buildApiUrl } from '../../../utils/apiConfig';

export interface FrameResultGridProps {
  results: any[];
  processing: boolean;
  frameRetentionDays: number;
  taskMeta: Record<string, any> | null;
  sessionTaskMeta: any;
  activeVideoId: string | null;
  videoSessions: VideoSession[];
  batchMatting: boolean;
  batchProgress: { done: number; total: number } | null;
  resultTab: 'raw' | 'matted';
  visibleCount: number;
  mattingModel: string;
  mattingLoading: number | null;

  polygonPoints: { x: number; y: number }[];
  polygonClosed: boolean;
  polygonModalOpen: boolean;
  polygonModalImg: string | null;
  polygonSelectIdx: number | null;
  polygonModalCanvasRef: React.RefObject<HTMLCanvasElement>;
  PAGE_SIZE: number;
  pendingCount: number;
  setFrameRetentionDays: (v: number) => void;
  setActiveVideoId: (v: string | null) => void;
  setVideoSessions: React.Dispatch<React.SetStateAction<VideoSession[]>>;
  setResultTab: (v: 'raw' | 'matted') => void;
  setVisibleCount: React.Dispatch<React.SetStateAction<number>>;
  handleBatchMatting: () => void;
  getApiBase: () => string;
  upsertVideoSession: (frames: any[], taskMeta: any, zipUrl: string | null, zipMattedUrl: string | null) => void;
  openPolygonModal: (idx: number, img: string) => void;
  getEffectiveTaskId: () => string | null | undefined;
  clearPolygon: () => void;
  closePolygonModal: () => void;
  handleModalCanvasClick: (e: React.MouseEvent<HTMLCanvasElement>) => void;
  closePolygon: () => void;
  undoLastPoint: () => void;
  executePolygonMatting: () => void;
}

const FrameResultGrid: React.FC<FrameResultGridProps> = ({
  results,
  processing,
  frameRetentionDays,
  taskMeta,
  sessionTaskMeta,
  activeVideoId,
  videoSessions,
  batchMatting,
  batchProgress,
  resultTab,
  visibleCount,
  mattingLoading,
  polygonPoints,
  polygonClosed,
  polygonModalOpen,
  polygonModalImg,
  polygonSelectIdx,
  polygonModalCanvasRef,
  PAGE_SIZE,
  pendingCount,
  setFrameRetentionDays,
  setActiveVideoId,
  setVideoSessions,
  setResultTab,
  setVisibleCount,
  handleBatchMatting,
  getApiBase,
  upsertVideoSession,
  openPolygonModal,
  getEffectiveTaskId,
  clearPolygon,
  closePolygonModal,
  handleModalCanvasClick,
  closePolygon,
  undoLastPoint,
  executePolygonMatting,
}) => {
  // 计算原图/抠图数量（基于实际 matted_url 存在，兼容手动批量抠图与后端 auto_matting）
  const mattedResults = results.filter((r: any) => !!r.matted_url);
  const hasMatted = mattedResults.length > 0;

  // ★ 导入排除状态：用户可点击图片右上角勾选排除有问题的图
  // 逻辑：原图排除 → 抠图同步排除（原图是真实源）；抠图排除 → 原图不受影响
  const [excludedIds, setExcludedIds] = React.useState<Set<string>>(() => {
    try { const s = localStorage.getItem('vti_excluded_ids'); return s ? new Set(JSON.parse(s)) : new Set(); } catch { return new Set(); }
  });
  // 排除/恢复单张（isFromMattedTab: 是否从抠图 Tab 操作）
  // 逻辑：
  // - 原图 Tab 排除 → 同步排除同名抠图（原图不行 → 抠图也不行）
  // - 原图 Tab 恢复 → 同步恢复同名抠图
  // - 抠图 Tab 排除 → 只影响抠图，不反向影响原图（抠图不行，原图仍可导入）
  // - 抠图 Tab 恢复 → 只影响抠图，不反向影响原图
  // 单向同步：原图 → 抠图
  const toggleExclude = (name: string, isFromMattedTab: boolean) => {
    setExcludedIds(prev => {
      const next = new Set(prev);
      const rawKey = name;
      const mattedKey = `matted:${name}`;
      if (isFromMattedTab) {
        // ★ 抠图 Tab 操作：只动抠图 key，不影响原图 key
        if (next.has(mattedKey)) next.delete(mattedKey); else next.add(mattedKey);
      } else {
        // ★ 原图 Tab 操作：动原图 key，同步动抠图 key
        const wasExcluded = next.has(rawKey);
        if (wasExcluded) {
          next.delete(rawKey);
          next.delete(mattedKey);
        } else {
          next.add(rawKey);
          next.add(mattedKey);
        }
      }
      try { localStorage.setItem('vti_excluded_ids', JSON.stringify([...next])); } catch {}
      return next;
    });
  };
  // 判断某张图是否被排除（兼容 matted: 前缀的 key）
  const isExcluded = (name: string, isMatted: boolean) => {
    return excludedIds.has(isMatted ? `matted:${name}` : name);
  };
  // 过滤掉已排除的
  const filteredRaw = results.filter((r: any) => !isExcluded(r.name, false));
  const filteredMatted = mattedResults.filter((r: any) => !isExcluded(r.name, true));
  // ★ 导入模式直接绑定 resultTab（当前在哪个 Tab 就用哪个模式）
  // 不再需要独立的 importMode state

  return (
    <Card
      className="vti-card vti-results"
      style={{ marginTop: 20 }}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <Space>
            <FileImageOutlined />
            <span>抽帧结果</span>
            <Tag color={results.length > 0 ? 'blue' : 'default'}>{results.length > 0 ? `${results.length} 帧` : '等待中'}</Tag>
            {processing && <Tag color="processing" icon={<SyncOutlined spin />}>处理中...</Tag>}
          </Space>
          {/* ★ 时间轴：按日期分组 + 保留天数设置 */}
          {results.length > 0 && (
            <Space size={[6, 4]} wrap style={{ marginLeft: 8 }}>
              <Tooltip title="抽帧素材保留天数（过期自动清理）">
                <InputNumber
                  size="small"
                  min={1}
                  max={90}
                  value={frameRetentionDays}
                  onChange={(v) => {
                    const d = v || 7;
                    setFrameRetentionDays(d);
                    localStorage.setItem('frame_retention_days', String(d));
                  }}
                  suffix={<ClockCircleOutlined />}
                  style={{ width: 90 }}
                />
              </Tooltip>
              <Tag color="geekblue">天</Tag>
              <Tag icon={<CalendarOutlined />} color="cyan">
                {(() => {
                  if (taskMeta?.created_at) {
                    return new Date(taskMeta.created_at * 1000).toLocaleDateString('zh-CN');
                  }
                  const first = results[0]?.name || '';
                  const m = first.match(/(\d{4}-\d{2}-\d{2})/);
                  return m ? m[1] : new Date().toLocaleDateString('zh-CN');
                })()}
              </Tag>
            </Space>
          )}
          {/* 统计 Tag 已移除（原图/过滤后/抠图/剔除/模式） */}
          {/* ★ 批量一键抠图按钮 */}
          {!batchMatting && results.some(r => !r.matted_url) && results.length > 0 && (
            <Tooltip title={`对全部未抠图的帧执行批量抠图（共 ${results.filter(r => !r.matted_url).length} 帧）`}>
              <Button
                type="primary"
                icon={<ThunderboltOutlined />}
                size="small"
                style={{ background: '#7c3aed', borderColor: '#7c3aed', marginLeft: 8 }}
                loading={batchMatting}
                onClick={handleBatchMatting}
              >
                应用到全部
              </Button>
            </Tooltip>
          )}
          {/* ★ 导入高斯 — 顶部工具栏（与「应用到全部」并列，最显著位置） */}
          {(() => {
            const isMattedMode = resultTab === 'matted' && hasMatted;
            const list = isMattedMode ? filteredMatted : filteredRaw;
            if (list.length < 3) return null;
            return (
              <Tooltip title={isMattedMode
                ? '⚠️ 3DGS/COLMAP 训练推荐使用 RGB 原图。RGBA 抠图的透明区域会干扰特征匹配，建议切换到「原图」Tab 后导入'
                : '✅ RGB 原图模式，3DGS/COLMAP 训练最佳输入格式'
              }>
              <Button
                type="primary"
                size="small"
                style={{ background: '#16a34a', borderColor: '#16a34a', marginLeft: 8 }}
                onClick={() => {
                  try {
                    const payload = {
                      taskId: sessionTaskMeta?.task_id || getEffectiveTaskId() || '',
                      frames: list.map((r: any) => {
                        if (!isMattedMode) {
                          return { name: r.name, url: r.url, dropped: r.dropped, angle_deg: r.angle_deg };
                        }
                        return { name: r.name, url: r.matted_url || r.url, matted_url: r.matted_url, dropped: r.dropped, angle_deg: r.angle_deg };
                      }),
                      autoMatting: isMattedMode,
                      importType: isMattedMode ? 'matted' : 'raw',
                      excludedIds: [...excludedIds],
                    };
                    localStorage.setItem('vti_to_opensplat', JSON.stringify(payload));
                  } catch {}
                  // ★ 抠图模式导入时提示用户：3DGS 训练更推荐原图
                  if (isMattedMode) {
                    Modal.confirm({
                      title: '导入模式确认',
                      content: (
                        <div>
                          <p>当前选择<strong style={{ color: '#10b981' }}>「抠图」</strong>模式导入到 3DGS 高斯训练。</p>
                          <p style={{ color: '#f59e0b', marginTop: 8 }}>⚠️ <strong>注意：</strong>3DGS/COLMAP 训练管线使用 <strong>RGB 三通道</strong>图片，抠图输出的 RGBA（透明背景）可能导致：</p>
                          <ul style={{ fontSize: 12, color: '#666', paddingLeft: 18, marginTop: 4 }}>
                            <li>透明区域变黑色像素 → 干扰 COLMAP 特征匹配</li>
                            <li>边缘羽化损失细节 → 重建质量下降</li>
                            <li>严重时导致 "No good initial image pair" 报错</li>
                          </ul>
                          <p style={{ marginTop: 10, fontWeight: 500 }}>💡 <strong>建议：</strong>切换到「原图」Tab 后再点「导入高斯[原图]」，可获得最佳训练效果。</p>
                        </div>
                      ),
                      okText: '仍用抠图导入',
                      cancelText: '取消，改用原图',
                      onOk: () => {
                        const importTid = sessionTaskMeta?.task_id || getEffectiveTaskId() || '';
                        const excludedStr = [...excludedIds].filter(Boolean).join(',');
                        window.open(
                          `/admin/opensplat/generation?frames=${importTid}&type=matted${excludedStr ? `&excluded=${encodeURIComponent(excludedStr)}` : ''}`,
                          '_blank'
                        );
                      },
                    });
                    return;
                  }
                  const importTid = sessionTaskMeta?.task_id || getEffectiveTaskId() || '';
                  const excludedStr = [...excludedIds].filter(Boolean).join(',');
                  window.open(
                    `/admin/opensplat/generation?frames=${importTid}&type=raw${excludedStr ? `&excluded=${encodeURIComponent(excludedStr)}` : ''}`,
                    '_blank'
                  );
                }}
              >
                ➤ 导入高斯[{isMattedMode ? '抠图' : '原图'}] ({list.length})
              </Button>
              </Tooltip>
            );
          })()}
        </div>
      }
      extra={
        <Space>
          {/* 缓存功能已移除：由 8 天自动过期机制替代 */}
          {sessionTaskMeta?.id && results.length === 0 && !processing && (
            <Button size="small" type="link" style={{ fontSize: 11, color: '#3b82f6' }}
              onClick={async () => {
                try {
                  const tid = sessionTaskMeta.id || sessionTaskMeta.task_id;
                  const resp = await fetch(buildApiUrl(`/api/v1/media/tasks/${tid}`));
                  if (resp.ok) {
                    const task = await resp.json();
                    if (task.status === 'done' && task.frames?.length) {
                      const apiBase = getApiBase();
                      const frames = task.frames.map((f: any) => {
                        const rawUrl = f.url || '';
                        const isFullApiPath = rawUrl.startsWith('/api/') || rawUrl.startsWith('http');
                        return { name: f.name, url: isFullApiPath ? rawUrl : `${apiBase}${rawUrl}`, sharpest: !!f.sharpest, dropped: !!f.dropped };
                      });
                      const rawZip = task.zip_url || '';
                      upsertVideoSession(
                        frames,
                        task,
                        rawZip ? (rawZip.startsWith('/api/') ? `${apiBase.split('/api/v1')[0] || ''}${rawZip}` : `${apiBase}${rawZip}`) : null,
                        task.zip_matted_url || null
                      );
                      message.success(`重新加载 ${frames.length} 帧成功`);
                    }
                  }
                } catch (e) { message.error('刷新失败'); }
              }}
            >⟳ 刷新结果</Button>
          )}
          <Divider type="vertical" />
          <Button
            icon={<DownloadOutlined />}
            size="small"
            type="primary"
            ghost
            disabled={results.length === 0}
            onClick={async () => {
              try {
                const { default: JSZip } = await import('jszip');
                const zip = new JSZip();
                const folder = zip.folder(resultTab === 'matted' ? 'matted_frames' : 'raw_frames');
                if (!folder) return;
                message.loading({ content: '正在打包帧图片…', key: 'zip-download', duration: 0 });
                let count = 0;
                for (const r of results) {
                  const img = (resultTab === 'matted' && r.matted_url) ? r.matted_url : r.url;
                  if (!img) continue;
                  try {
                    const resp = await fetch(img);
                    if (!resp.ok) continue;
                    const blob = await resp.blob();
                    const ext = img.match(/\.(jpg|jpeg|png|webp)$/i)?.[1] || 'png';
                    folder.file(r.name || `frame_${String(count).padStart(5, '0')}.${ext}`, blob);
                    count++;
                  } catch { /* 单张失败跳过 */ }
                }
                if (count === 0) { message.destroy('zip-download'); message.warning('没有可打包的图片'); return; }
                const blob = await zip.generateAsync({ type: 'blob' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = `frames_${resultTab}_${new Date().toISOString().slice(0, 10)}.zip`;
                document.body.appendChild(a); a.click(); document.body.removeChild(a);
                URL.revokeObjectURL(url);
                message.destroy('zip-download');
                message.success(`已打包 ${count} 张图片为 ZIP`);
              } catch (err: any) {
                message.destroy('zip-download');
                message.error(`打包失败：${err.message || '请检查网络连接'}`);
              }
            }}
          >
            打包下载 ZIP
          </Button>
          <Button icon={<ReloadOutlined />} size="small" onClick={() => {
            if (activeVideoId) {
              setVideoSessions(prev => prev.filter(s => s.id !== activeVideoId));
              const remaining = videoSessions.filter(s => s.id !== activeVideoId);
              setActiveVideoId(remaining.length > 0 ? remaining[remaining.length - 1].id : null);
            }
          }}>
            清空当前视频
          </Button>
        </Space>
      }
    >
      {/* ★ L 型顶部：视频页签栏（横向，所有视频独立归类） */}
      {videoSessions.length > 0 && (
        <div className="vti-video-tabs">
          {videoSessions.map((s) => {
            const isEmpty = s.frames.length === 0;
            return (
              <div
                key={s.id}
                className={`vti-video-tab${activeVideoId === s.id ? ' active' : ''}${isEmpty ? ' empty' : ''}`}
                onClick={() => { if (!isEmpty) { setActiveVideoId(s.id); setVisibleCount(PAGE_SIZE); } }}
                style={{ opacity: isEmpty ? 0.45 : 1, cursor: isEmpty ? 'not-allowed' : 'pointer' }}
              >
                <VideoCameraOutlined />
                <span>{(s.videoName || '未命名').length > 16 ? (s.videoName || '未命名').slice(0, 16) + '…' : (s.videoName || '未命名')}</span>
                <span className="vti-vtab-badge">{s.frames.length}</span>
              </div>
            );
          })}
        </div>
      )}
      {/* ★ L 型主体：左侧竖排原图/抠图 + 右侧网格 */}
      <div className="vti-lbody">
        {/* ★ 批量抠图进度条（移到这里，图片网格区域顶部，不挤标题栏） */}
        {batchMatting && batchProgress && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '8px 12px', marginBottom: 8,
            background: 'linear-gradient(90deg, #f0fdf4, #ecfdf5)',
            borderRadius: 6, border: '1px solid #bbf7d0',
          }}>
            <LoadingOutlined spin style={{ color: '#16a34a' }} />
            <span style={{ fontSize: 13, color: '#166534', fontWeight: 500 }}>
              批量抠图中
            </span>
            <Progress
              percent={Math.round((batchProgress.done / Math.max(batchProgress.total, 1)) * 100)}
              size="small"
              style={{ width: 160, flexShrink: 0 }}
              status="active"
              strokeColor={{ from: '#22c55e', to: '#16a34a' }}
            />
            <span style={{ fontSize: 12, color: '#15803d', whiteSpace: 'nowrap' }}>
              {batchProgress.done} / {batchProgress.total} 帧
            </span>
          </div>
        )}
        <div className="vti-side-tabs">
          <div
            className={`vti-side-tab${resultTab === 'raw' ? ' active' : ''}`}
            onClick={() => setResultTab('raw')}
          >
            <span>原图</span>
            <span className="vti-side-badge">{results.length}</span>
          </div>
          <div
            className={`vti-side-tab${resultTab === 'matted' ? ' active' : ''}${!hasMatted ? ' disabled' : ''}`}
            onClick={() => { if (hasMatted) setResultTab('matted'); }}
          >
            <span>抠图</span>
            <span className="vti-side-badge">{mattedResults.length}</span>
          </div>
        </div>
        <div className="vti-grid-wrap">
      <div className="vti-results">
        <div className="vti-result-grid">
          {(() => {
            const showMatted = resultTab === 'matted' && hasMatted;
            if (!results || results.length === 0) {
              return (
                <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '40px 0', color: '#999' }}>
                  <FileImageOutlined style={{ fontSize: 32, marginBottom: 8, display: 'block', opacity: 0.3 }} />
                  暂无抽帧结果
                  {activeVideoId && (
                    <div style={{ marginTop: 12 }}>
                      <Button size="small" icon={<ReloadOutlined />} onClick={async () => {
                        const tid = sessionTaskMeta?.task_id;
                        try {
                          const res = await fetch(`${window.location.origin}/api/v1/media/frames/${tid}/list`);
                          if (res.ok) {
                            const data = await res.json();
                            const fl = data.frames || data.files || [];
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
                                  sharpest: !!f.sharpest, dropped: !!f.dropped,
                                };
                              });
                              setVideoSessions(prev => {
                                const updated = prev.map((s: VideoSession) => s.id === activeVideoId ? { ...s, frames: newFrames } : s);
                                try { localStorage.setItem('vti_video_sessions_list', JSON.stringify(updated)); } catch { /* 静默 */ }
                                return updated;
                              });
                              message.success(`重新加载 ${newFrames.length} 张图片`);
                            } else {
                              message.info('API 返回空列表，文件可能尚未生成');
                            }
                          } else {
                            message.error(`加载失败 (HTTP ${res.status})，请确认后端服务已重启到最新版本`);
                          }
                        } catch (e) {
                          message.error('网络请求失败');
                        }
                      }}>
                        重新加载图片
                      </Button>
                    </div>
                  )}
                </div>
              );
            }
            const visibleResults = results.slice(0, visibleCount);
            return visibleResults.map((r, i) => {
              const img = showMatted && r.matted_url ? r.matted_url : r.url;
              const isMattingThis = mattingLoading === i;
              const isMatted = !!r.matted_url;
              const canMatting = !isMatted && !isMattingThis;
              const refImg = showMatted && r.matted_url ? r.matted_url : r.url;
              const canPolygon = canMatting && !!getEffectiveTaskId();
              return (
                <div key={i} className="vti-result-item"
                  style={{ opacity: r.dropped ? 0.45 : 1, cursor: 'pointer', border: isExcluded(r.name, resultTab === 'matted') ? '2px solid #ef4444' : (r.dropped ? '1px dashed #fca5a5' : '1px solid transparent'), borderRadius: 6, padding: 2 }}
                  onClick={() => {
                    // ★ 整张图片任意位置点击 = 切换排除/恢复
                    toggleExclude(r.name, resultTab === 'matted');
                  }}
                  title={isExcluded(r.name, resultTab === 'matted') ? '已排除 - 点击恢复' : '点击排除此张'}
                >
                  <div
                    style={{
                      position: 'relative', width: '100%', aspectRatio: '4/3',
                      cursor: 'pointer',
                      border: isMatted ? '2px solid #10b981' :
                        (isMattingThis ? '2px solid #3b82f6' : '2px solid transparent'),
                      borderRadius: 6,
                      transition: 'border-color 0.2s',
                      overflow: 'hidden',
                    }}
                    data-rindex={i}
                  >
                    <img
                      src={img}
                      alt={r.name}
                      className="vti-result-img"
                      style={{
                        width: '100%', aspectRatio: '4/3', objectFit: 'cover',
                        display: 'block', backgroundColor: '#f1f5f9',
                        borderRadius: 4,
                        opacity: isMattingThis ? 0.5 : 1,
                      }}
                      onError={(e) => {
                        const target = e.target as HTMLImageElement;
                        if (!target.dataset.fallbackSet) {
                          target.dataset.fallbackSet = '1';
                          target.style.backgroundColor = '#e2e8f0';
                          target.style.display = 'flex';
                          target.style.alignItems = 'center';
                          target.style.justifyContent = 'center';
                          target.style.fontSize = '10px';
                          target.style.color = '#94a3b8';
                          target.title = `图片加载失败: ${img}`;
                          target.alt = '加载失败';
                          target.src = 'data:image/svg+xml,' + encodeURIComponent(
                            '<svg xmlns="http://www.w3.org/2000/svg" width="140" height="105" viewBox="0 0 140 105">' +
                            '<rect fill="#e2e8f0" width="140" height="105"/>' +
                            '<text x="70" y="48" text-anchor="middle" fill="#94a3b8" font-size="11">加载失败</text>' +
                            '<text x="70" y="64" text-anchor="middle" fill="#cbd5e1" font-size="9">点击重试</text>' +
                            '</svg>'
                          );
                          // ★ 点击失败的图片可重试加载
                          target.onclick = (ev) => {
                            ev.stopPropagation();
                            delete target.dataset.fallbackSet;
                            target.removeAttribute('style');
                            target.src = img;
                            target.onclick = null;
                          };
                        }
                      }}
                      loading="lazy"
                    />
                    {/* ★ 抠图完成标记 + 导入排除 toggle：保持小图标大小在右上角 */}
                    <div
                      onClick={(e) => { e.stopPropagation(); toggleExclude(r.name, resultTab === 'matted'); }}
                      style={{
                        position: 'absolute', top: -1, right: -1, width: 20, height: 20,
                        background: isExcluded(r.name, resultTab === 'matted') ? '#ef4444' : (isMatted ? '#10b981' : '#3b82f6'),
                        color: '#fff', borderRadius: '0 0 0 6px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 11, fontWeight: 'bold', zIndex: 10, cursor: 'pointer',
                        transition: 'background .2s',
                        opacity: isExcluded(r.name, resultTab === 'matted') ? 0.85 : 1,
                      }}
                      title={isExcluded(r.name, resultTab === 'matted') ? `已排除 - 点击恢复导入` : `点击排除不导入到高斯`}
                    >
                      {isExcluded(r.name, resultTab === 'matted') ? '✕' : '✓'}
                    </div>
                    {r.track_state === 'propagated' && (
                      <div style={{
                        position: 'absolute', top: -1, left: -1, zIndex: 6,
                        background: '#6366f1', color: '#fff', fontSize: 10, fontWeight: 'bold',
                        padding: '1px 5px', borderRadius: '0 0 6px 0',
                      }}>传播</div>
                    )}
                    {r.track_state === 'fallback' && (
                      <div style={{
                        position: 'absolute', top: -1, left: -1, zIndex: 6,
                        background: '#f59e0b', color: '#fff', fontSize: 10, fontWeight: 'bold',
                        padding: '1px 5px', borderRadius: '0 0 6px 0',
                      }}>兜底</div>
                    )}
                    {isMattingThis && (
                      <div style={{
                        position: 'absolute', inset: 0, display: 'flex',
                        alignItems: 'center', justifyContent: 'center',
                        background: 'rgba(59,130,246,0.15)', borderRadius: 4, zIndex: 7,
                      }}>
                        <SyncOutlined spin /> <span style={{ marginLeft: 6, fontSize: 12, color: '#3b82f6' }}>抠图中…</span>
                      </div>
                    )}
                    {/* ★ 已排除图片：半透明红遮罩 + 斜线 */}
                    {isExcluded(r.name, resultTab === 'matted') && !isMattingThis && (
                      <div style={{
                        position: 'absolute', inset: 0, borderRadius: 4, zIndex: 8,
                        background: 'repeating-linear-gradient(135deg, transparent, transparent 6px, rgba(239,68,68,.08) 6px, rgba(239,68,68,.08) 12px)',
                        border: '1.5px solid #fca5a5', pointerEvents: 'none',
                      }}>
                        <div style={{ position: 'absolute', bottom: 4, left: 0, right: 0, textAlign: 'center', fontSize: 10, color: '#dc2626', fontWeight: 600 }}>
                          已排除
                        </div>
                      </div>
                    )}
                    {canPolygon && resultTab === 'raw' && (
                      <div
                        onClick={(e) => { e.stopPropagation(); openPolygonModal(i, refImg); }}
                        style={{
                          position: 'absolute', bottom: 4, right: 4,
                          background: 'rgba(59,130,246,0.85)', color: '#fff', fontSize: 10,
                          padding: '1px 5px', borderRadius: 3, cursor: 'pointer', zIndex: 11,
                        }}
                        title="点击进入放大框选抠图"
                      >放大修图</div>
                    )}
                  </div>
                  <div className="vti-result-name">
                    {r.sharpest && <Tag color="gold" style={{ marginRight: 4, fontSize: 10 }}>最清晰</Tag>}
                    {r.dropped && <Tag color="red" style={{ marginRight: 4, fontSize: 10 }}>已剔除</Tag>}
                    {r.angle_deg !== undefined && r.angle_deg >= 0 && (
                      <Tag color="blue" style={{ marginRight: 4, fontSize: 10 }}>{Math.round(r.angle_deg)}°</Tag>
                    )}
                    {r.sharpness !== undefined && (
                      <span style={{ fontSize: 10, color: '#999' }}>清晰 {r.sharpness}</span>
                    )}
                    <div style={{ fontSize: 10, color: '#bbb', wordBreak: 'break-all', marginTop: 2 }}>{r.name}</div>
                  </div>
                </div>
              );
            });
          })()}
          {results.length > visibleCount && (
            <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '12px 0' }}>
              <Button
                type="link"
                onClick={() => setVisibleCount(prev => Math.min(prev + PAGE_SIZE, results.length))}
                style={{ fontSize: 12 }}
              >
                加载更多 ({results.length - visibleCount} 张剩余) ↓
              </Button>
            </div>
          )}
          {visibleCount >= results.length && results.length > PAGE_SIZE && (
            <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '8px 0', color: '#aaa', fontSize: 11 }}>
              已显示全部 {results.length} 帧
            </div>
          )}
        </div>
      </div>
      </div>
      </div>

      {/* ★ 放大框选 Modal */}
      <PolygonSelectModal
        open={polygonModalOpen}
        img={polygonModalImg}
        selectIdx={polygonSelectIdx}
        points={polygonPoints}
        closed={polygonClosed}
        canvasRef={polygonModalCanvasRef}
        onClose={closePolygonModal}
        onCanvasClick={handleModalCanvasClick}
        onCanvasDoubleClick={() => { if (polygonPoints.length >= 3 && !polygonClosed) closePolygon(); }}
        onClosePolygon={closePolygon}
        onUndoPoint={undoLastPoint}
        onClearPolygon={clearPolygon}
        onMatSingle={() => { executePolygonMatting(); closePolygonModal(); }}
        onMatBatch={handleBatchMatting}
        pendingCount={pendingCount}
      />
    </Card>
  );
};

export default FrameResultGrid;
