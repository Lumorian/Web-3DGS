/**
 * AnnotationEditorDemo - 3D模型热点标注编辑器（产品级编辑器界面）
 *
 * 核心理念：编辑器界面应该凸显标注信息和跟随效果，不堆砌测试按钮。
 *
 * 主要交互：
 * - 进入编辑模式 → 点击模型添加标注
 * - 点击 Pin 查看详情 / 编辑
 * - 模型旋转/缩放 → 标注和弹窗实时跟随（这是核心卖点）
 * - 顶部只有标题 + 模式切换；右上角只有"完成"按钮
 *
 * @version 2.0.0
 */
import { useRef, useState, useCallback, useMemo } from 'react';
import { Base3DViewer } from '../../components/3d/Base3DViewer';
import type { Base3DViewerRef } from '../../components/3d/Base3DViewer';
import { ModelAnnotationEditor } from '../../components/3d/annotations';
import type {
  ModelAnnotationEditorRef,
  ModelAnnotation,
} from '../../components/3d/annotations';
import type { ModelTransformParams } from '../../types/render-config';
import { AgentChatPanel } from '../../agent/AgentChatPanel';
import type { CommandHandler } from '../../agent/command-bus/types';

/**
 * Phase 1 底座验证用 demo 命令（Mock）。
 * Phase 2 由 annotationEditorAdapter 用真实编辑器 ref API 命令替换，
 * AgentChatPanel 本身无需改动。
 */
const DEMO_HANDLERS: CommandHandler[] = [
  {
    type: 'addAnnotation',
    risk: 'write',
    description: '向当前 3D 模型添加一个标注点（标题/描述/位置）',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '标注标题' },
        description: { type: 'string', description: '标注说明' },
        position: { type: 'array', items: { type: 'number' }, description: '[x,y,z] 三维坐标' },
      },
      required: ['title'],
    },
    execute: async (p) => ({ ok: true, data: { id: 'ai-' + Date.now(), ...p } }),
  },
  {
    type: 'clearAnnotations',
    risk: 'destructive',
    description: '清空当前模型的所有标注（危险操作，需二次确认）',
    inputSchema: { type: 'object', properties: {} },
    execute: async (_p, ctx) => {
      if (!ctx.confirmed) return { ok: false, error: '危险操作需二次确认', risk: 'destructive' };
      return { ok: true, data: { cleared: true } };
    },
  },
  {
    type: 'echo',
    risk: 'read',
    description: '回显一段文本，用于验证 NL→命令链路',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    execute: async (p) => ({ ok: true, data: { text: p.text } }),
  },
];

/** 预设标注（演示后台/数据库配置场景） */
const PRESET_ANNOTATIONS: ModelAnnotation[] = [
  {
    id: 'preset-1',
    title: '前翅鳞片',
    description: '蝴蝶前翅覆盖着细密的彩色鳞片，是蝴蝶识别物种的关键特征。这些鳞片由特殊的色素和结构色组成。',
    position: [-0.55, 0.35, 0.1],
    color: '#22c55e',
  },
  {
    id: 'preset-2',
    title: '复眼与触角',
    description: '蝴蝶头部有一对复眼和两根触角。复眼由数千个小眼组成，提供近乎360度的视野。',
    position: [0, 0.55, 0.05],
    color: '#ff4757',
  },
  {
    id: 'preset-3',
    title: '后翅纹路',
    description: '后翅边缘的波浪形花纹起到伪装作用，与环境融为一体，躲避捕食者。',
    position: [0.6, -0.05, 0.1],
    color: '#3b82f6',
  },
  {
    id: 'preset-4',
    title: '腹部',
    description: '腹部是蝴蝶的消化和呼吸中心，由多个体节组成。',
    position: [0, -0.5, 0],
    color: '#f59e0b',
  },
];

