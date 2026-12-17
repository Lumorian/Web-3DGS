import React, { useState } from 'react';
import { Button, Tag, Typography, Alert, Space } from 'antd';
import { PlusOutlined, MinusOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { buildApiUrl } from '../../../utils/apiConfig';

export interface RefinePoint {
  x: number;
  y: number;
  label: 1 | 0; // 1=正(保留) 0=负(去除)
}

export interface MaskRefinePanelProps {
  getApiBase: () => string;
  getTaskId: () => string | null;
  model: string;
  frame: string; // 待精修帧文件名
  initialMaskInputB64?: string | null; // 来自 interactive 的 mask_input_b64
  candidate?: number;
  disabled?: boolean;
  onDone?: (url: string, maskInputB64?: string) => void;
  onError?: (msg: string) => void;
}

/**
 * 能力 C4：掩码精修。
 * 调用后端 /matting/refine：在前一帧 matte 基础上，按用户新增的正/负点迭代收敛（1~3 轮），
 * 解决"贴太紧/带太多背景"的问题。返回的 mask_input_b64 可回灌 PropagateRunner 做下一轮。
 */
const MaskRefinePanel: React.FC<MaskRefinePanelProps> = ({
  getTaskId,
  model,
  frame,
  initialMaskInputB64,
  candidate = 1,
  disabled,
  onDone,
  onError,
}) => {
  const [points, setPoints] = useState<RefinePoint[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const addPoint = (label: 1 | 0) => (e: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || running) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    setPoints((prev) => [
      ...prev,
      { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), label },
    ]);
  };

  const run = async () => {
    const taskId = getTaskId();
    if (!taskId) {
      setError('未找到任务 ID');
      onError?.('未找到任务 ID');
      return;
    }
    if (!points.length) {
      setError('请至少添加一个正/负点再精修');
      onError?.('缺少精修点');
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('task_id', taskId);
      fd.append('frame', frame);
      fd.append('model', model.startsWith('sam2') ? 'sam2_hq' : model);
      fd.append('candidate', String(candidate));
      fd.append('points', JSON.stringify(points));
      if (initialMaskInputB64) fd.append('mask_input', initialMaskInputB64);
      fd.append('return_mask_input', 'true');

      const resp = await fetch(buildApiUrl('/api/v1/media/matting/refine'), { method: 'POST', body: fd });
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(`精修失败(${resp.status}): ${txt.slice(0, 200)}`);
      }
      const data = await resp.json();
      onDone?.(data.url, data.mask_input_b64);
      setPoints([]);
    } catch (e: any) {
      setError(e.message || String(e));
      onError?.(e.message || String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        在掩码上点选：绿色=应保留，红色=应去除，迭代收敛更贴合边缘。
      </Typography.Text>
      <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
        <Button size="small" icon={<PlusOutlined />} onClick={addPoint(1)} disabled={disabled || running}>加正点</Button>
        <Button size="small" danger icon={<MinusOutlined />} onClick={addPoint(0)} disabled={disabled || running}>加负点</Button>
        <Button size="small" onClick={() => setPoints([])} disabled={disabled || running}>清空</Button>
      </div>
      <div style={{ minHeight: 24 }}>
        {points.map((p, i) => (
          <Tag key={i} color={p.label === 1 ? 'green' : 'red'}>
            {p.label === 1 ? '+' : '-'}({p.x.toFixed(2)},{p.y.toFixed(2)})
          </Tag>
        ))}
      </div>
      <Space style={{ marginTop: 8 }}>
        <Button
          type="primary"
          icon={<ThunderboltOutlined />}
          onClick={run}
          disabled={disabled || running}
          loading={running}
        >
          迭代精修
        </Button>
      </Space>
      {error && <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} closable onClose={() => setError(null)} />}
    </div>
  );
};

export default MaskRefinePanel;
