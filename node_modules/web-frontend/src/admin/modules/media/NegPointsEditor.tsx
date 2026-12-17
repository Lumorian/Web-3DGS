import React, { useState } from 'react';
import { Button, Tag, Popconfirm, Empty, Typography } from 'antd';
import { DeleteOutlined, ClearOutlined } from '@ant-design/icons';

export interface NegPoint {
  x: number;
  y: number;
}

export interface NegPointsEditorProps {
  /** 负点（相对 0-1 归一化坐标） */
  points: NegPoint[];
  onChange: (pts: NegPoint[]) => void;
  /** 在某个坐标添加负点的回调（由父级在画布点击时调用） */
  onAddPoint?: (x: number, y: number) => void;
  disabled?: boolean;
}

/**
 * 能力 C2：负点编辑。
 * 对应后端 matting/interactive 的 neg_points 参数，用于把"误扣进来的区域"排掉。
 * 坐标为相对图像的归一化值（0-1），与后端保持一致。
 */
const NegPointsEditor: React.FC<NegPointsEditorProps> = ({
  points,
  onChange,
  onAddPoint,
  disabled,
}) => {
  const [lastPos, setLastPos] = useState<NegPoint | null>(null);

  const handleAdd = (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    const p = { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
    setLastPos(p);
    onChange([...points, p]);
    onAddPoint?.(p.x, p.y);
  };

  const removeAt = (idx: number) => {
    onChange(points.filter((_, i) => i !== idx));
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Typography.Text type="secondary">负点（点选误扣区域，{points.length} 个）</Typography.Text>
        <Popconfirm title="清空所有负点？" onConfirm={() => onChange([])} disabled={disabled || !points.length}>
          <Button size="small" icon={<ClearOutlined />} disabled={disabled || !points.length}>清空</Button>
        </Popconfirm>
      </div>
      <div
        onClick={handleAdd}
        style={{
          position: 'relative',
          height: 120,
          border: '1px dashed #d9d9d9',
          borderRadius: 6,
          cursor: disabled ? 'not-allowed' : 'crosshair',
          background:
            'repeating-linear-gradient(45deg,#fafafa,#fafafa 10px,#f0f0f0 10px,#f0f0f0 20px)',
          overflow: 'hidden',
          pointerEvents: disabled ? 'none' : 'auto',
        }}
      >
        {points.length === 0 && (
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="点击添加负点" />
          </div>
        )}
        {points.map((p, idx) => (
          <Tag
            key={idx}
            color="red"
            closable
            onClose={(e) => {
              e.stopPropagation();
              removeAt(idx);
            }}
            style={{ position: 'absolute', left: `${p.x * 100}%`, top: `${p.y * 100}%`, transform: 'translate(-50%,-50%)' }}
          >
            ✕{idx + 1}
          </Tag>
        ))}
      </div>
      {lastPos && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          最近：({lastPos.x.toFixed(3)}, {lastPos.y.toFixed(3)})
        </Typography.Text>
      )}
      <div style={{ marginTop: 6 }}>
        <Button
          size="small"
          icon={<DeleteOutlined />}
          disabled={disabled || !points.length}
          onClick={() => onChange(points.slice(0, -1))}
        >
          撤销上一点
        </Button>
      </div>
    </div>
  );
};

export default NegPointsEditor;