export function AnnotationEditorDemo() {
  const editorRef = useRef<ModelAnnotationEditorRef>(null);
  const viewerRef = useRef<Base3DViewerRef>(null);

  const [editable] = useState(true);  // 编辑器默认开启可编辑
  const [editMode, setEditMode] = useState(false);
  const [rotationY, setRotationY] = useState(0);    // 0~360°
  const [zoomScale, setZoomScale] = useState(1);    // 0.3~3
  const [showAgent, setShowAgent] = useState(false); // AI 智能体面板

  const handleToggleEdit = useCallback(() => {
    const next = editorRef.current?.toggleEditMode() ?? false;
    setEditMode(next);
  }, []);

  /** 模型变换：用户控制的旋转/缩放 */
  const modelTransform = useMemo<ModelTransformParams | undefined>(() => {
    if (rotationY === 0 && zoomScale === 1) return undefined;
    return {
      rotation: [0, (rotationY * Math.PI) / 180, 0],
      position: [0, 0, 0],
      scale: zoomScale,
    };
  }, [rotationY, zoomScale]);

  /** 旋转 +5° */
  const rotateLeft = useCallback(() => {
    setRotationY(prev => (prev - 15 + 360) % 360);
  }, []);

  /** 旋转 -5° */
  const rotateRight = useCallback(() => {
    setRotationY(prev => (prev + 15) % 360);
  }, []);

  /** 重置 */
  const resetView = useCallback(() => {
    setRotationY(0);
    setZoomScale(1);
  }, []);

  return (
    <div style={{
      minHeight: '100vh',
      background: 'linear-gradient(135deg, #0a0e1a, #1a1f2e)',
      color: '#fff',
      fontFamily: 'system-ui, sans-serif',
      display: 'flex',
      flexDirection: 'column',
    }}>
      {/* 顶部：极简标题栏 */}
      <header style={{
        padding: '12px 20px',
        background: 'rgba(0,0,0,0.4)',
        borderBottom: '1px solid rgba(255,255,255,0.08)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <h1 style={{ fontSize: '16px', margin: 0, fontWeight: 600 }}>
            🏷️ 模型标注编辑器
          </h1>
          <span style={{ fontSize: '12px', color: 'rgba(255,255,255,0.4)' }}>
            /models/butterfly.spz
          </span>
          <span style={{
            fontSize: '11px', padding: '2px 8px',
            background: editMode ? 'rgba(255,71,87,0.2)' : 'rgba(34,197,94,0.2)',
            color: editMode ? '#ff6b7a' : '#4ade80',
            borderRadius: '10px',
          }}>
            {editMode ? '✏️ 编辑中' : '👁 查看'}
          </span>
        </div>
        <button
          onClick={handleToggleEdit}
          style={{
            padding: '6px 16px',
            borderRadius: '16px',
            border: '1px solid ' + (editMode ? 'rgba(255,71,87,0.5)' : 'rgba(102,126,234,0.5)'),
            background: editMode ? 'rgba(255,71,87,0.15)' : 'rgba(102,126,234,0.15)',
            color: editMode ? '#ff6b7a' : '#8b9aff',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: 500,
          }}
        >
          {editMode ? '完成编辑' : '✏️ 进入编辑'}
        </button>
        <button
          onClick={() => setShowAgent(v => !v)}
          style={{
            marginLeft: '8px', padding: '6px 14px', borderRadius: '16px',
            border: '1px solid rgba(102,126,234,0.5)',
            background: showAgent ? 'rgba(102,126,234,0.3)' : 'rgba(102,126,234,0.12)',
            color: '#8b9aff', cursor: 'pointer', fontSize: '13px', fontWeight: 500,
          }}
        >
          🤖 AI
        </button>
      </header>

      {/* 视图控制条（核心交互：旋转/缩放，用于验证跟随效果） */}
      <div style={{
        padding: '8px 20px',
        background: 'rgba(255,255,255,0.03)',
        borderBottom: '1px solid rgba(255,255,255,0.06)',
        display: 'flex',
        alignItems: 'center',
        gap: '16px',
        fontSize: '12px',
        color: 'rgba(255,255,255,0.7)',
      }}>
        <span>视角控制（验证标注跟随）：</span>
        <button onClick={rotateLeft} style={ctrlBtnStyle}>↻ -15°</button>
        <span style={{ minWidth: '70px', textAlign: 'center', fontFamily: 'monospace' }}>
          {rotationY}°
        </span>
        <button onClick={rotateRight} style={ctrlBtnStyle}>↺ +15°</button>
        <span style={{ marginLeft: '16px', color: 'rgba(255,255,255,0.3)' }}>|</span>
        <button onClick={() => setZoomScale(s => Math.max(0.3, s - 0.2))} style={ctrlBtnStyle}>− 缩小</button>
        <span style={{ minWidth: '60px', textAlign: 'center', fontFamily: 'monospace' }}>
          ×{zoomScale.toFixed(1)}
        </span>
        <button onClick={() => setZoomScale(s => Math.min(3, s + 0.2))} style={ctrlBtnStyle}>+ 放大</button>
        <button onClick={resetView} style={{ ...ctrlBtnStyle, marginLeft: 'auto', color: '#94a3b8' }}>
          重置
        </button>
      </div>

      {/* 主体：3D 视图 */}
      <main style={{ flex: 1, position: 'relative' }}>
        <ModelAnnotationEditor
          ref={editorRef}
          modelUrl="/models/butterfly.spz"
          initialAnnotations={PRESET_ANNOTATIONS}
          editable={editable}
          defaultEditMode={false}
          enableOcclusion={true}
          enableBackfaceCull={true}
          maxDisplayDistance={50}
          pinSize={32}
          pinColor="#ff4757"
          showNumbers={true}
          saveMode="callback"
          language="zh-CN"
        >
          <Base3DViewer
            ref={viewerRef}
            modelUrl="/models/butterfly.spz"
            modelFormat="spz"
            autoCenter={true}
            margin={2.5}
            autoRotate={false}    // 关闭自动旋转，避免干扰跟随测试
            enableControls={!editMode}  // 编辑模式禁用相机控制，避免误触
            backgroundColor="#0a0e1a"
            modelTransform={modelTransform}
          />
        </ModelAnnotationEditor>

        {/* 右下角：标注统计 */}
        <div style={{
          position: 'absolute',
          bottom: '16px',
          right: '16px',
          padding: '6px 12px',
          background: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(8px)',
          borderRadius: '14px',
          fontSize: '11px',
          color: 'rgba(255,255,255,0.6)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          zIndex: 30,
        }}>
          <span style={{
            width: '8px', height: '8px', borderRadius: '50%',
            background: '#22c55e',
            animation: 'pulse 2s ease-in-out infinite',
          }} />
          <span>{PRESET_ANNOTATIONS.length} 个标注</span>
        </div>
      </main>

      {/* AI 智能体交互框（L4 入口）：自然语言 → DeepSeek → 命令总线 → 编辑器 */}
      {showAgent && (
        <div style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, width: 380, zIndex: 60,
          boxShadow: '-8px 0 24px rgba(0,0,0,0.45)',
        }}>
          <AgentChatPanel
            handlers={DEMO_HANDLERS}
            title="🤖 AI 智能体（底座验证）"
            placeholder="例如：给模型加一个标注，标题为「左翼斑纹」"
          />
        </div>
      )}
    </div>
  );
}

const ctrlBtnStyle: React.CSSProperties = {
  padding: '4px 10px',
  borderRadius: '6px',
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.05)',
  color: '#e2e8f0',
  cursor: 'pointer',
  fontSize: '11px',
  fontFamily: 'system-ui',
};

export default AnnotationEditorDemo;