/**
 * 区域 B：抽帧参数设置 + 抽帧执行
 * 重做布局：逐个 Tab 对齐备份文件的清晰布局，时间范围只在"抽帧频率"Tab 内出现一次。
 */
import React from 'react';
import {
  Card, Space, Tag, Slider, InputNumber, Tabs, Button, Input,
  Modal, Progress, Typography, Switch, Row, Col, Select, Alert, Tooltip,
  Radio, Checkbox,
} from 'antd';
const { Text, Paragraph } = Typography;
import {
  PlayCircleOutlined, ReloadOutlined,
  ClockCircleOutlined,
  SyncOutlined, EditOutlined, InfoCircleOutlined,
} from '@ant-design/icons';
import type { VideoInfoType } from './VideoToImgsPage';
import type { ProgressStep } from './types';

export interface ExtractSettingsPanelProps {
  videoFile: File | null;
  videoInfo: VideoInfoType | null;
  processing: boolean;
  progressSteps: ProgressStep[];
  etaLeft: string;
  extractMode: 'time' | 'angle';
  frameRate: number;
  angleStep: number;
  rotationPeriod: number;
  autoPeriod: boolean;
  timeStart: string;
  timeEnd: string;
  timeRangeModalOpen: boolean;
  namePrefix: string;
  nameSuffixMode: string;
  outputFormat: 'jpg' | 'png' | 'webp';
  blurThreshold: number;
  ssimThreshold: number;
  minOverlap: number;
  minFrames: number;
  autoMatting: boolean;
  mattingModel: string;
  tempStart: number;
  tempEnd: number;
  videoDurationSec: number;
  startFramePreview: string | null;
  endFramePreview: string | null;
  setProcessing: (v: boolean) => void;
  setFrameRate: (v: number) => void;
  setExtractMode: (v: 'time' | 'angle') => void;
  setAngleStep: (v: number) => void;
  setRotationPeriod: (v: number) => void;
  setAutoPeriod: (v: boolean) => void;
  setTimeRangeModalOpen: (v: boolean) => void;
  setNamePrefix: (v: string) => void;
  setNameSuffixMode: (v: string) => void;
  setOutputFormat: (v: 'jpg' | 'png' | 'webp') => void;
  setBlurThreshold: (v: number) => void;
  setSsimThreshold: (v: number) => void;
  setMinOverlap: (v: number) => void;
  setMinFrames: (v: number) => void;
  setAutoMatting: (v: boolean) => void;
  setMattingModel: (v: string) => void;
  setTimeStart: (v: string) => void;
  setTimeEnd: (v: string) => void;
  setTempStart: (v: number) => void;
  setTempEnd: (v: number) => void;
  setStartFramePreview: (v: string | null) => void;
  setEndFramePreview: (v: string | null) => void;
  parseTimeToSec: (s: string) => number;
  formatDuration: (sec: number) => string;
  captureFramePreview: (timeSec: number) => Promise<string | null>;
  handleReplace: () => void;
  handleStartExtract: () => void;
}

