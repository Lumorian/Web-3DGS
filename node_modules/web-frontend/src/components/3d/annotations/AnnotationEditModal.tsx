/**
 * AnnotationEditModal - 中央模态（其域标准交互：命中缓存 → 模态填表 → 确认才落点）
 *
 * ★ 字段拆分（其域 UI）：主标题* / 副标题 / 详情 / 超链接(URL+命名) / 媒体上传
 * ★ 校验：标题非空 + URL 格式 + 媒体 50M 上限 + 二次确认防误触
 * ★ 复用 FieldRenderer 的字段分发，自定义渲染器零改动扩展
 *
 * @date 2026-08-24（S1 · 标注 UX 闭环）
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ModelAnnotation } from './types/ModelAnnotationTypes';

/** 模态确认时回传的表单数据（links 兼容旧数据 label / 新数据 name 双命名） */
export interface AnnotationModalData {
  title: string;
  subtitle?: string;
  description: string;
  links?: { url: string; name?: string; label?: string }[];
  media?: ModelAnnotation['media'];
}

export interface AnnotationEditModalProps {
  open: boolean;
  isZh?: boolean;
  /** create=新建 / edit=编辑已有 */
  mode: 'create' | 'edit';
  /** 命中坐标（模型局部坐标，仅 create 显示） */
  position?: [number, number, number] | null;
  /** 编辑模式初始值 */
  initial?: Partial<AnnotationModalData>;
  /** 取消（清缓存、不落点） */
  onCancel: () => void;
  /** 确认（回传表单数据，由上层落点/更新） */
  onConfirm: (data: AnnotationModalData) => void;
}

