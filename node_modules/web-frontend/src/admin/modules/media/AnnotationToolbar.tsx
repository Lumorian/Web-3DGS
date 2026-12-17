/**
 * AnnotationToolbar — 标注工具栏（纯图标，竖向排列）
 *
 * 独立组件，挂载在 AnnotationModal 左侧。
 * 职责：提供 5 种标注工具切换，纯图标 + Tooltip，无文字标题。
 * 输出：当前 toolMode（供父组件 canvas 切换交互模式）。
 */
import React from 'react';
import { Button, Tooltip } from 'antd';
import {
  BorderOutlined,
  EditOutlined,
  PlusCircleOutlined,
  MinusCircleOutlined,
} from '@ant-design/icons';

export type ToolMode = 'box' | 'polygon' | 'lasso' | 'pos_point' | 'neg_point';

/** 套索图标（自由手绘选区，类似 PS Lasso Tool） */
const LassoIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10c1.85 0 3.58-.5 5.07-1.37" />
    <path d="M22 12c0-1.66-1.34-3-3-3s-3 1.34-3 3c0 .35.06.69.17 1" />
    <circle cx="19" cy="9" r="1" fill="currentColor" />
    <path d="M7 20.94C4.16 19.36 2 16.14 2 12" opacity="0.4" />
  </svg>
);

/** 工具定义：图标、Tooltip 名称、快捷提示 */
const TOOLS: { key: ToolMode; icon: React.ReactNode; label: string; hint: string }[] = [
  {
    key: 'box',
    icon: <BorderOutlined style={{ fontSize: 18 }} />,
    label: '框选',
    hint: '拖拽画矩形框',
  },
  {
    key: 'polygon',
    icon: <EditOutlined style={{ fontSize: 18 }} />,
    label: '多边形',
    hint: '点击添加顶点',
  },
  {
    key: 'lasso',
    icon: <LassoIcon />,
    label: '套索',
    hint: '按住拖动圈选',
  },
  {
    key: 'pos_point',
    icon: <PlusCircleOutlined style={{ fontSize: 18, color: '#16a34a' }} />,
    label: '前景点',
    hint: '标记前景(+)',
  },
  {
    key: 'neg_point',
    icon: <MinusCircleOutlined style={{ fontSize: 18, color: '#dc2626' }} />,
    label: '背景点',
    hint: '标记背景(-)',
  },
];

type Props = {
  value: ToolMode;
  onChange: (mode: ToolMode) => void;
};

const AnnotationToolbar: React.FC<Props> = ({ value, onChange }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: 4,
      padding: '8px 6px',
      background: '#1e293b',
      borderRadius: 8,
      alignItems: 'center',
    }}
  >
    {TOOLS.map((t) => (
      <Tooltip key={t.key} title={`${t.label} — ${t.hint}`} placement="right">
        <Button
          type={value === t.key ? 'primary' : 'text'}
          size="small"
          shape="circle"
          icon={t.icon}
          onClick={() => onChange(t.key)}
          style={{
            width: 36,
            height: 36,
            fontSize: 16,
            color: value === t.key ? '#fff' : '#94a3b8',
            background: value === t.key ? '#3b82f6' : 'transparent',
            borderColor: value === t.key ? '#3b82f6' : 'transparent',
          }}
        />
      </Tooltip>
    ))}
  </div>
);

export default AnnotationToolbar;
export { TOOLS };
