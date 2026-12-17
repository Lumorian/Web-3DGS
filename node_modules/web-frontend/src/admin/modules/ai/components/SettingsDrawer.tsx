/**
 * SettingsDrawer —— 设置 →「配置中心」抽屉（对齐设计图）
 * ------------------------------------------------------------------
 * 设计图（docs/mage-UI/deepseek_html_20260819_ec82d8.html）：
 *   「当前使用」切换指示 + 「已配置的模型」列表 + 空状态引导（添加你的第一个 AI 模型）
 *   不跳转页面 —— 抽屉内直接新增/编辑/删除/切换模型，保存即用
 * 数据：/api/v1/llm/models（父级注入 models 列表 + selectedModelId，天然联动 useAgent）
 *
 * ★ v0.2.15：支持抽屉左侧拖拽改变宽度（320–720，可记忆）
 *   - 左侧 6px 把手，鼠标悬停高亮，按下拖动实时改宽度
 *   - 双击把手还原默认 400
 *   - 宽度持久化到 localStorage（key: ai.settings.drawer.width）
 */
import React, { useEffect, useRef, useState } from 'react';
import { Button, Drawer, Empty, Popconfirm, Tag, Tooltip } from 'antd';
import { DeleteOutlined, EditOutlined, PlusOutlined, RobotOutlined, ThunderboltFilled } from '@ant-design/icons';
import type { ModelConfig } from '../types';

const P = '#4F46E5';
const BORDER = '1px solid #e2e8f0';

/** 抽屉宽度边界 —— UX 兜底，过窄文字挤压、过宽失去"抽屉"语义 */
const W_MIN = 320;
const W_MAX = 720;
const W_DEFAULT = 400;
/** 持久化键 —— 仅 AI 设置抽屉 */
const WIDTH_STORAGE_KEY = 'ai.settings.drawer.width';

function readStoredWidth(): number {
  if (typeof window === 'undefined') return W_DEFAULT;
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_KEY);
    if (!raw) return W_DEFAULT;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < W_MIN || n > W_MAX) return W_DEFAULT;
    return n;
  } catch {
    return W_DEFAULT;
  }
}

export interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  models: ModelConfig[];
  selectedModelId: string;
  onSelectModel: (id: string) => void;
  /** 打开新增弹窗 */
  onAddModel: () => void;
  /** 打开编辑弹窗 */
  onEditModel: (m: ModelConfig) => void;
  /** 删除（父级调 API + 刷新） */
  onDeleteModel: (m: ModelConfig) => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open, onClose, models, selectedModelId, onSelectModel, onAddModel, onEditModel, onDeleteModel,
}) => {
  const currentName = selectedModelId
    ? models.find((m) => m.id === selectedModelId)?.name ?? '自定义模型'
    : '系统默认';

  // ★ v0.2.15: 抽屉宽度（可拖拽）
  const [width, setWidth] = useState<number>(() => readStoredWidth());
  const dragStateRef = useRef<{ startX: number; startW: number } | null>(null);
  /** 是否处于拖拽中 —— 用于禁用 Drawer 自身的选中过渡，提升流畅感 */
  const [dragging, setDragging] = useState(false);

  // ★ 持久化宽度（拖完松手后再写，避免拖一次写 60 次）
  useEffect(() => {
    if (dragging) return;
    try {
      window.localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
    } catch {
      // 隐私模式/无 storage —— 不阻断 UI
    }
  }, [width, dragging]);

  // ★ 拖拽：mousedown → mousemove(window) → mouseup(window)
  const onHandleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragStateRef.current = { startX: e.clientX, startW: width };
    setDragging(true);
  };

  const onHandleDoubleClick = () => {
    setWidth(W_DEFAULT);
    dragStateRef.current = null;
  };

  useEffect(() => {
    if (!dragging) return undefined;

    const onMove = (e: MouseEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      // 抽屉在右侧，向左拖 = 增加宽度
      const dx = st.startX - e.clientX;
      const next = Math.max(W_MIN, Math.min(W_MAX, st.startW + dx));
      setWidth(next);
    };
    const onUp = () => {
      setDragging(false);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  return (
    <Drawer
      title={
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ color: P }}>⚙</span> 配置中心
        </span>
      }
      width={width}
      open={open}
      onClose={onClose}
      // ★ 拖拽中禁用 Drawer 的 transitions，避免动画跟手造成视觉抖动
      styles={{
        wrapper: { transition: dragging ? 'none' : undefined },
        body: { paddingBottom: 64 },
      }}
      footer={
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ color: '#64748b', fontSize: 12 }}>API Key 后端加密存储</span>
          <Button type="primary" icon={<PlusOutlined />} style={{ background: P, borderColor: P }} onClick={onAddModel}>
            添加模型
          </Button>
        </div>
      }
    >
      {/* ★ v0.2.15: 左侧拖拽把手 —— 覆盖在 Drawer 内容之上，不抢点击 */}
      <div
        onMouseDown={onHandleMouseDown}
        onDoubleClick={onHandleDoubleClick}
        title="拖动改变宽度，双击还原默认"
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: 6,
          cursor: 'ew-resize',
          zIndex: 10,
          background: dragging ? P : 'transparent',
          transition: 'background .15s',
        }}
        onMouseEnter={(e) => { if (!dragging) (e.currentTarget as HTMLDivElement).style.background = 'rgba(79,70,229,0.25)'; }}
        onMouseLeave={(e) => { if (!dragging) (e.currentTarget as HTMLDivElement).style.background = 'transparent'; }}
      />

      {/* 当前使用 */}
      <div style={{ background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: 10, padding: '12px 16px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 10 }}>
        <ThunderboltFilled style={{ color: P, fontSize: 18 }} />
        <div>
          <div style={{ fontSize: 12, color: '#64748b' }}>当前使用</div>
          <div style={{ fontWeight: 600, color: '#0f172a', display: 'flex', alignItems: 'center', gap: 6 }}>
            {currentName}
            {selectedModelId === '' && <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>系统默认</Tag>}
          </div>
        </div>
      </div>

      {/* 已配置的模型 */}
      <div style={{ fontSize: 14, fontWeight: 600, color: '#0f172a', marginBottom: 12 }}>已配置的模型</div>

      {models.length === 0 ? (
        /* 空状态引导（设计图原文） */
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          style={{ background: '#f8fafc', border: `1px dashed ${BORDER}`, borderRadius: 10, padding: '28px 16px' }}
          description={null}
        >
          <div style={{ fontSize: 15, fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>添加你的第一个 AI 模型</div>
          <div style={{ fontSize: 12, color: '#64748b', lineHeight: 1.8, marginBottom: 14 }}>
            支持 OpenAI、DeepSeek、Ollama 等<br />任何 OpenAI 兼容服务<br />
            配置后即可在 AI 助手页一键切换
          </div>
          <Button type="primary" icon={<PlusOutlined />} style={{ background: P, borderColor: P }} onClick={onAddModel}>
            立即添加
          </Button>
        </Empty>
      ) : (
        <div>
          {models.map((m) => {
            const active = m.id === selectedModelId;
            return (
              <div
                key={m.id}
                onClick={() => onSelectModel(m.id)}
                style={{
                  border: active ? `1px solid ${P}` : BORDER,
                  background: active ? '#eef2ff' : '#fff',
                  borderRadius: 10, padding: '12px 14px', marginBottom: 10, cursor: 'pointer',
                  transition: 'all .2s', position: 'relative',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <RobotOutlined style={{ color: active ? P : '#94a3b8' }} />
                  <span style={{ fontWeight: 600, color: '#0f172a', fontSize: 14 }}>{m.name}</span>
                  {active && <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>使用中</Tag>}
                  {m.has_key && <Tag color="green" style={{ margin: 0, fontSize: 11 }}>已配 Key</Tag>}
                </div>
                <div style={{ fontSize: 12, color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 2 }}>
                  {m.model_id} · {m.base_url}
                </div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>Temperature {m.temperature}</div>

                {/* 编辑/删除（阻止冒泡，避免触发切换） */}
                <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', gap: 2 }}>
                  <Tooltip title="编辑">
                    <Button type="text" size="small" icon={<EditOutlined />} onClick={(e) => { e.stopPropagation(); onEditModel(m); }} />
                  </Tooltip>
                  <Popconfirm
                    title="删除该模型配置？"
                    okText="删除" okButtonProps={{ danger: true }}
                    onConfirm={(e) => { e?.stopPropagation?.(); onDeleteModel(m); }}
                  >
                    <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={(e) => e.stopPropagation()} />
                  </Popconfirm>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Drawer>
  );
};

export default SettingsDrawer;