const ExtractSettingsPanel: React.FC<ExtractSettingsPanelProps> = ({
  processing,
  progressSteps,
  etaLeft,
  extractMode,
  frameRate,
  videoInfo,
  angleStep,
  rotationPeriod,
  autoPeriod,
  timeStart,
  timeEnd,
  timeRangeModalOpen,
  namePrefix,
  nameSuffixMode,
  outputFormat,
  blurThreshold,
  ssimThreshold,
  minOverlap,
  minFrames,
  autoMatting,
  mattingModel,
  tempStart,
  tempEnd,
  videoDurationSec,
  startFramePreview,
  endFramePreview,
  setFrameRate,
  setExtractMode,
  setAngleStep,
  setRotationPeriod,
  setAutoPeriod,
  setTimeRangeModalOpen,
  setNamePrefix,
  setNameSuffixMode,
  setOutputFormat,
  setBlurThreshold,
  setSsimThreshold,
  setMinOverlap,
  setAutoMatting,
  setMattingModel,
  setTimeStart,
  setTimeEnd,
  setTempStart,
  setTempEnd,
  setStartFramePreview,
  setEndFramePreview,
  parseTimeToSec,
  formatDuration,
  captureFramePreview,
  handleReplace,
  handleStartExtract,
}) => {

  // ── 辅助：计算角度模式预估帧数 ──
  const calcEstimatedFrames = React.useCallback(() => {
    if (!videoInfo) return Math.ceil(360 / angleStep);
    const s = parseTimeToSec(timeStart);
    const e = parseTimeToSec(timeEnd || videoInfo.duration);
    const r = Math.max(0.1, e - s);
    const iv = (angleStep / 360.0) * rotationPeriod;
    return Math.floor(r / Math.max(1e-6, iv));
  }, [videoInfo, angleStep, rotationPeriod, timeStart, timeEnd, parseTimeToSec]);

  return (
    <Card
      className="vti-card"
    >
      {processing ? (
        <div className="vti-progress-panel">
          <div className="vti-progress-header">
            <Space>
              <SyncOutlined spin style={{ color: '#3b82f6' }} />
              <Text strong>正在处理视频…</Text>
            </Space>
            <Tag color="blue">{etaLeft}</Tag>
          </div>
          <div className="vti-progress-steps">
            {progressSteps.map((s, i) => (
              <div key={i} className={`vti-step ${s.status}`}>
                <div className="vti-step-left">
                  <div
                    className="vti-step-icon"
                    style={{
                      background: s.status === 'done' ? '#16a34a' : s.status === 'active' ? '#3b82f6' : '#cbd5e1',
                    }}
                  >
                    {s.status === 'done' ? '✓' : i + 1}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div className="vti-step-label" style={{ fontWeight: s.status === 'active' ? 600 : 400 }}>
                      {s.label}
                    </div>
                    {s.current != null && (
                      <div className="vti-step-sub">{s.current} / {s.total}{s.left ? ` · 剩余 ${s.left}` : ''}</div>
                    )}
                  </div>
                </div>
                <Progress
                  percent={s.percent}
                  size="small"
                  status={s.status === 'done' ? 'success' : 'active'}
                  strokeColor={s.status === 'done' ? '#16a34a' : '#3b82f6'}
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <Tabs
            defaultActiveKey="freq"
            size="small"
            items={[
              // ════════════════════════════════════════
              // Tab 1: 抽帧频率（含时间范围）
              // ════════════════════════════════════════
              {
                key: 'freq',
                label: <span>抽帧频率</span>,
                children: (
                  <div className="vti-settings-section">
                    {/* 模式切换 */}
                    <div style={{ marginBottom: 14, paddingBottom: 12, borderBottom: '1px solid #f0f0f0' }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#1e293b', marginBottom: 8 }}>抽帧模式</div>
                      <Radio.Group
                        value={extractMode}
                        onChange={e => setExtractMode(e.target.value)}
                        optionType="button"
                        buttonStyle="solid"
                        size="small"
                      >
                        <Radio.Button value="time">按时间（每秒 N 帧）</Radio.Button>
                        <Radio.Button value="angle">按视角角度（均匀环绕）</Radio.Button>
                      </Radio.Group>
                    </div>

                    {extractMode === 'time' ? (
                      <>
                        {/* 时间模式：帧率 + 时间范围 */}
                        <label className="vti-settings-label">帧率</label>
                        <Space.Compact style={{ width: '100%' }}>
                          <InputNumber
                            min={0.5} max={30} step={0.5} value={frameRate}
                            onChange={v => v && setFrameRate(v)}
                            style={{ flex: 1 }}
                            prefix="fps"
                          />
                          <Select
                            defaultValue="custom"
                            options={[
                              { label: `使用原版（${videoInfo?.fps || 25} 帧/秒）`, value: 'original' },
                              { label: '每秒 1 帧（慢速）', value: '1' },
                              { label: '每秒 5 帧（标准）', value: '5' },
                              { label: '每秒 10 帧（流畅）', value: '10' },
                              { label: '每秒 15 帧（高清）', value: '15' },
                              { label: '每秒 24 帧（电影）', value: '24' },
                              { label: '每秒 30 帧（超清）', value: '30' },
                            ]}
                            onChange={v => {
                              if (v === 'original') {
                                setFrameRate(videoInfo?.fps || 25);
                              } else {
                                setFrameRate(Number(v));
                              }
                            }}
                            style={{ width: 200 }}
                          />
                        </Space.Compact>
                        {/* 时间范围：点击按钮打开 Modal */}
                        <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
                          <ClockCircleOutlined style={{ color: '#64748b' }} />
                          <span style={{ fontSize: 13, color: '#475569', fontWeight: 500 }}>时间范围</span>
                          <Button
                            size="small"
                            onClick={() => {
                              setTempStart(parseTimeToSec(timeStart || '0'));
                              setTempEnd(parseTimeToSec(timeEnd || (videoInfo?.duration || '0')));
                              setStartFramePreview(null);
                              setEndFramePreview(null);
                              setTimeRangeModalOpen(true);
                            }}
                            style={{ flex: 1, textAlign: 'left', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                          >
                            <span>{timeStart || '0:00.00'} — {timeEnd || (videoInfo ? videoInfo.duration : '--:--')}</span>
                            <EditOutlined style={{ color: '#94a3b8' }} />
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        {/* 角度模式：角度步长 + 旋转周期 */}
                        <label className="vti-settings-label">
                          每多少度抽一帧
                          <Tag color="blue" style={{ marginLeft: 8, fontSize: 12 }}>{angleStep}°</Tag>
                          <span style={{ fontSize: 12, color: '#64748b', marginLeft: 4 }}>
                            ≈ {calcEstimatedFrames()} 张
                          </span>
                        </label>
                        <Slider
                          min={15} max={90} step={5} value={angleStep}
                          marks={{ 15: '15°', 30: '30°', 45: '45°', 60: '60°', 75: '75°', 90: '90°' }}
                          tooltip={{ formatter: (v) => `${v}°` }}
                          onChange={v => setAngleStep(v as number)}
                        />
                        <Row gutter={16} style={{ marginTop: 8 }}>
                          <Col span={14}>
                            <label className="vti-settings-label">
                              旋转一圈时长(秒)
                              <Tooltip title="物体旋转一整圈（360°）所需的时间。用于计算角度抽帧的时间间隔：间隔 = (角度步长÷360) × 旋转周期">
                                <InfoCircleOutlined style={{ color: '#1890ff', cursor: 'help', marginLeft: 4 }} />
                              </Tooltip>
                            </label>
                            <Space.Compact style={{ width: '100%' }}>
                              <InputNumber
                                min={1} max={120} step={0.5} value={rotationPeriod}
                                onChange={v => v && setRotationPeriod(v)} prefix="一圈" suffix="秒"
                                style={{ width: '100%' }}
                              />
                            </Space.Compact>
                          </Col>
                          <Col span={10}>
                            <label className="vti-settings-label">&nbsp;</label>
                            <Checkbox checked={autoPeriod} onChange={e => setAutoPeriod(e.target.checked)}>
                              自动估算周期
                            </Checkbox>
                          </Col>
                        </Row>
                        {/* 含义说明 */}
                        <div style={{
                          fontSize: 12, color: '#666', marginTop: 8, padding: '8px 10px',
                          background: '#fafafa', borderRadius: 6, border: '1px solid #e8e8e8', lineHeight: 1.6,
                        }}>
                          💡 即：物体在旋转台上转一整圈需要几秒。系统据此算出每隔多少秒抽一帧，
                          使每帧刚好相差 {angleStep}°。例如 {angleStep}° × {(360/angleStep).toFixed(0)} = 360° 覆盖完整一圈。
                          当前采样间隔 ≈ {((angleStep / 360) * rotationPeriod).toFixed(2)} 秒/帧。
                        </div>
                        <Alert type="info" showIcon style={{ marginTop: 12 }}
                          message={`匀速环绕视频建议 15°~30°，当前 ${angleStep}° 预计抽出约 ${calcEstimatedFrames()} 张（基于视频时长 ${videoInfo?.duration || '--'} 和旋转周期 ${rotationPeriod}s），满足高斯泼溅要求`}
                        />
                      </>
                    )}
                  </div>
                ),
              },

              // ════════════════════════════════════════
              // Tab 2: 图片名称
              // ════════════════════════════════════════
              {
                key: 'name',
                label: <span>图片名称</span>,
                children: (
                  <div className="vti-settings-section">
                    <Row gutter={[16, 8]} align="middle">
                      <Col>
                        <div style={{ fontSize: 13, marginBottom: 4, color: '#666' }}>前缀</div>
                        <Input
                          style={{ width: 160 }}
                          placeholder={
                            nameSuffixMode === '_00001' ? 'img'
                              : nameSuffixMode === '_00007' ? 'frame'
                              : 'VideoName'
                          }
                          value={namePrefix}
                          onChange={e => setNamePrefix(e.target.value)}
                        />
                      </Col>
                      <Col>
                        <div style={{ fontSize: 13, color: '#999', paddingTop: 18 }}>+</div>
                      </Col>
                      <Col flex={1}>
                        <div style={{ fontSize: 13, marginBottom: 4, color: '#666' }}>后缀</div>
                        <Radio.Group
                          value={nameSuffixMode}
                          onChange={e => {
                            const val = e.target.value;
                            setNameSuffixMode(val);
                            if (val === '_00001') setNamePrefix('img');
                            else if (val === '_00007') setNamePrefix('frame');
                            else if (val === '_at_1m02s') setNamePrefix('VideoName');
                          }}
                          optionType="button"
                          buttonStyle="solid"
                          size="small"
                        >
                          <Radio value="_00001">_00001</Radio>
                          <Radio value="_00007">_00007</Radio>
                          <Radio value="_at_1m02s">_at_1m02s</Radio>
                        </Radio.Group>
                      </Col>
                    </Row>
                    <Text type="secondary" style={{ fontSize: 12, marginTop: 10, display: 'block' }}>
                      → {
                        (namePrefix?.trim() || (
                          nameSuffixMode === '_00001' ? 'img'
                            : nameSuffixMode === '_00007' ? 'frame'
                            : 'VideoName'
                        )) + (
                          nameSuffixMode === '_00001' ? '_00001'
                            : nameSuffixMode === '_00007' ? '_0000001'
                            : '_at_0m00s'
                        ) + '.' + outputFormat
                      }
                    </Text>
                    <Text type="secondary" style={{ fontSize: 11 }}>
                      {nameSuffixMode === '_00001' && '按提取顺序编号（1、2、3...）'}
                      {nameSuffixMode === '_00007' && '按实际视频帧位置编号'}
                      {nameSuffixMode === '_at_1m02s' && '以视频时间戳命名（人类可读）'}
                    </Text>
                  </div>
                ),
              },

              // ════════════════════════════════════════
              // Tab 3: 图像格式
              // ════════════════════════════════════════
              {
                key: 'format',
                label: <span>图像格式</span>,
                children: (
                  <div className="vti-settings-section">
                    <label className="vti-settings-label">输出格式</label>
                    <div className="vti-format-options" style={{ display: 'flex', gap: 8 }}>
                      {((['jpg', 'png', 'webp'] as const)).map(fmt => (
                        <div
                          key={fmt}
                          onClick={() => setOutputFormat(fmt)}
                          style={{
                            padding: '10px 20px', borderRadius: 8, cursor: 'pointer',
                            border: `2px solid ${outputFormat === fmt ? '#3b82f6' : '#e2e8f0'}`,
                            background: outputFormat === fmt ? '#eff6ff' : '#fff',
                            fontWeight: outputFormat === fmt ? 600 : 400,
                            color: outputFormat === fmt ? '#3b82f6' : '#475569',
                            textAlign: 'center', transition: 'all 0.2s',
                          }}
                        >
                          {fmt.toUpperCase()}
                        </div>
                      ))}
                    </div>
                    <Text type="secondary" style={{ fontSize: 11, marginTop: 8, display: 'block' }}>
                      高斯泼溅建议用 PNG（无损），避免 JPG 压缩损伤累积
                    </Text>
                  </div>
                ),
              },

              // ════════════════════════════════════════
              // Tab 4: 质量过滤
              // ════════════════════════════════════════
              {
                key: 'quality',
                label: <span>质量过滤</span>,
                children: (
                  <div className="vti-settings-section">
                    <label className="vti-settings-label">
                      模糊阈值（低于此清晰度自动剔除）
                      <Tag color={blurThreshold >= 100 ? 'default' : 'orange'} style={{ marginLeft: 8, fontSize: 11 }}>
                        {blurThreshold >= 100 ? '未启用' : blurThreshold}
                      </Tag>
                    </label>
                    <Slider
                      min={50} max={300} step={5} value={blurThreshold}
                      marks={{ 50: '50', 100: '100(关)', 150: '150', 200: '200', 250: '250', 300: '300' }}
                      tooltip={{ formatter: (v?: number) => v != null && v >= 100 ? `不检查（保留全部，当前${v}）` : `${v ?? ''}` }}
                      onChange={v => setBlurThreshold(v as number)}
                    />

                    <label className="vti-settings-label" style={{ marginTop: 16 }}>
                      相似去重阈值（相邻帧相似度高于此值则去重）
                      <Tag color={ssimThreshold >= 0.98 ? 'default' : 'blue'} style={{ marginLeft: 8, fontSize: 11 }}>
                        {ssimThreshold >= 0.98 ? '不检查' : ssimThreshold.toFixed(2)}
                      </Tag>
                    </label>
                    <Slider
                      min={0.80} max={0.98} step={0.01} value={ssimThreshold}
                      marks={{ 0.80: '0.80', 0.88: '0.88', 0.92: '0.92', 0.95: '0.95', 0.98: '0.98(关)' }}
                      tooltip={{ formatter: (v?: number) => v != null && v >= 0.98 ? '不去重' : (v ?? 0).toFixed(2) }}
                      onChange={v => setSsimThreshold(v as number)}
                    />

                    <label className="vti-settings-label" style={{ marginTop: 16 }}>
                      最小位移（相邻帧位移小于此值视为未旋转，丢弃）
                      <Tag color={minOverlap === 0 ? 'default' : 'blue'} style={{ marginLeft: 8, fontSize: 11 }}>
                        {minOverlap === 0 ? '未启用' : `${minOverlap}`}
                      </Tag>
                    </label>
                    <Slider
                      min={0} max={0.5} step={0.05} value={minOverlap}
                      marks={{ 0: '0(关)', 0.1: '0.1', 0.2: '0.2', 0.3: '0.3', 0.4: '0.4', 0.5: '0.5' }}
                      tooltip={{ formatter: (v) => v === 0 ? '不检查（保留全部）' : `${v}` }}
                      onChange={v => setMinOverlap(v as number)}
                    />

                    <Alert type="warning" showIcon style={{ marginTop: 16 }}
                      message={`高斯生成需 ≥${minFrames} 张，过滤后不足将自动放宽阈值保底${minOverlap > 0 ? `（当前最小位移=${minOverlap}）` : ''}`}
                    />
                  </div>
                ),
              },

              // ════════════════════════════════════════
              // Tab 5: 自动抠图
              // ════════════════════════════════════════
              {
                key: 'auto',
                label: <span>自动抠图</span>,
                children: (
                  <div className="vti-settings-section">
                    <div style={{ marginBottom: 12 }}>
                      <Switch checked={autoMatting} onChange={setAutoMatting} />
                      <span style={{ marginLeft: 8 }}>抽帧后自动去背景（只保留核心物体像素）</span>
                    </div>
                    <label className="vti-settings-label">抠图引擎</label>
                    <Select
                      value={mattingModel}
                      style={{ width: 320 }}
                      onChange={setMattingModel}
                      options={[
                        { label: 'U²-Net（快速通用）', value: 'u2net' },
                        { label: 'U²-Net-P（轻量快速）', value: 'u2netp' },
                        { label: 'SAM2 高质量（精准边缘，推荐产品图）', value: 'sam2_hq' },
                      ]}
                    />
                    <Alert type="info" showIcon style={{ marginTop: 12 }}
                      message={
                        mattingModel.startsWith('sam2')
                          ? "SAM2 引擎：基于 AI 视觉大模型的精准分割，边缘细腻，适合产品/物体图（需安装 segment-anything-2）"
                          : "rembg U²-Net：快速通用去背景，适合大多数场景；抠图异常自动回退原图，不丢帧"
                      }
                    />
                    <div style={{
                      marginTop: 12, padding: '10px 12px', background: '#f0fdf4',
                      borderRadius: 8, border: '1px solid #bbf7d0',
                    }}>
                      <span style={{ fontSize: 12, color: '#166534' }}>
                        💡 抠帧结果中，点击任意图片即可对该帧执行抠图。已抠图的图片会显示绿色 ✓ 标记和边框。
                      </span>
                    </div>
                  </div>
                ),
              },
            ]}
          />

          {/* ═════════════════════════════════════════════
              时间范围选择器 Modal（全局唯一，不在 Tab 内重复）
              ═════════════════════════════════════════════ */}
          <Modal
            title={<span style={{ fontSize: 16, fontWeight: 600 }}>选择时间范围</span>}
            open={timeRangeModalOpen}
            onCancel={() => setTimeRangeModalOpen(false)}
            footer={null}
            width={560}
            destroyOnHidden
          >
            <Paragraph type="secondary" style={{ marginBottom: 20, fontSize: 13 }}>
              选择帧提取的开始时间和结束时间。
            </Paragraph>

            {/* 开始/结束时间输入 */}
            <Row gutter={16} style={{ marginBottom: 16 }}>
              <Col span={12}>
                <div style={{ fontSize: 13, marginBottom: 4, color: '#666' }}>开始时间</div>
                <Input
                  value={timeStart || (videoInfo ? '0:00.00' : '')}
                  onChange={e => {
                    const v = e.target.value;
                    setTimeStart(v);
                    const sec = parseTimeToSec(v);
                    if (sec >= 0) setTempStart(sec);
                  }}
                  placeholder="0:00.00"
                />
              </Col>
              <Col span={12}>
                <div style={{ fontSize: 13, marginBottom: 4, color: '#666' }}>结束时间</div>
                <Input
                  value={timeEnd || (videoInfo ? videoInfo.duration : '')}
                  onChange={e => {
                    const v = e.target.value;
                    setTimeEnd(v);
                    const sec = parseTimeToSec(v);
                    if (sec >= 0) setTempEnd(sec);
                  }}
                  placeholder={videoInfo ? videoInfo.duration : '结束时间'}
                />
              </Col>
            </Row>

            {/* 双滑块 Range Slider */}
            <div style={{ padding: '0 10px', marginBottom: 12 }}>
              <Slider
                range
                min={0}
                max={videoDurationSec}
                step={0.1}
                value={[tempStart, tempEnd]}
                onChange={(vals) => {
                  setTempStart(vals[0]);
                  setTempEnd(vals[1]);
                  setTimeStart(formatDuration(vals[0]));
                  setTimeEnd(formatDuration(vals[1]));
                }}
                tooltip={{ formatter: (v) => formatDuration(v || 0) }}
              />
            </div>

            {/* 时间显示 + 时长 */}
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#666', marginBottom: 20 }}>
              <span>开始时间<br/><strong style={{ color: '#333' }}>{formatDuration(tempStart)}</strong></span>
              <span>到</span>
              <span style={{ textAlign: 'right' }}>结束时间<br/><strong style={{ color: '#333' }}>{formatDuration(tempEnd)}</strong></span>
            </div>
            <div style={{ fontSize: 13, color: '#666', marginBottom: 20 }}>
              时长：<strong style={{ color: '#333' }}>{formatDuration(tempEnd - tempStart)}</strong>
            </div>

            {/* 起始/末端帧预览 */}
            <Row gutter={16}>
              <Col span={12}>
                <div style={{ fontSize: 13, marginBottom: 6, fontWeight: 500 }}>起始帧</div>
                <div
                  style={{
                    width: '100%', aspectRatio: '4/3', borderRadius: 8, overflow: 'hidden',
                    background: '#f0f0f0', position: 'relative', cursor: 'pointer',
                  }}
                  onClick={() => captureFramePreview(parseTimeToSec(formatDuration(tempStart))).then(setStartFramePreview)}
                >
                  {startFramePreview ? (
                    <img src={startFramePreview} alt="起始帧" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#999' }}>
                      <PlayCircleOutlined style={{ fontSize: 32 }} />
                    </div>
                  )}
                </div>
              </Col>
              <Col span={12}>
                <div style={{ fontSize: 13, marginBottom: 6, fontWeight: 500 }}>末端帧</div>
                <div
                  style={{
                    width: '100%', aspectRatio: '4/3', borderRadius: 8, overflow: 'hidden',
                    background: '#f0f0f0', position: 'relative', cursor: 'pointer',
                  }}
                  onClick={() => captureFramePreview(parseTimeToSec(formatDuration(tempEnd))).then(setEndFramePreview)}
                >
                  {endFramePreview ? (
                    <img src={endFramePreview} alt="末端帧" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: '#999' }}>
                      <PlayCircleOutlined style={{ fontSize: 32 }} />
                    </div>
                  )}
                </div>
              </Col>
            </Row>

            {/* 底部按钮 */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 24 }}>
              <Button onClick={() => setTimeRangeModalOpen(false)}>取消</Button>
              <Button type="primary" onClick={() => {
                setTimeStart(formatDuration(tempStart));
                setTimeEnd(formatDuration(tempEnd));
                setTimeRangeModalOpen(false);
              }}>
                确定
              </Button>
            </div>
          </Modal>

          {/* 操作按钮 */}
          <div className="vti-actions" style={{ marginTop: 20, display: 'flex', gap: 12 }}>
            <Button icon={<ReloadOutlined />} onClick={handleReplace} disabled={!videoInfo}>
              替换视频
            </Button>
            <Button
              type="primary"
              icon={<PlayCircleOutlined />}
              onClick={handleStartExtract}
              disabled={!videoInfo}
              style={{ flex: 1, height: 44, fontSize: 15 }}
            >
              开始转换 <span>→</span>
            </Button>
          </div>
        </>
      )}
    </Card>
  );
};

export default ExtractSettingsPanel;
