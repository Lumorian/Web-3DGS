/** 视频抽帧页面样式表（注入式 CSS）
 * 单独抽离，避免主文件体积过大，便于统一维护样式。
 */
export const VIDEO_TO_IMGS_CSS = `
/* 页面容器 — 突破父级 margin+padding，100% 利用宽度 */
.vti-page {
  width: calc(100% + 48px);  /* 抵消父级 padding:24 的两侧共48px */
  margin: -24px -48px 0 -24px; /* 上-24(抵消margin) 右-48(抵消margin+padding) 下0 左-24(抵消margin) */
  padding: 0 0 16px;
}

/* Hero 区域 - 紧凑版 */
.vti-hero {
  position: relative; overflow: hidden;
  border-radius: 10px; padding: 10px 16px; margin-bottom: 12px;
  background: linear-gradient(135deg, #1e40af 0%, #3b82f6 50%, #06b6d4 100%);
  border: 1px solid rgba(59,130,246,0.22);
  box-shadow: 0 3px 12px -6px rgba(59,130,246,0.30);
}
.vti-hero::before {
  content: ''; position: absolute; right: -40px; top: -40px; width: 160px; height: 160px;
  background: radial-gradient(circle, rgba(255,255,255,0.08), transparent 70%); filter: blur(6px);
}
.vti-hero-badges { display: flex; gap: 7px; flex-wrap: wrap; }
.vti-badge {
  background: rgba(255,255,255,0.14); border: 1px solid rgba(255,255,255,0.22);
  color: #fff; padding: 3px 10px; border-radius: 16px; font-size: 11.5px;
  backdrop-filter: blur(8px); display: inline-flex; align-items: center; gap: 4px;
}

/* 快速导航标签 */
.vti-nav-tags { margin-bottom: 10px; }
.vti-nav-tag {
  cursor: pointer; transition: all .2s; border-radius: 20px; padding: 6px 18px;
  border: 1px solid #e5e7eb; background: #fff; font-size: 13.5px;
}
.vti-nav-tag:hover { border-color: #3b82f6; color: #3b82f6; }

/* 主布局：左右分栏 — 右侧固定宽度刚好容纳5个tab */
.vti-main-grid {
  display: grid; grid-template-columns: 1fr 460px; gap: 14px;
  align-items: start;
}
@media (max-width: 960px) { .vti-main-grid { grid-template-columns: 1fr; } }

/* 卡片统一样式 */
.vti-card {
  border-radius: 14px !important; border: 1px solid #e5e7eb !important;
  box-shadow: 0 4px 20px -10px rgba(15,23,42,0.12) !important; overflow: hidden;
}
.vti-card .ant-card-head {
  background: #fafbfc; border-bottom: 1px solid #f0f1f3;
  padding: 0 18px; min-height: 48px; display: flex; align-items: center;
}
.vti-card .ant-card-head-title { padding: 0; font-size: 14.5px; font-weight: 600; color: #1e293b; }
.vti-card .ant-card-body { padding: 14px; }
.vti-card-icon {
  width: 38px; height: 38px; border-radius: 10px; display: inline-flex;
  align-items: center; justify-content: center; font-size: 19px; margin-right: 10px;
}

/* 上传区域 — 紧凑高度 */
.vti-upload-zone {
  border: 2.5px dashed #93c5fd; border-radius: 14px; padding: 24px 20px; text-align: center;
  background: linear-gradient(180deg, #eff6ff, #dbeafe); transition: all .25s ease;
  cursor: pointer; position: relative;
}
.vti-upload-zone:hover {
  border-color: #3b82f6; background: linear-gradient(180deg, #dbeafe, #bfdbfe);
  transform: translateY(-1px); box-shadow: 0 8px 24px -8px rgba(59,130,246,0.35);
}
.vti-upload-icon { font-size: 42px; color: #3b82f6; margin-bottom: 8px; }
.vti-upload-title { font-size: 16px; font-weight: 600; color: #1e293b; margin-bottom: 4px; }
.vti-upload-hint { font-size: 13px; color: #64748b; margin-bottom: 2px; }
.vti-upload-formats { font-size: 12px; color: #94a3b8; margin-top: 6px; }
.vti-upload-btn {
  margin-top: 12px; height: 40px; padding: 0 28px; font-size: 14px; font-weight: 600;
  border-radius: 10px; background: linear-gradient(135deg, #f97316, #ea580c);
  border: none; color: #fff; box-shadow: 0 4px 14px -4px rgba(249,115,22,0.5);
  transition: all .2s;
}
.vti-upload-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 20px -4px rgba(249,115,22,0.55); }
.vti-features { margin-top: 16px; display: flex; justify-content: center; gap: 20px; font-size: 13px; color: #64748b; }
.vti-feature-item { display: inline-flex; align-items: center; gap: 5px; }

/* Tab 切换按钮组 */
.vti-source-tabs { display: flex; gap: 8px; margin-bottom: 16px; }
.vti-source-tab {
  padding: 8px 18px; border: 1px solid #e5e7eb; border-radius: 8px;
  cursor: pointer; font-size: 13.5px; background: #fff; color: #64748b;
  transition: all .2s; user-select: none;
}
.vti-source-tab:hover { border-color: #3b82f6; color: #3b82f6; }
.vti-source-tab.active {
  background: #1e293b; color: #fff; border-color: #1e293b;
  font-weight: 600;
}

/* 设置面板 */
.vti-settings-section { margin-bottom: 18px; }
.vti-settings-label {
  font-size: 13px; font-weight: 600; color: #374151; margin-bottom: 8px;
  display: block;
}
.vti-format-options { display: flex; gap: 8px; }
.vti-format-btn {
  flex: 1; padding: 8px 0; text-align: center; border-radius: 8px; border: 1.5px solid #e5e7eb;
  cursor: pointer; font-size: 13.5px; font-weight: 600; transition: all .2s;
  background: #fff; color: #374151;
}
.vti-format-btn:hover { border-color: #3b82f6; color: #3b82f6; }
.vti-format-btn.active { background: #1e293b; border-color: #1e293b; color: #fff; }

/* 进度面板 */
.vti-progress-item { margin-bottom: 14px; }
.vti-progress-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
.vti-progress-label { font-size: 13px; color: #475569; display: flex; align-items: center; gap: 6px; }
.vti-progress-value { font-size: 12.5px; color: #94a3b8; font-weight: 500; }

/* 抽帧进度面板（处理中状态） */
.vti-progress-panel {
  background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%);
  border: 1px solid #bae6fd;
  border-radius: 10px;
  padding: 12px 14px;
}
.vti-progress-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}
.vti-progress-steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.vti-step {
  display: flex;
  align-items: center;
  gap: 10px;
}
.vti-step-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 160px;
  flex-shrink: 0;
}
.vti-step-icon {
  width: 22px; height: 22px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; color: white; font-weight: 600;
  flex-shrink: 0;
}
.vti-step-label {
  font-size: 13px; color: #334155; line-height: 1.3;
}
.vti-step-sub {
  font-size: 12px; color: #64748b; font-weight: 500;
}

/* 视频信息卡片 */
.vti-video-info { margin-top: 14px; }
.vti-info-row { display: flex; justify-content: space-between; padding: 6px 0; font-size: 13px; }
.vti-info-key { color: #64748b; }
.vti-info-val { color: #1e293b; font-weight: 500; }

/* 操作按钮 */
.vti-action-bar { display: flex; gap: 10px; margin-top: 14px; }

/* 功能特性网格（4句，2列布局，蓝色勾选图标） */
.vti-feature-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px;
  margin-top: 16px; padding: 12px 16px;
  background: #f0f7ff; border-radius: 8px; border: 1px solid #d4e8ff;
}
.vti-feature-item-row {
  display: flex; align-items: flex-start; gap: 8px;
  font-size: 13px; color: #334155; line-height: 1.5;
}
.vti-feature-check {
  color: #3b82f6; font-size: 15px; margin-top: 1px; flex-shrink: 0;
}
.vti-start-btn {
  flex: 1; height: 46px; font-size: 15px; font-weight: 600; border-radius: 10px;
  background: linear-gradient(135deg, #f97316, #ea580c); border: none; color: #fff;
  box-shadow: 0 4px 14px -4px rgba(249,115,22,0.45); transition: all .2s;
  display: flex; align-items: center; justify-content: center; gap: 8px;
}
.vti-start-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 6px 20px -4px rgba(249,115,22,0.5); }
.vti-start-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.vti-replace-btn {
  height: 46px; padding: 0 20px; border-radius: 10px; border: 1px solid #e5e7eb;
  background: #fff; font-size: 14px; transition: all .2s;
}
.vti-replace-btn:hover { border-color: #94a3b8; }

/* 结果预览区 */
.vti-results { margin-top: 6px; }
.vti-result-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(100px, 1fr)); gap: 8px; }
.vti-result-item {
  border-radius: 6px; overflow: visible; border: 1px solid #e5e7eb;
  transition: all .15s; cursor: pointer; position: relative; background: #f8fafc;
}
.vti-result-item:hover { border-color: #3b82f6; box-shadow: 0 2px 8px -2px rgba(59,130,246,0.25); transform: translateY(-1px); }
.vti-result-img { width: 100%; aspect-ratio: 4/3; object-fit: cover; display: block; }
.vti-result-name { padding: 4px 6px; font-size: 10.5px; color: #64748b; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

/* ★ 多边形选择模式样式 */
.vti-result-item[data-polygon-active="true"] {
  z-index: 100;
  box-shadow: 0 4px 16px -4px rgba(59,130,246,0.40);
}
.vti-poly-hint {
  position: absolute; top: 6px; left: 50%; transform: translateX(-50%);
  background: rgba(30,64,175,0.90); color: #fff; font-size: 10.5px;
  padding: 2px 10px; border-radius: 10px; pointer-events: none; z-index: 8;
  white-space: nowrap; animation: vti-pulse-hint 1.8s ease-in-out infinite;
}
@keyframes vti-pulse-hint {
  0%, 100% { opacity: 0.85; }
  50% { opacity: 1; }
}

/* 状态标签 */
.vti-status-ready { background: #dcfce7; color: #166534; border-color: #86efac; }
.vti-status-processing { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
.vti-status-done { background: #dbeafe; color: #1e40af; border-color: #93c5fd; }

/* ===================== L 型布局：顶部视频页签栏 + 左侧原图/抠图竖排 + 右侧网格 ===================== */

/* 顶部视频页签栏（横向，贴卡片顶部外侧） */
.vti-video-tabs {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  margin: 0 0 8px; padding-bottom: 6px;
  border-bottom: 1px solid #eef0f3;
}
.vti-video-tab {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 6px 14px; border-radius: 8px; cursor: pointer;
  font-size: 13px; border: 1px solid #e5e7eb; background: #fff; color: #64748b;
  transition: all .2s; user-select: none; white-space: nowrap;
}
.vti-video-tab:hover { border-color: #3b82f6; color: #3b82f6; }
.vti-video-tab.active {
  background: linear-gradient(135deg, #1e40af, #3b82f6); color: #fff; border-color: #3b82f6;
  font-weight: 600; box-shadow: 0 3px 10px -4px rgba(59,130,246,0.5);
}
.vti-video-tab .vti-vtab-badge {
  min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px;
  background: #52c41a; color: #fff; font-size: 11px; line-height: 18px; text-align: center;
}
.vti-video-tab.active .vti-vtab-badge { background: rgba(255,255,255,0.25); }
.vti-video-tab.empty .vti-vtab-badge { background: #d9d9d9; }

/* L 型主体：左侧竖排 Tabs + 右侧网格（保留原 L 型布局） */
.vti-lbody { display: grid; grid-template-columns: 80px 1fr; gap: 8px; align-items: start; }
@media (max-width: 720px) { .vti-lbody { grid-template-columns: 1fr; } }

/* 左侧竖排原图/抠图/导入切换（L 型的左竖边，保持原卡片风格 + 内部横向横排） */
.vti-side-tabs { display: flex; flex-direction: column; gap: 6px; position: sticky; top: 12px; }
.vti-side-tab {
  display: flex; flex-direction: row; align-items: center; justify-content: center; gap: 4px;
  padding: 7px 4px; border-radius: 8px; cursor: pointer; font-size: 12px; font-weight: 600;
  border: 1.5px solid #e5e7eb; background: #fff; color: #64748b; transition: all .2s; user-select: none;
  line-height: 1.3; white-space: nowrap;
}
.vti-side-tab:hover { border-color: #3b82f6; color: #3b82f6; }
.vti-side-tab.active {
  background: linear-gradient(135deg, #1e293b, #334155); color: #fff; border-color: #1e293b;
  box-shadow: 0 4px 12px -4px rgba(30,41,59,0.4);
}
.vti-side-tab .vti-side-badge {
  font-size: 11px; font-weight: 500; padding: 1px 8px; border-radius: 10px; background: #eef2ff; color: #4338ca;
}
.vti-side-tab.active .vti-side-badge { background: rgba(255,255,255,0.2); color: #fff; }
.vti-side-tab.disabled { opacity: 0.4; cursor: not-allowed; }
.vti-side-tab.import-tab {
  margin-top: 4px; border-style: dashed; border-color: #16a34a; color: #16a34a;
  background: #f0fdf4;
}
.vti-side-tab.import-tab.active {
  background: linear-gradient(135deg, #16a34a, #22c55e); border-color: #16a34a; color: #fff;
}
.vti-side-tab.import-tab .vti-side-badge { background: #dcfce7; color: #15803d; }
.vti-side-tab.import-tab.active .vti-side-badge { background: rgba(255,255,255,0.2); color: #fff; }

/* 右侧网格容器（L 型的右主体） */
.vti-grid-wrap { min-width: 0; }

/* 响应式 */
@media (max-width: 768px) {
  .vti-hero { padding: 20px; }
  .vti-hero-title { font-size: 20px !important; }
  .vti-main-grid { grid-template-columns: 1fr; }
  .vti-format-options { flex-direction: column; }
}
`;
