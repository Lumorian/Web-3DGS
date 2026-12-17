import React, { useState } from 'react';
import { Button, Progress, Alert, Typography } from 'antd';
import { PlayCircleOutlined, LoadingOutlined } from '@ant-design/icons';
import { buildApiUrl } from '../../../utils/apiConfig';

export interface PropagateFirstPrompt {
  type: 'point' | 'box';
  /** point: [x,y] 归一化；box: [x0,y0,x1,y1] 归一化 */
  coords: number[];
  /** 正/负label（point 用），box 默认正 */
  label?: number;
}

export interface MattingFrameResult {
  frame: string;
  url: string;
  alpha_url?: string;
  track_state?: string;
}

export interface PropagateRunnerProps {
  getApiBase: () => string;
  getTaskId: () => string | null;
  model: string;
  firstPrompt?: PropagateFirstPrompt | null;
  candidate?: number;
  negPoints?: { x: number; y: number }[];
  disabled?: boolean;
  onStarted?: () => void;
  onDone?: (frames: MattingFrameResult[]) => void;
  onError?: (msg: string) => void;
}

/**
 * 能力 C3：视频传播运行器。
 * 调用后端 /matting/propagate：首帧给一个正提示（点/框），SAM2 沿时间传播到全帧。
 * 失败（track_ok=false）时后端会回退逐帧单图 SAM2，这里仅透传 track_state 角标。
 */
const PropagateRunner: React.FC<PropagateRunnerProps> = ({
  getTaskId,
  model,
  firstPrompt,
  candidate = 1,
  negPoints = [],
  disabled,
  onStarted,
  onDone,
  onError,
}) => {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    const taskId = getTaskId();
    if (!taskId) {
      setError('未找到任务 ID，请先上传/抠图产生任务');
      onError?.('未找到任务 ID');
      return;
    }
    if (!firstPrompt) {
      setError('传播需要首帧提示（点选或框选主体）');
      onError?.('缺少首帧提示');
      return;
    }
    setRunning(true);
    setError(null);
    setProgress(10);
    onStarted?.();
    try {
      const fd = new FormData();
      fd.append('task_id', taskId);
      fd.append('model', model.startsWith('sam2') ? 'sam2_hq' : model);
      fd.append('prompt_type', firstPrompt.type);
      fd.append('first_prompt', JSON.stringify(firstPrompt.coords));
      if (firstPrompt.label !== undefined) fd.append('label', String(firstPrompt.label));
      fd.append('candidate', String(candidate));
      if (negPoints.length) fd.append('neg_points', JSON.stringify(negPoints));
      fd.append('return_matte', 'true');

      const resp = await fetch(buildApiUrl('/api/v1/media/matting/propagate'), {
        method: 'POST',
        body: fd,
      });
      setProgress(70);
      if (!resp.ok) {
        const txt = await resp.text();
        throw new Error(`传播失败(${resp.status}): ${txt.slice(0, 200)}`);
      }
      const data = await resp.json();
      setProgress(100);
      const frames: MattingFrameResult[] = (data.frames || []).map((f: any) => ({
        frame: f.frame,
        url: f.url,
        alpha_url: f.alpha_url,
        track_state: data.track_ok ? 'propagated' : 'fallback',
      }));
      onDone?.(frames);
    } catch (e: any) {
      setError(e.message || String(e));
      onError?.(e.message || String(e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div>
      <Button
        type="primary"
        icon={running ? <LoadingOutlined /> : <PlayCircleOutlined />}
        onClick={run}
        disabled={disabled || running}
        block
      >
        {running ? '传播中…' : '开始视频传播'}
      </Button>
      {running && <Progress percent={progress} size="small" style={{ marginTop: 8 }} />}
      {error && (
        <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} closable onClose={() => setError(null)} />
      )}
      {!firstPrompt && !error && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          提示：在首帧画布点选主体或框选，即可作为传播种子。
        </Typography.Text>
      )}
    </div>
  );
};

export default PropagateRunner;
