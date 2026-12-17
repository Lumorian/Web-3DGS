/**
 * 抠图高级设置抽屉（MattingAdvancedDrawer）
 *
 * 独立组件，挂载在 FrameResultGrid 的「⚙ 抠图高级设置」按钮旁。
 * 职责：集中配置预处理提质参数（内容感知裁剪 / 输出尺寸 / 边缘外扩 / 批量策略），
 * 不与主文件或其它 tsx 内联，避免逻辑堆砌。确定才回写，取消不生效。
 *
 * 依赖学习库：vendors/segment-anything-2（SAM2 传播）、vendors/rembg（U²-Net）
 */
import React, { useState, useEffect } from 'react';
import { Drawer, Radio, Slider, Button, Space, Divider, Tooltip } from 'antd';
import {
  EyeOutlined, ReloadOutlined,
  AimOutlined, ExpandOutlined, VideoCameraOutlined, PictureOutlined,
} from '@ant-design/icons';
import CropPreview from './CropPreview';

/** 预处理提质参数（与后端 /matting/batch 表单字段一一对应） */
export type MattingCropParams = {
  crop_mode: 'none' | 'mask_bbox';
  output_size: number | null;
  padding_ratio: number;
  use_propagate: boolean;
  // ── 羽化/边缘参数（动态控制，实时预览效果）──
  erosion_iters: number;      // 边缘收缩迭代次数（0~5），越大 mask 越小
  dilation_iters: number;     // 边缘扩张迭代次数（0~6），越大过渡带越宽
  gaussian_sigma: number;     // 高斯模糊强度（0~3），越大边缘越柔和
};

export const DEFAULT_MATTING_CROP: MattingCropParams = {
  crop_mode: 'mask_bbox',
  output_size: null,
  padding_ratio: 0.08,
  use_propagate: true,
  erosion_iters: 2,
  dilation_iters: 3,
  gaussian_sigma: 0.8,
};

type Props = {
  open: boolean;
  onClose: () => void;
  value: MattingCropParams;
  onChange: (v: MattingCropParams) => void;
  previewImage?: string | null;
  previewPolygon?: { x: number; y: number }[];
  /** 预览所需的运行时上下文（由 FrameResultGrid 透传） */
  taskId: string;
  frameName: string;
  apiBase: string;
  model: string;
};

