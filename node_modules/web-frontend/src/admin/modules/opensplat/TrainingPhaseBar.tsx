import React, { useMemo } from 'react';
import { Tooltip } from 'antd';

// ─── 类型 ─────────────────────────────────────────────
interface TrainingPhaseBarProps {
  phase?: string;
  status?: string;
  stepInfo?: string; // "3915/7000"
  totalIters?: number;
  /**
   * 当前阶段训练段百分比（floor(step/total*100)），由父级 OpenSplatPage 计算
   * 作为单一真源传入；面板不再独立合成 "全局 60+40 复合百分比"，
   * 避免与列表/日志抽屉的 "step/total 直算百分比" 出现 1% 量级漂移。
   */
  progress?: number;
  /** 训练总步数 */
  trainIters?: number;
}

type PhaseKey = 'colmap_feature' | 'colmap_matcher' | 'colmap_mapper' | 'training' | 'done' | 'failed';

// ─── 阶段定义 ─────────────────────────────────────────
const PHASES = [
  { key: 'colmap_feature' as PhaseKey, label: '特征', full: 'COLMAP 特征点提取', desc: '对输入图像提取 SIFT 特征点并生成描述子。' },
  { key: 'colmap_matcher' as PhaseKey, label: '匹配', full: 'COLMAP 特征匹配', desc: '基于特征描述子，对多帧图像进行全局匹配。' },
  { key: 'colmap_mapper' as PhaseKey, label: '稀疏', full: 'COLMAP 稀疏重建', desc: '计算相机位姿，生成初步的三维稀疏点云。' },
  { key: 'training' as PhaseKey, label: '训练', full: 'OpenSplat 模型训练', desc: '基于 3D Gaussian Splatting 算法进行神经网络训练。' },
  { key: 'done' as PhaseKey, label: '完成', full: '训练已完成', desc: '所有阶段执行完毕，模型成果已就绪。' },
] as const;

// ─── 阶段解析 ─────────────────────────────────────────
function resolveCurrentPhase(phase?: string, status?: string, stepInfo?: string): PhaseKey {
  if (status === 'completed') return 'done';
  if (status === 'failed' || status === 'error' || status === 'cancelled') return 'failed' as PhaseKey;
  if (phase && phase.startsWith('opensplat')) return 'training';
  if (stepInfo) {
    const trimmed = stepInfo.trim();
    if (/^\d+\/\d+$/.test(trimmed)) return 'training';
    if (/\b(\d+)\/(\d+)\b/.test(stepInfo)) return 'training';
  }
  if (!phase) return 'colmap_feature';
  if (phase.startsWith('colmap:feature')) return 'colmap_feature';
  if (phase.startsWith('colmap:exhaustive') || phase.startsWith('colmap:match')) return 'colmap_matcher';
  if (phase.startsWith('colmap:mapper') || phase.startsWith('colmap:sparse')) return 'colmap_mapper';
  if (phase.startsWith('opensplat')) return 'training';
  return 'colmap_feature';
}

// ─── 解析步数 ─────────────────────────────────────────
function parseStepInfo(stepInfo?: string): { current: number; total: number } {
  if (!stepInfo) return { current: 0, total: 0 };
  const m = stepInfo.match(/^(\d+)\/(\d+)$/);
  if (!m) return { current: 0, total: 0 };
  return { current: parseInt(m[1], 10), total: parseInt(m[2], 10) };
}

