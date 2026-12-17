import React from 'react';
import { Segmented, Tooltip } from 'antd';
import { AimOutlined, ExpandOutlined, ShrinkOutlined } from '@ant-design/icons';

export interface CandidateSwitcherProps {
  /** 当前选中的候选：1=紧 2=中 3=松 */
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
}

const OPTIONS = [
  { value: 1, label: '紧', icon: <AimOutlined /> },
  { value: 2, label: '中', icon: <ExpandOutlined /> },
  { value: 3, label: '松', icon: <ShrinkOutlined /> },
];

/**
 * 能力 C1：紧/中/松 三候选切换。
 * 对应后端 matting/interactive 的 candidate 参数（1=紧贴 2=中等 3=宽松）。
 */
const CandidateSwitcher: React.FC<CandidateSwitcherProps> = ({ value, onChange, disabled }) => {
  return (
    <Tooltip title="SAM2 一次性返回 3 档抠图候选，紧=更贴合主体，松=多带环境">
      <Segmented
        size="small"
        disabled={disabled}
        value={value}
        onChange={(v) => onChange(Number(v))}
        options={OPTIONS.map((o) => ({ value: o.value, label: <>{o.icon} {o.label}</> }))}
      />
    </Tooltip>
  );
};

export default CandidateSwitcher;
