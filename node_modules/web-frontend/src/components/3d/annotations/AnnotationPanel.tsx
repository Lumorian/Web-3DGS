/**
 * AnnotationPanel - 热点标注编辑侧栏面板
 *
 * 功能：
 * - 标注列表（选中跳转 / 删除 / 清空）
 * - 编辑表单（标题/描述/颜色/图标/图片/链接）
 * - JSON 导入导出
 *
 * 仅编辑模式下显示
 *
 * @version 1.0.0
 */
import React, { useState } from 'react';
import type { ModelAnnotation } from './types/ModelAnnotationTypes';

export interface AnnotationPanelProps {
  annotations: ModelAnnotation[];
  selectedId: string | null;
  language?: 'zh-CN' | 'en-US';
  onSelect: (id: string) => void;
  onUpdate: (id: string, patch: Partial<ModelAnnotation>) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  onExport: () => string;
  onImport: (json: string) => boolean;
  onFocus: (id: string) => void;
}

export const AnnotationPanel: React.FC<AnnotationPanelProps> = ({
  annotations,
  selectedId,
  language = 'zh-CN',
  onSelect,
  onUpdate,
  onDelete,
  onClear,
  onExport,
  onImport,
  onFocus,
}) => {
  const isZh = language === 'zh-CN';
  const selected = annotations.find(a => a.id === selectedId) || null;

  // 表单状态（选中标注的本地编辑副本）
  const [form, setForm] = useState<{ title: string; description: string; color: string; icon: string }>({
    title: '', description: '', color: '#ff4757', icon: '',
  });

  // 当 selected 变化时同步表单
  React.useEffect(() => {
    if (selected) {
      setForm({
        title: selected.title,
        description: selected.description,
        color: selected.color || '#ff4757',
        icon: selected.icon || '',
      });
    }
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleExport = () => {
    const json = onExport();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `annotations-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      onImport(String(reader.result));
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="ann-panel">
      {/* 头部 */}
      <div className="ann-panel-header">
        <span>{isZh ? '热点标注' : 'Annotations'}</span>
        <span className="ann-panel-count">{annotations.length}</span>
      </div>

      {/* 工具按钮 */}
      <div className="ann-panel-tools">
        <button onClick={handleExport}>{isZh ? '导出' : 'Export'}</button>
        <label className="ann-panel-import-btn">
          {isZh ? '导入' : 'Import'}
          <input type="file" accept=".json" onChange={handleImport} hidden />
        </label>
        <button
          className="ann-panel-danger"
          onClick={() => { if (isZh ? confirm('确认清空所有标注？') : confirm('Clear all annotations?')) onClear(); }}
          disabled={annotations.length === 0}
        >
          {isZh ? '清空' : 'Clear'}
        </button>
      </div>

      {/* 标注列表 */}
      <div className="ann-panel-list">
        {annotations.length === 0 ? (
          <div className="ann-panel-empty">{isZh ? '暂无标注，点击模型表面添加' : 'No annotations. Click model to add.'}</div>
        ) : (
          annotations.map((a, i) => (
            <div
              key={a.id}
              className={`ann-panel-item ${a.id === selectedId ? 'ann-panel-item-active' : ''}`}
              onClick={() => onSelect(a.id)}
            >
              <span className="ann-panel-item-color" style={{ background: a.color || '#ff4757' }} />
              <div className="ann-panel-item-body">
                <div className="ann-panel-item-title">
                  <span className="ann-panel-item-num">{i + 1}</span>
                  {a.title}
                </div>
                {a.description && <div className="ann-panel-item-desc">{a.description}</div>}
              </div>
              <div className="ann-panel-item-actions">
                <button className="ann-panel-item-focus" onClick={(e) => { e.stopPropagation(); onFocus(a.id); }} title={isZh ? '定位' : 'Focus'}>◎</button>
                <button className="ann-panel-item-del" onClick={(e) => { e.stopPropagation(); onDelete(a.id); }} title={isZh ? '删除' : 'Delete'}>×</button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* 编辑表单 */}
      {selected && (
        <div className="ann-panel-form">
          <div className="ann-panel-form-title">{isZh ? '编辑标注' : 'Edit Annotation'}</div>
          <label>
            {isZh ? '标题' : 'Title'}
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              onBlur={() => onUpdate(selected.id, { title: form.title || (isZh ? '标注' : 'Annotation') })}
            />
          </label>
          <label>
            {isZh ? '描述' : 'Description'}
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              onBlur={() => onUpdate(selected.id, { description: form.description })}
              rows={3}
            />
          </label>
          <div className="ann-panel-form-row">
            <label>
              {isZh ? '颜色' : 'Color'}
              <input
                type="color"
                value={form.color}
                onChange={(e) => { setForm({ ...form, color: e.target.value }); onUpdate(selected.id, { color: e.target.value }); }}
              />
            </label>
            <label>
              {isZh ? '图标' : 'Icon'}
              <input
                value={form.icon}
                placeholder="📌"
                onChange={(e) => setForm({ ...form, icon: e.target.value })}
                onBlur={() => onUpdate(selected.id, { icon: form.icon })}
              />
            </label>
          </div>
        </div>
      )}

      <style>{`
        .ann-panel {
          position: absolute;
          top: 60px;
          right: 16px;
          width: 280px;
          max-height: calc(100% - 90px);
          display: flex;
          flex-direction: column;
          background: rgba(15,17,26,0.92);
          backdrop-filter: blur(12px);
          border: 1px solid rgba(255,255,255,0.1);
          border-radius: 12px;
          overflow: hidden;
          z-index: 40;
          color: #fff;
        }
        .ann-panel-header {
          padding: 12px 14px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 14px;
          font-weight: 700;
          border-bottom: 1px solid rgba(255,255,255,0.08);
        }
        .ann-panel-count {
          background: #ff4757;
          color: #fff;
          border-radius: 10px;
          padding: 1px 8px;
          font-size: 12px;
        }
        .ann-panel-tools {
          display: flex;
          gap: 6px;
          padding: 8px 12px;
          border-bottom: 1px solid rgba(255,255,255,0.08);
        }
        .ann-panel-tools button, .ann-panel-import-btn {
          flex: 1;
          padding: 5px 8px;
          border-radius: 6px;
          border: 1px solid rgba(255,255,255,0.15);
          background: rgba(255,255,255,0.06);
          color: #fff;
          font-size: 12px;
          cursor: pointer;
          text-align: center;
        }
        .ann-panel-tools button:hover, .ann-panel-import-btn:hover { background: rgba(255,255,255,0.15); }
        .ann-panel-tools .ann-panel-danger:hover { background: #ff4757; border-color: #ff4757; }
        .ann-panel-tools button:disabled { opacity: 0.4; cursor: not-allowed; }
        .ann-panel-list {
          flex: 1;
          overflow-y: auto;
          padding: 8px;
        }
        .ann-panel-empty { padding: 24px 12px; text-align: center; font-size: 12px; color: rgba(255,255,255,0.5); }
        .ann-panel-item {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 8px;
          border-radius: 8px;
          cursor: pointer;
          transition: background 0.2s;
        }
        .ann-panel-item:hover { background: rgba(255,255,255,0.06); }
        .ann-panel-item-active { background: rgba(102,126,234,0.18); }
        .ann-panel-item-color { width: 10px; height: 10px; border-radius: 50%; flex-shrink: 0; }
        .ann-panel-item-body { flex: 1; min-width: 0; }
        .ann-panel-item-title { font-size: 13px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ann-panel-item-num { color: rgba(255,255,255,0.5); margin-right: 4px; font-size: 12px; }
        .ann-panel-item-desc { font-size: 11px; color: rgba(255,255,255,0.55); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ann-panel-item-actions { display: flex; gap: 4px; }
        .ann-panel-item-focus, .ann-panel-item-del {
          width: 22px; height: 22px; border-radius: 6px;
          border: none; background: rgba(255,255,255,0.08); color: #fff;
          font-size: 13px; cursor: pointer; line-height: 1;
        }
        .ann-panel-item-del:hover { background: #ff4757; }
        .ann-panel-form {
          border-top: 1px solid rgba(255,255,255,0.08);
          padding: 12px 14px;
          display: flex;
          flex-direction: column;
          gap: 10px;
        }
        .ann-panel-form-title { font-size: 13px; font-weight: 700; }
        .ann-panel-form label { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: rgba(255,255,255,0.7); }
        .ann-panel-form input[type=text], .ann-panel-form textarea {
          background: rgba(255,255,255,0.07);
          border: 1px solid rgba(255,255,255,0.15);
          border-radius: 6px;
          color: #fff;
          padding: 6px 8px;
          font-size: 12px;
          font-family: inherit;
          resize: vertical;
        }
        .ann-panel-form input[type=color] { width: 100%; height: 28px; border: none; border-radius: 6px; background: transparent; cursor: pointer; }
        .ann-panel-form-row { display: flex; gap: 10px; }
        .ann-panel-form-row label { flex: 1; }
      `}</style>
    </div>
  );
};

export default AnnotationPanel;
