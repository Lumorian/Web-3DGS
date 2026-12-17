/**
 * AnnotationToolbar - 标注编辑器顶部工具条
 *
 * 可附加到任意父页面（如模型详情页、ShowcaseModal、菜单界面）。
 * 提供"进入编辑/保存/取消"按钮 + 保存状态提示。
 *
 * 设计参考：Figma 顶部操作条、Notion 编辑模式切换器。
 *
 * @version 1.0.0
 */
import React from 'react';
import { useTranslation } from '../../i18n';

export interface AnnotationToolbarProps {
  /** 当前是否编辑模式 */
  editing: boolean;
  /** 是否允许编辑（来自后台配置或权限） */
  editable?: boolean;
  /** 保存状态文本（"已保存"/"正在保存"/"保存失败"） */
  saveBanner?: string;
  /** 进入编辑回调 */
  onStartEdit: () => void;
  /** 取消编辑回调 */
  onCancelEdit: () => void;
  /** 保存回调 */
  onSave: () => void | Promise<void>;
  /** 保存中状态 */
  saving?: boolean;
}

export const AnnotationToolbar: React.FC<AnnotationToolbarProps> = ({
  editing,
  editable = true,
  saveBanner,
  onStartEdit,
  onCancelEdit,
  onSave,
  saving,
}) => {
  const { t } = useTranslation();
  if (!editable) return null;

  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8,
      padding: '8px 14px',
      background: 'rgba(15,17,26,0.92)',
      backdropFilter: 'blur(12px)',
      border: '1px solid rgba(255,255,255,0.1)',
      borderRadius: 24,
      boxShadow: '0 4px 20px rgba(0,0,0,0.3)',
    }}>
      {saveBanner && (
        <span style={{ fontSize: 12, color: '#94a3b8' }}>{saveBanner}</span>
      )}
      {!editing ? (
        <button onClick={onStartEdit} style={btnStyle(false)}>
          ✏️ {t.annotationEditor.enterEdit}
        </button>
      ) : (
        <>
          <button onClick={onCancelEdit} style={btnStyleCancel}>
            ✕ {t.annotationEditor.cancel}
          </button>
          <button onClick={onSave} disabled={saving} style={btnStyle(true, saving)}>
            {saving ? t.annotationEditor.saving : t.annotationEditor.save}
          </button>
        </>
      )}
    </div>
  );
};

const btnStyle = (primary: boolean, disabled = false): React.CSSProperties => ({
  padding: '6px 16px',
  borderRadius: 16,
  border: primary ? '1px solid rgba(34,197,94,0.5)' : '1px solid rgba(96,165,250,0.5)',
  background: primary ? 'rgba(34,197,94,0.2)' : 'rgba(96,165,250,0.2)',
  color: primary ? '#86efac' : '#93c5fd',
  cursor: disabled ? 'not-allowed' : 'pointer',
  fontSize: 13,
  fontWeight: 600,
  opacity: disabled ? 0.6 : 1,
});

const btnStyleCancel: React.CSSProperties = {
  padding: '6px 16px',
  borderRadius: 16,
  border: '1px solid rgba(148,163,184,0.4)',
  background: 'rgba(148,163,184,0.1)',
  color: '#cbd5e1',
  cursor: 'pointer',
  fontSize: 13,
};

export default AnnotationToolbar;