const MattingAdvancedDrawer: React.FC<Props> = ({
  open, onClose, value, onChange, previewImage, previewPolygon,
  taskId, frameName, apiBase, model,
}) => {
  const [local, setLocal] = useState<MattingCropParams>(value);
  // 真实预览结果：后端对单帧跑 SAM2 后返回的真实 mask bbox 与裁剪图
  const [previewing, setPreviewing] = useState(false);
  const [realBbox, setRealBbox] = useState<[number, number, number, number] | null>(null);
  const [previewCropped, setPreviewCropped] = useState<string | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);

  // 每次打开抽屉时，用外部最新值重置内部草稿
  useEffect(() => { setLocal(value); }, [value, open]);
  // 切换帧/关闭时清空上一次预览结果
  useEffect(() => {
    setRealBbox(null); setPreviewCropped(null); setPreviewErr(null);
  }, [frameName, open]);

  const update = (patch: Partial<MattingCropParams>) =>
    setLocal((prev) => ({ ...prev, ...patch }));

  const handleOk = () => { onChange(local); onClose(); };
  const handleReset = () => setLocal(DEFAULT_MATTING_CROP);

  /** 预览首帧真实裁剪：调后端 /matting/preview-crop，拿真实 mask bbox 与裁剪图 */
  const handlePreview = async () => {
    if (!frameName || !taskId) {
      setPreviewErr('请先完成抽帧并选择预览帧');
      return;
    }
    setPreviewing(true);
    setPreviewErr(null);
    try {
      const fd = new FormData();
      fd.append('task_id', taskId);
      fd.append('frame_name', frameName);
      fd.append('model', model.startsWith('sam2') ? 'sam2_hq' : 'u2net');
      fd.append('polygon_points', JSON.stringify(previewPolygon || []));
      fd.append('crop_mode', local.crop_mode);
      fd.append('padding_ratio', String(local.padding_ratio));
      fd.append('erosion_iters', String(local.erosion_iters));
      fd.append('dilation_iters', String(local.dilation_iters));
      fd.append('gaussian_sigma', String(local.gaussian_sigma));
      if (local.output_size) fd.append('output_size', String(local.output_size));
      const resp = await fetch(`${apiBase}/api/v1/media/matting/preview-crop`, { method: 'POST', body: fd });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data?.detail || '预览失败');
      setRealBbox(data.bbox as [number, number, number, number]);
      setPreviewCropped(data.cropped_b64 as string);
    } catch (e: any) {
      setPreviewErr(e?.message || '预览失败');
      setRealBbox(null);
      setPreviewCropped(null);
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <Drawer
      title="抠图高级设置"
      placement="right"
      width={380}
      open={open}
      onClose={onClose}
      footer={
        <Space style={{ float: 'right' }}>
          <Button icon={<ReloadOutlined />} onClick={handleReset}>重置</Button>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" onClick={handleOk}>确定</Button>
        </Space>
      }
    >
      {/* 裁剪模式 — 单行 */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: '#888', marginRight: 8 }}>裁剪</span>
        <Radio.Group
          size="small"
          value={local.crop_mode}
          onChange={(e) => update({ crop_mode: e.target.value })}
        >
          <Radio.Button value="mask_bbox">
            <Tooltip title="按 SAM2 mask bbox 精确裁剪，去除透明边距"><AimOutlined /> 感知</Tooltip>
          </Radio.Button>
          <Radio.Button value="none">
            <Tooltip title="保持原图尺寸，不裁剪"><PictureOutlined /> 原图</Tooltip>
          </Radio.Button>
        </Radio.Group>
      </div>

      {/* 输出尺寸 — 单行 */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: '#888', marginRight: 8 }}>尺寸</span>
        <Radio.Group
          size="small"
          value={local.output_size ?? 'origin'}
          onChange={(e) => update({ output_size: e.target.value === 'origin' ? null : Number(e.target.value) })}
        >
          <Radio.Button value="origin">原始</Radio.Button>
          <Radio.Button value={512}>512</Radio.Button>
          <Radio.Button value={768}>768</Radio.Button>
          <Radio.Button value={1024}>1024</Radio.Button>
        </Radio.Group>
      </div>

      {/* 边缘外扩 — 单行：标签 + 滑块 */}
      <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center' }}>
        <span style={{ fontSize: 12, color: '#888', marginRight: 8, whiteSpace: 'nowrap' }}>
          <ExpandOutlined /> 外扩
        </span>
        <Slider
          style={{ flex: 1 }}
          min={0} max={20}
          value={Math.round(local.padding_ratio * 100)}
          onChange={(v) => update({ padding_ratio: v / 100 })}
          disabled={local.crop_mode !== 'mask_bbox'}
          tipFormatter={(v?: number) => `${v ?? 0}%`}
        />
      </div>

      {/* 批量策略 — 单行 */}
      <div style={{ marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: '#888', marginRight: 8 }}>批量</span>
        <Radio.Group
          size="small"
          value={local.use_propagate ? 'propagate' : 'single'}
          onChange={(e) => update({ use_propagate: e.target.value === 'propagate' })}
        >
          <Radio.Button value="propagate">
            <Tooltip title="SAM2 时序传播，每帧独立对齐（推荐）"><VideoCameraOutlined /> 传播</Tooltip>
          </Radio.Button>
          <Radio.Button value="single">
            <Tooltip title="逐帧单独处理"><PictureOutlined /> 单帧</Tooltip>
          </Radio.Button>
        </Radio.Group>
      </div>

      {/* ── 边缘羽化参数（动态控制，避免误操作）── */}
      <Divider orientation="left" plain>边缘羽化</Divider>

      {/* 边缘收缩 */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 12, color:'#666' }}>
            <Tooltip title="收缩前景 mask 边缘，值越大抠图区域越小，可去除边缘杂色">
              收缩强度
            </Tooltip>
          </span>
          <span style={{ fontSize: 11, color:'#999' }}>{local.erosion_iters} 次</span>
        </div>
        <Slider
          min={0} max={5} step={1}
          value={local.erosion_iters}
          onChange={(v) => update({ erosion_iters: v })}
          marks={{ 0: '0', 2: '2(默认)', 5: '5' }}
        />
        <div style={{ fontSize: 10, color:'#bbb', marginTop: -4 }}>
          {local.erosion_iters === 0 ? '→ 不收缩，保留最大区域'
            : local.erosion_iters <= 2 ? '→ 轻微收缩，去边缘噪点'
            : local.erosion_iters >= 4 ? '→ 强收缩，可能切掉细边'
            : '→ 中等收缩，平衡干净度与完整性'}
        </div>
      </div>

      {/* 边缘扩张（过渡带宽度） */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 12, color:'#666' }}>
            <Tooltip title="扩张 mask 生成渐变过渡带，值越大羽化范围越宽">
              羽化宽度
            </Tooltip>
          </span>
          <span style={{ fontSize: 11, color:'#999' }}>{local.dilation_iters} 次</span>
        </div>
        <Slider
          min={0} max={6} step={1}
          value={local.dilation_iters}
          onChange={(v) => update({ dilation_iters: v })}
          marks={{ 0: '0', 3: '3(默认)', 6: '6' }}
        />
        <div style={{ fontSize: 10, color:'#bbb', marginTop: -4 }}>
          {local.dilation_iters === 0 ? '→ 无过渡，硬边缘（锯齿感）'
            : local.dilation_iters <= 2 ? '→ 窄过渡，轻微柔化'
            : local.dilation_iters >= 5 ? '→ 宽过渡，非常柔和但可能透背景'
            : '→ 标准过渡，自然融合'}
        </div>
      </div>

      {/* 高斯模糊强度 */}
      <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 12, color:'#666' }}>
            <Tooltip title="高斯模糊 sigma 值，控制边缘渐变的平滑程度">
              模糊强度
            </Tooltip>
          </span>
          <span style={{ fontSize: 11, color:'#999' }}>{local.gaussian_sigma.toFixed(1)}</span>
        </div>
        <Slider
          min={0} max={3} step={0.1}
          value={local.gaussian_sigma}
          onChange={(v) => update({ gaussian_sigma: v })}
          marks={{ 0: '0', 0.8: '0.8(默认)', 2: '2.0', 3: '3.0' }}
        />
        <div style={{ fontSize: 10, color:'#bbb', marginTop: -4 }}>
          {local.gaussian_sigma === 0 ? '→ 不模糊，锐利边缘'
            : local.gaussian_sigma <= 0.6 ? '→ 轻微模糊，保持清晰'
            : local.gaussian_sigma >= 2 ? '→ 强模糊，很柔和但细节损失'
            : '→ 标准模糊，自然过渡'}
        </div>
      </div>

      <Divider orientation="left" plain>预览</Divider>

      {/* 预览按钮 + 缩略图紧凑排列 */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 8 }}>
        <Tooltip title="对当前帧跑 SAM2，显示真实裁剪框与效果">
          <Button
            size="small"
            icon={<EyeOutlined />}
            loading={previewing}
            disabled={!frameName || !taskId}
            onClick={handlePreview}
          >
            预览裁剪
          </Button>
        </Tooltip>
        {previewCropped && (
          <img
            src={previewCropped}
            alt="裁剪效果"
            style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 4, border: '1px solid #d9d9d9' }}
          />
        )}
      </div>

      {previewErr && (
        <div style={{ color: '#cf1322', fontSize: 12, marginBottom: 8 }}>{previewErr}</div>
      )}

      <CropPreview
        imageUrl={previewImage}
        cropMode={local.crop_mode}
        outputSize={local.output_size}
        paddingRatio={local.padding_ratio}
        polygon={previewPolygon}
        realBbox={realBbox}
      />
    </Drawer>
  );
};

export default MattingAdvancedDrawer;