/** 媒体大小格式化 */
function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${bytes}B`;
}

/** 媒体规格：50MB 上限 / 图片 1920×1080 推荐 */
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const REC_W = 1920;

export const AnnotationEditModal: React.FC<AnnotationEditModalProps> = ({
  open, isZh = true, mode, position, initial, onCancel, onConfirm,
}) => {
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [url, setUrl] = useState('');
  const [urlName, setUrlName] = useState('');
  const [media, setMedia] = useState<ModelAnnotation['media'] | undefined>(undefined);
  const [mediaErr, setMediaErr] = useState('');
  const [formErr, setFormErr] = useState('');
  const [loading, setLoading] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

  // 打开时初始化 / 关闭时清空
  useEffect(() => {
    if (open) {
      setTitle(initial?.title ?? '');
      setSubtitle(initial?.subtitle ?? '');
      setDescription(initial?.description ?? '');
      const firstLink = initial?.links?.[0];
      setUrl(firstLink?.url ?? '');
      setUrlName(firstLink?.name ?? firstLink?.label ?? '');
      setMedia(initial?.media);
      setMediaErr('');
      setFormErr('');
      window.setTimeout(() => titleRef.current?.focus(), 60);
    } else {
      setMedia(undefined);
      setMediaErr('');
      setFormErr('');
    }
  }, [open, initial]);

  if (!open) return null;

  /** 媒体上传：FileReader → dataUrl + 尺寸 + 50M 校验 */
  const handleMediaFile = (file: File) => {
    if (file.size > MAX_MEDIA_BYTES) {
      setMediaErr(isZh ? '⚠️ 文件超过 50MB 上限' : '⚠️ File exceeds 50MB limit');
      setMedia(undefined);
      return;
    }
    setMediaErr('');
    setLoading(true);
    const reader = new FileReader();
    reader.onload = () => {
      const isImage = file.type.startsWith('image/');
      const item: ModelAnnotation['media'] = {
        type: isImage ? 'image' : 'video',
        dataUrl: reader.result as string,
        size: file.size,
      };
      if (isImage) {
        const img = new Image();
        img.onload = () => {
          // ★ 必须生成新对象引用，否则 React 可能跳过 re-render
          setMedia({ ...item, width: img.naturalWidth, height: img.naturalHeight });
          setLoading(false);
        };
        img.onerror = () => { setMedia({ ...item }); setLoading(false); };
        img.src = reader.result as string;
      } else {
        setMedia(item);
        setLoading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = () => {
    if (!title.trim()) {
      setFormErr(isZh ? '⚠️ 标题不能为空' : '⚠️ Title is required');
      return;
    }
    if (url && !/^https?:\/\/|^mailto:|^#/.test(url.trim())) {
      setFormErr(isZh ? '⚠️ 链接格式不正确（需 http/https）' : '⚠️ Invalid URL format');
      return;
    }
    // ★ 移除二次确认勾选：避免用户忘记勾选而误丢草稿；标题非空 + URL 格式校验已足够
    const data: AnnotationModalData = {
      title: title.trim(),
      subtitle: subtitle.trim() || undefined,
      description,
      links: url.trim() ? [{ url: url.trim(), name: urlName.trim() || undefined }] : undefined,
      media,
    };
    onConfirm(data);
  };

  return createPortal(
    <>
    <style>{AE_MODAL_CSS}</style>
    <div className="ae-modal-mask" onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="ae-modal">
        <div className="ae-modal-head">
          <div>
            <div className="ae-modal-title">
              {mode === 'create'
                ? (isZh ? '📍 新建标注' : '📍 New Annotation')
                : (isZh ? '✏️ 编辑标注' : '✏️ Edit Annotation')}
            </div>
            <div className="ae-modal-sub">
              {mode === 'create' && position
                ? `${isZh ? '命中坐标' : 'Hit position'} (${position.map((n) => n.toFixed(2)).join(', ')}) · ${isZh ? '模型局部坐标' : 'model-local'}`
                : (isZh ? '填写信息后确认落点' : 'Fill and confirm')}
            </div>
          </div>
          <button className="ae-modal-close" onClick={onCancel}>✕</button>
        </div>

        <div className="ae-modal-body">
          <div className="field">
            <label>{isZh ? '主标题 *' : 'Title *'}</label>
            <input ref={titleRef} value={title} maxLength={80}
              onChange={(e) => { setTitle(e.target.value); if (formErr) setFormErr(''); }}
              placeholder={isZh ? '请输入标注标题' : 'Enter annotation title'} />
          </div>
          <div className="field">
            <label>{isZh ? '副标题' : 'Subtitle'}</label>
            <input value={subtitle} maxLength={120}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder={isZh ? '楼层/设备等次要信息' : 'Floor / device info'} />
          </div>
          <div className="field">
            <label>{isZh ? '详情' : 'Description'}</label>
            <textarea rows={3} value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={isZh ? '补充描述信息…' : 'Extra details…'} />
          </div>

          {/* 媒体上传 */}
          <div className="field ae-media-field">
            <label>
              {isZh ? '媒体（图片 / 视频 · 推荐 1920×1080 · ≤50MB）' : 'Media (image/video · ≤50MB)'}
            </label>
            {media ? (
              <div className="ae-media-preview">
                {media.type === 'image'
                  ? <img
                      src={media.dataUrl}
                      alt=""
                      style={{ maxHeight: 90, borderRadius: 8, maxWidth: '100%', objectFit: 'cover' }}
                      onError={() => setMediaErr(isZh ? '⚠️ 图片无法解码，请换一张' : '⚠️ Image decode failed')}
                    />
                  : <video src={media.dataUrl} controls style={{ maxHeight: 90, borderRadius: 8, maxWidth: '100%' }} />}
                <div className="ae-media-meta">
                  <span>
                    {isZh ? `已上传 ${fmtSize(media.size)}` : `Uploaded ${fmtSize(media.size)}`}
                    {media.width ? ` · ${media.width}×${media.height}` : ''}
                    {media.width && Math.max(media.width, REC_W) > REC_W ? ` · ${isZh ? '建议 ≤1920' : 'rec ≤1920'}` : ''}
                  </span>
                  <button className="ae-btn ghost" onClick={() => setMedia(undefined)}>{isZh ? '移除' : 'Remove'}</button>
                </div>
              </div>
            ) : (
              <label className={`ae-media-zone${loading ? ' uploading' : ''}`}>
                {loading
                  ? (isZh ? '⏳ 上传中…' : '⏳ Uploading…')
                  : (isZh ? '＋ 点击上传 或 拖拽文件到此处' : '＋ Click or drop file here')}
                <input type="file" accept="image/*,video/*" style={{ display: 'none' }}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleMediaFile(f); e.target.value = ''; }} />
              </label>
            )}
            {mediaErr && <div className="ae-err">{mediaErr}</div>}
          </div>

          {/* 超链接 */}
          <div className="field-row">
            <div className="field">
              <label>{isZh ? '超链接 URL' : 'Link URL'}</label>
              <input value={url} onChange={(e) => setUrl(e.target.value)}
                placeholder="https://..." />
            </div>
            <div className="field">
              <label>{isZh ? '链接命名' : 'Link name'}</label>
              <input value={urlName} onChange={(e) => setUrlName(e.target.value)}
                placeholder={isZh ? '查看详情' : 'View details'} />
            </div>
          </div>

          {formErr && <div className="ae-err">{formErr}</div>}
        </div>

        <div className="ae-modal-foot">
          <button className="ae-btn ghost" onClick={onCancel}>{isZh ? '取消' : 'Cancel'}</button>
          <button className="ae-btn primary" onClick={handleConfirm}>
            {mode === 'create' ? (isZh ? '✓ 确认添加标注' : '✓ Add annotation') : (isZh ? '✓ 保存修改' : '✓ Save')}
          </button>
        </div>
      </div>
    </div>
    </>,
    document.body,
  );
};

/** 模态样式（自包含：`.ae-*` 命名空间 + CSS 变量回退值，不依赖宿主样式表） */
const AE_MODAL_CSS = `
.ae-modal-mask{position:fixed;inset:0;background:rgba(5,8,14,.72);backdrop-filter:blur(3px);z-index:1000;display:flex;align-items:center;justify-content:center}
.ae-modal{width:480px;max-height:88vh;overflow-y:auto;background:var(--panel,#171a24);border:1px solid var(--border,rgba(255,255,255,.08));border-radius:12px;box-shadow:0 20px 60px rgba(0,0,0,.6);animation:aeFadeUp .25s ease;color:var(--text,#e6e9f2)}
@keyframes aeFadeUp{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.ae-modal-head{padding:16px 20px;border-bottom:1px solid var(--border,rgba(255,255,255,.08));display:flex;align-items:flex-start}
.ae-modal-title{font-size:15px;font-weight:700}
.ae-modal-sub{font-size:11px;color:var(--text-dim,#8a90a3);margin-top:3px;font-family:ui-monospace,monospace}
.ae-modal-close{margin-left:auto;width:26px;height:26px;border-radius:6px;border:1px solid var(--border,rgba(255,255,255,.08));background:var(--bg-2,#12141c);color:var(--text-dim,#8a90a3);cursor:pointer;font-size:13px}
.ae-modal-close:hover{color:var(--text,#e6e9f2)}
.ae-modal-body{padding:18px 20px;display:flex;flex-direction:column;gap:12px}
/* ★ 模态字段也用左右布局（与属性面板统一） */
.ae-modal-body .field{display:flex;flex-direction:row;align-items:center;gap:10px;min-height:30px}
.ae-modal-body .field label{flex-shrink:0;width:64px;font-size:12px;color:var(--text-dim,#8a90a3);text-align:right;line-height:1.2}
.ae-modal-body .field input,.ae-modal-body .field textarea,.ae-modal-body .field select{flex:1;min-width:0;background:var(--bg-2,#12141c);border:1px solid var(--border,rgba(255,255,255,.08));border-radius:6px;padding:7px 10px;font-size:13px;color:var(--text,#e6e9f2);outline:none;width:auto}
.ae-modal-body .field input:focus,.ae-modal-body .field textarea:focus{border-color:var(--primary,#3b82f6)}
.ae-modal-body .field-row{display:flex;gap:10px}
.ae-modal-body .field-row .field{flex:1}
.ae-media-zone{border:1.5px dashed var(--border,rgba(255,255,255,.18));border-radius:8px;padding:24px 16px;text-align:center;color:var(--text-dim,#8a90a3);font-size:12px;cursor:pointer;transition:all .15s;background:var(--bg-2,#12141c);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;min-height:88px}
.ae-media-zone:hover{border-color:var(--primary,#3b82f6);color:var(--primary,#3b82f6)}
.ae-media-zone.uploading{border-color:var(--success,#22c55e);color:var(--success,#22c55e)}
/* ★ 修复媒体上传区布局：媒体字段改为全宽（label 上 + 上传区下），不再被左标签挤成窄竖条 */
.ae-modal-body .field.ae-media-field{flex-direction:column;align-items:stretch;gap:6px;width:100%}
.ae-modal-body .field.ae-media-field label{width:auto;text-align:left;line-height:1.4;white-space:normal}
.ae-media-preview{display:flex;flex-direction:column;gap:6px}
.ae-media-meta{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--text-dim,#8a90a3)}
.ae-err{font-size:11px;color:var(--danger,#ef4444)}
.ae-confirm-row{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-dim,#8a90a3);cursor:pointer}
.ae-confirm-row input{accent-color:var(--primary,#3b82f6)}
.ae-modal-foot{padding:14px 20px;border-top:1px solid var(--border,rgba(255,255,255,.08));display:flex;justify-content:flex-end;gap:10px}
.ae-btn{padding:7px 16px;border-radius:7px;cursor:pointer;font-size:12px;border:1px solid var(--border,rgba(255,255,255,.1));background:var(--bg-2,#12141c);color:var(--text,#e6e9f2);transition:all .15s}
.ae-btn:hover{border-color:var(--primary,#3b82f6);color:var(--primary,#3b82f6)}
.ae-btn.primary{background:var(--primary,#3b82f6);border-color:var(--primary,#3b82f6);color:#fff}
.ae-btn.primary:hover{filter:brightness(1.1);color:#fff}
.ae-btn.ghost{background:transparent}
`;
