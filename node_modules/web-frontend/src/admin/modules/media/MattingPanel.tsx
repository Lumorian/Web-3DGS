import React, { useMemo, useState } from 'react';
import { Card, Tabs, Segmented, Alert, Typography, Tag, Space, Divider } from 'antd';
import { RocketOutlined, PictureOutlined } from '@ant-design/icons';
import CandidateSwitcher from './CandidateSwitcher';
import NegPointsEditor from './NegPointsEditor';
import type { NegPoint } from './NegPointsEditor';
import PropagateRunner from './PropagateRunner';
import type { PropagateFirstPrompt, MattingFrameResult } from './PropagateRunner';
import MaskRefinePanel from './MaskRefinePanel';

export interface MattingPanelProps {
  visible: boolean;
  getApiBase: () => string;
  getTaskId: () => string | null;
  model: string;
  setModel?: (v: string) => void;
  activeVideoId: string | null;
  videoSessions: any[];
  setVideoSessions: (updater: (prev: any[]) => any[]) => void;
  setResultTab: (v: 'raw' | 'matted') => void;
  /** 单图模式默认作用的帧（首帧），可选 */
  selectedFrameName?: string | null;
}

/**
 * C 阶段编排面板：聚合 4 个能力子组件。
 * - 单图模式：interactive 三候选 + 负点（落到某一帧）
 * - 传播模式：PropagateRunner（首帧提示沿时间传播）+ MaskRefinePanel（迭代精修）
 * AMG 兜底：当后端 track_ok=false 时，MattingPanel 透传"已回退逐帧"提示，不阻断流程。
 */
const MattingPanel: React.FC<MattingPanelProps> = ({
  visible,
  getApiBase,
  getTaskId,
  model,
  activeVideoId,
  videoSessions,
  setVideoSessions,
  setResultTab,
  selectedFrameName,
}) => {
  const [subMode, setSubMode] = useState<'single' | 'propagate'>('single');
  const [candidate, setCandidate] = useState<number>(1);
  const [negPoints, setNegPoints] = useState<NegPoint[]>([]);
  const [firstPrompt, setFirstPrompt] = useState<PropagateFirstPrompt | null>(null);
  const [trackNotice, setTrackNotice] = useState<string | null>(null);

  const activeSession = useMemo(
    () => videoSessions.find((s) => s.id === activeVideoId) || null,
    [videoSessions, activeVideoId],
  );
  const frames: any[] = activeSession?.frames || [];
  const targetFrame = selectedFrameName || frames[0]?.name || null;

  if (!visible) return null;

  const writeMatted = (map: Record<string, string>, stateMap?: Record<string, string>) => {
    setVideoSessions((prev) =>
      prev.map((s) =>
        s.id === activeVideoId
          ? {
              ...s,
              frames: s.frames.map((f: any) =>
                map[f.name]
                  ? { ...f, matted_url: map[f.name], track_state: stateMap?.[f.name] || f.track_state }
                  : f,
              ),
            }
          : s,
      ),
    );
    setResultTab('matted');
  };

  const onPropagateDone = (res: MattingFrameResult[]) => {
    const map: Record<string, string> = {};
    const stateMap: Record<string, string> = {};
    res.forEach((r) => {
      map[r.frame] = r.url;
      if (r.track_state) stateMap[r.frame] = r.track_state;
    });
    writeMatted(map, stateMap);
    const fallback = res.some((r) => r.track_state === 'fallback');
    setTrackNotice(
      fallback
        ? '传播失败（track_ok=false），已自动回退「逐帧单图 SAM2」兜底，结果可用。'
        : '视频传播完成，全帧已生成 matte。',
    );
  };

  const items = [
    {
      key: 'single',
      label: (
        <span>
          <PictureOutlined /> 单图精修
        </span>
      ),
      children: (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <div>
            <Typography.Text strong>候选紧密度</Typography.Text>
            <div style={{ marginTop: 6 }}>
              <CandidateSwitcher value={candidate} onChange={setCandidate} />
            </div>
          </div>
          <Divider style={{ margin: 0 }} />
          <NegPointsEditor points={negPoints} onChange={setNegPoints} />
          <Alert
            type="info"
            showIcon
            message="单图模式将候选 + 负点回传 matting/interactive（当前帧）"
            description={`目标帧：${targetFrame || '（无）'} · 模型：${model}`}
          />
        </Space>
      ),
    },
    {
      key: 'propagate',
      label: (
        <span>
          <RocketOutlined /> 视频传播
        </span>
      ),
      children: (
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <div>
            <Typography.Text strong>首帧种子提示</Typography.Text>
            <div style={{ marginTop: 6 }}>
              <Segmented
                size="small"
                value={firstPrompt?.type || 'none'}
                onChange={(v) =>
                  setFirstPrompt(
                    v === 'none'
                      ? null
                      : { type: v as 'point' | 'box', coords: v === 'box' ? [0.3, 0.3, 0.7, 0.7] : [0.5, 0.5], label: 1 },
                  )
                }
                options={[
                  { value: 'point', label: '点选主体' },
                  { value: 'box', label: '框选主体' },
                  { value: 'none', label: '不指定' },
                ]}
              />
            </div>
          </div>
          <Divider style={{ margin: 0 }} />
          <div>
            <Typography.Text strong>候选紧密度</Typography.Text>
            <div style={{ marginTop: 6 }}>
              <CandidateSwitcher value={candidate} onChange={setCandidate} />
            </div>
          </div>
          <Divider style={{ margin: 0 }} />
          <PropagateRunner
            getApiBase={getApiBase}
            getTaskId={getTaskId}
            model={model}
            firstPrompt={firstPrompt}
            candidate={candidate}
            negPoints={negPoints}
            disabled={!activeVideoId}
            onDone={onPropagateDone}
            onError={(m) => setTrackNotice(m)}
          />
          <Divider style={{ margin: 0 }} />
          <div>
            <Typography.Text strong>迭代精修（可选）</Typography.Text>
            <div style={{ marginTop: 6 }}>
              <MaskRefinePanel
                getApiBase={getApiBase}
                getTaskId={getTaskId}
                model={model}
                frame={targetFrame || ''}
                candidate={candidate}
                disabled={!targetFrame}
                onDone={(url) => {
                  if (targetFrame) writeMatted({ [targetFrame]: url });
                }}
              />
            </div>
          </div>
        </Space>
      ),
    },
  ];

  return (
    <Card
      size="small"
      title={
        <Space>
          <Tag color="blue">SAM2 增强</Tag>
          <span>抠图能力面板</span>
        </Space>
      }
      style={{ marginBottom: 16 }}
    >
      <Tabs
        activeKey={subMode}
        onChange={(k) => setSubMode(k as 'single' | 'propagate')}
        items={items}
      />
      {trackNotice && (
        <Alert
          type={trackNotice.includes('回退') ? 'warning' : 'success'}
          showIcon
          message={trackNotice}
          style={{ marginTop: 12 }}
          closable
          onClose={() => setTrackNotice(null)}
        />
      )}
    </Card>
  );
};

export default MattingPanel;