// ─── 组件 ─────────────────────────────────────────────
const TrainingPhaseBar: React.FC<TrainingPhaseBarProps> = ({ phase, status, stepInfo, totalIters, progress }) => {
  const currentKey = resolveCurrentPhase(phase, status, stepInfo);
  const isFailed = currentKey === 'failed';
  const isDone = status === 'completed' || currentKey === 'done';
  const isFinished = isDone || isFailed;
  const activeIdx = isFinished ? -1 : PHASES.findIndex(p => p.key === currentKey);

  const { current: stepCount, total: stepTotal } = parseStepInfo(stepInfo);
  const effectiveTotal = stepTotal > 0 ? stepTotal : (totalIters || 0);
  // ★ 训练段 step/total 内部填充比例（连线宽度 0-100%）
  const trainingFillPct = effectiveTotal > 0 ? Math.min(100, (stepCount / effectiveTotal) * 100) : 0;
  // ★ COLMAP 阶段标签：明确显示「第 N/3 阶段」，避免与训练段 0% 混淆
  const colmapStageLabel = useMemo(() => {
    if (currentKey === 'colmap_feature') return '1/3 特征';
    if (currentKey === 'colmap_matcher') return '2/3 匹配';
    if (currentKey === 'colmap_mapper') return '3/3 稀疏';
    return '';
  }, [currentKey]);
  // ★ 全局百分比：直接采用父级传入的「训练段口径」百分比，
  //   不再做 COLMAP 60% + 训练 40% 的复合加权。
  //   训练阶段显示训练段百分比；COLMAP 阶段显示阶段序号信息（无数字，避免误导）。
  const displayPct = useMemo(() => {
    if (isDone) return 100;
    if (isFailed) return 0;
    if (currentKey === 'training' && typeof progress === 'number') {
      return Math.max(0, Math.min(100, progress));
    }
    return 0;
  }, [isDone, isFailed, currentKey, progress]);

  return (
    <div className="os-phase-bar">
      <div className="os-dots-row">
        {PHASES.map((step, i) => {
          const isCompleted = isFinished || i < activeIdx;
          const isActive = !isFinished && i === activeIdx;
          const isLast = i === PHASES.length - 1;
          const isTrainingNode = step.key === 'training';

          return (
            <React.Fragment key={step.key}>
              {/* 阶段节点 */}
              <Tooltip
                title={
                  <div style={{ textAlign: 'center' }}>
                    <b>{step.full}</b><br />
                    {step.desc}
                  </div>
                }
                placement="bottom"
              >
                <div
                  className={[
                    'os-dot-item',
                    isCompleted ? 'os-completed' : '',
                    isActive ? 'os-active' : '',
                    isFailed ? 'os-failed' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <div className="os-dot-icon">
                    <span className="os-step-text">{step.label}</span>
                    {isCompleted && !isFailed && <span className="os-step-check">✓</span>}
                    {isFailed && step.key === 'done' && <span className="os-step-check">!</span>}
                  </div>
                </div>
              </Tooltip>

              {/* 连线 */}
              {!isLast && (
                <div
                  className={[
                    'os-dot-line',
                    isCompleted ? 'os-active' : '',
                    isTrainingNode ? 'os-training-gap' : '',
                  ].filter(Boolean).join(' ')}
                >
                  {isTrainingNode && currentKey === 'training' && (
                    <>
                      <div className="os-line-fill" style={{ width: `${trainingFillPct}%` }} />
                      {effectiveTotal > 0 && (
                        <span
                          className="os-line-step-count"
                          style={{ color: trainingFillPct >= 100 ? '#22c55e' : '#f59e0b' }}
                        >
                          {stepCount.toLocaleString()} / {effectiveTotal.toLocaleString()}
                        </span>
                      )}
                    </>
                  )}
                </div>
              )}
            </React.Fragment>
          );
        })}

        {/* 完成节点后：百分比紧随其后（训练阶段 = 训练段 floor 百分比；COLMAP 阶段 = 阶段序号；完成 = 100%） */}
        <div className="os-overall-percent">
          {currentKey === 'training' ? (
            <>
              <span className="os-percent-label">训练进度</span>
              <span className="os-percent-value">{Math.round(displayPct)}%</span>
            </>
          ) : colmapStageLabel ? (
            <>
              <span className="os-percent-label">COLMAP</span>
              <span className="os-percent-value" style={{ fontSize: 13 }}>{colmapStageLabel}</span>
            </>
          ) : isDone ? (
            <>
              <span className="os-percent-label">已完成</span>
              <span className="os-percent-value">100%</span>
            </>
          ) : (
            <span className="os-percent-value">0%</span>
          )}
        </div>
      </div>

      <style>{`
        .os-phase-bar { padding: 8px 0 4px; }

        .os-dots-row {
          display: flex;
          width: 100%;
          align-items: flex-start;
          justify-content: center;
          gap: 0;
        }

        /* 节点固定大小，不被拉伸；与连线等宽以消除间隙 */
        .os-dot-item {
          display: flex;
          flex-direction: column;
          align-items: center;
          flex: 0 0 auto;
          cursor: default;
          width: 40px;
          position: relative;
          z-index: 2;
        }

        .os-dot-icon {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background: #f1f5f9;
          border: 2px solid #e2e8f0;
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          transition: all 0.3s ease;
        }

        .os-step-text { font-size: 14px; font-weight: 600; color: #94a3b8; line-height: 1.2; }
        .os-step-check { font-size: 11px; font-weight: 700; display: none; line-height: 1; margin-top: 1px; }

        .os-dot-item.os-completed .os-dot-icon { background: #22c55e; border-color: #22c55e; }
        .os-dot-item.os-completed .os-step-text,
        .os-dot-item.os-completed .os-step-check { color: #ffffff; }
        .os-dot-item.os-completed .os-step-check { display: block; }

        .os-dot-item.os-active .os-dot-icon { background: #f59e0b; border-color: #f59e0b; animation: os-pulse 1.5s infinite; }
        .os-dot-item.os-active .os-step-text { color: #ffffff; }

        .os-dot-item.os-failed .os-dot-icon { background: #ef4444; border-color: #ef4444; }
        .os-dot-item.os-failed .os-step-text,
        .os-dot-item.os-failed .os-step-check { color: #ffffff; }
        .os-dot-item.os-failed .os-step-check { display: block; }

        /* 连接线：穿过圆心(40px/2-2px/2=19px) */
        .os-dot-line {
          flex: 1 1 auto;
          height: 2px;
          background: #e2e8f0;
          min-width: 24px;
          margin-top: 19px;
          position: relative;
          transition: background 0.5s;
        }
        .os-dot-line.os-active { background: #22c55e; }

        /* 训练-完成之间加宽 */
        .os-dot-line.os-training-gap {
          min-width: 140px;
          flex-grow: 3;
        }
        .os-line-fill {
          position: absolute;
          left: 0;
          top: 0;
          bottom: 0;
          background: #f59e0b;
          transition: width 0.3s ease;
        }
        /* 训练步数显示在连线上方，居中偏右 */
        .os-line-step-count {
          position: absolute;
          top: -22px;
          left: 60%;
          transform: translateX(-50%);
          font-size: 13px;
          font-weight: 700;
          font-family: monospace;
          white-space: nowrap;
          line-height: 1;
        }

        /* 完成后的整体百分比 */
        .os-overall-percent {
          flex: 0 0 auto;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          margin-top: 0;
          margin-left: 10px;
          min-width: 64px;
        }
        .os-percent-label {
          font-size: 13px;
          color: #64748b;
          font-weight: 500;
          line-height: 1.2;
        }
        .os-percent-value {
          font-size: 18px;
          font-weight: 700;
          color: #22c55e;
          line-height: 1.2;
          margin-top: 2px;
        }

        @keyframes os-pulse {
          0%, 100% { opacity: 1; box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.3); }
          50% { opacity: 0.75; box-shadow: 0 0 0 6px rgba(245, 158, 11, 0); }
        }
      `}</style>
    </div>
  );
};

export default React.memo(TrainingPhaseBar);
