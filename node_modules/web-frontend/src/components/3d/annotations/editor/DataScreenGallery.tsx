/**
 * DataScreenGallery - 数据屏工具提示（精简）
 *
 * ★ 数据屏激活时左上小提示：引导从右侧「数据看板」拖拽单个面板/总库到画布，或点场景放置。
 *   模板/面板均由右侧「数据看板」提供（避免两处重复铺列表造成混乱）。
 */
import React from 'react';
import { useEditorStore } from './editorStore';
import { useShallow } from 'zustand/react/shallow';

export const DataScreenGallery: React.FC = () => {
  const { activeTool, isZh, screenLayoutId, screenTemplateId } = useEditorStore(useShallow((s) => ({
    activeTool: s.activeTool, isZh: s.isZh, screenLayoutId: s.screenLayoutId, screenTemplateId: s.screenTemplateId,
  })));
  if (activeTool !== 'screen') return null;
  const mode = screenTemplateId ? isZh ? '总库大屏' : 'Template' : screenLayoutId ? isZh ? '组合大屏' : 'Layout' : isZh ? '单面板' : 'Single';
  return (
    <div style={{ position: 'absolute', top: 12, left: 12, width: 210, background: 'rgba(8,28,56,0.94)', border: '1px solid rgba(64,158,255,0.5)', borderRadius: 8, padding: 10, color: '#d6ecff', zIndex: 30, boxShadow: '0 8px 30px rgba(0,0,0,0.5)' }}>
      <div style={{ fontWeight: 700, fontSize: 13, color: '#8fd3ff', marginBottom: 6 }}>🖥️ {isZh ? '数据屏放置' : 'Place screen'}</div>
      <div style={{ fontSize: 12, color: '#36cfc9', fontWeight: 600, marginBottom: 6 }}>{isZh ? `当前：${mode}` : `Now: ${mode}`}</div>
      <div style={{ fontSize: 11, color: '#8fa3cc', lineHeight: 1.6 }}>
        {isZh ? '① 从右侧「数据看板」拖拽或点选一个面板/模板；② 在 3D 模型上点一下 → 放置（锚定世界坐标）。' : 'Drag/pick a panel from the right, then click the model to place (world-anchored).'}
      </div>
    </div>
  );
};

export default DataScreenGallery;
