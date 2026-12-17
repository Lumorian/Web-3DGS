/**
 * ★ 2026-08-12：全局渲染默认配置面板
 *   - 后台动态调整 viewer26 引擎渲染参数（tonemapping / bloom / grading / vignette / background 等）
 *   - 后端唯一数据源：/api/v1/settings/render-defaults（GET 读 / PUT 写）
 *   - 保存后前端 viewer 预览通过 /api/v1/models/{id}/viewer-settings 动态生效，无需改静态文件/重启
 *   - 遵循 P1 铁律：只调整「后台配置值」，绝不修改 viewer26/index.js 引擎代码
 */
import React, { useEffect, useState } from 'react';
import {
  Alert, App, Button, Card, Col, /* Collapse, */ Divider, /* Input, */ InputNumber, Row, Select, Slider, Space, Spin, Switch, Tag, Typography,
} from 'antd';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import { settingsApi } from './api';
import { DEFAULT_RENDER_CONFIG } from '@/types/render-config';

const { Text } = Typography;

/** viewer26 支持的全部 tonemapping 枚举（对应 viewer26/index.js settings schema） */
const TONEMAP_OPTIONS = [
  { label: 'none（直出 / 最接近上传亮度）', value: 'none' },
  { label: 'linear（线性）', value: 'linear' },
  { label: 'filmic（胶片感）', value: 'filmic' },
  { label: 'hejl（提亮暗部）', value: 'hejl' },
  { label: 'aces（电影压高光）', value: 'aces' },
  { label: 'aces2（ACES 变体）', value: 'aces2' },
  { label: 'neutral（中性）', value: 'neutral' },
];

/** postEffectSettings 各效果的开关 + 参数说明 */
const POST_EFFECTS_DESC: Record<string, string> = {
  sharpness: '锐化强度（0~1，越大边缘越清晰）',
  bloom: '泛光发光强度（0~2）',
  grading: '色彩分级：亮度/对比度/饱和度/色调',
  vignette: '晕影（画面边缘变暗）',
  fringing: '色差（边缘紫边）',
};

// =============== 可复用的小控件 ===============

/** 「启用」开关 */
const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string }> = ({
  checked, onChange, label,
}) => (
  <Space>
    <Text type="secondary" style={{ fontSize: 12 }}>{label}</Text>
    <Switch size="small" checked={checked} onChange={onChange} />
  </Space>
);

// =============== 主组件 ===============

const RenderDefaultsPanel: React.FC = () => {
  const { message } = App.useApp();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [value, setValue] = useState<any>(null);

  /** 从后端读取全局配置 */
  const load = async () => {
    setLoading(true);
    try {
      const res = await settingsApi.getRenderDefaults();
      const v = res.data?.value || {};
      // 确保 viewer26 段存在（后端 _ensure_viewer26_field 会补全，这里再兜底）
      setValue({
        ...v,
        // ★ 统一 viewer 引擎参数（清晰度/性能）全局默认：与后端 BUILTIN_RENDER_DEFAULTS.viewerParams 对齐
        viewerParams: {
          ...DEFAULT_RENDER_CONFIG.viewerParams,
          ...(v.viewerParams || {}),
        },
        viewer26: {
          tonemapping: 'none',
          highPrecisionRendering: true,
          background: { color: [0.05, 0.05, 0.06] },
          postEffectSettings: {
            sharpness: { enabled: false, amount: 0 },
            bloom: { enabled: false, intensity: 0, blurLevel: 0 },
            grading: { enabled: false, brightness: 0, contrast: 1, saturation: 1, tint: [1, 1, 1] },
            vignette: { enabled: false, intensity: 0, inner: 0.3, outer: 0.75, curvature: 1 },
            fringing: { enabled: false, intensity: 0 },
          },
          startMode: 'default',
          ...(v.viewer26 || {}),
        },
      });
    } catch (e: any) {
      console.error('[RenderDefaultsPanel] 读取渲染配置失败', e);
      message.error('读取渲染配置失败：' + (e?.response?.data?.detail || e?.message || '未知'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  /** 保存全局配置（仅保存整个 value，后端会补全缺失字段） */
  const save = async () => {
    if (!value) return;
    setSaving(true);
    try {
      await settingsApi.saveRenderDefaults(value);
      message.success('渲染配置已保存，viewer 预览刷新后生效');
    } catch (e: any) {
      console.error('[RenderDefaultsPanel] 保存渲染配置失败', e);
      message.error('保存渲染配置失败：' + (e?.response?.data?.detail || e?.message || '未知'));
    } finally {
      setSaving(false);
    }
  };

  /** 更新 viewer26 段某个路径的值 */
  const setV26 = (path: string, val: any) => {
    setValue((prev: any) => {
      const next = structuredClone(prev || {});
      const parts = path.split('.');
      let obj = next.viewer26;
      for (let i = 0; i < parts.length - 1; i++) {
        if (!obj[parts[i]]) obj[parts[i]] = {};
        obj = obj[parts[i]];
      }
      obj[parts[parts.length - 1]] = val;
      return next;
    });
  };

  /** 更新 viewerParams 段某个字段（统一清晰度/性能管控） */
  const setVp = (key: keyof typeof DEFAULT_RENDER_CONFIG.viewerParams, val: any) => {
    setValue((prev: any) => {
      const next = structuredClone(prev || {});
      next.viewerParams = { ...(next.viewerParams || {}), [key]: val };
      return next;
    });
  };

  if (loading) {
    return <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>;
  }

  if (!value) return null;

  const v26 = value.viewer26 || {};
  const pe = v26.postEffectSettings || {};

  // ========== UI 结构 ==========
  return (
    <div>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="全局 viewer26 渲染参数（后台唯一数据源）"
        description="在此调整 tonemapping / bloom / 色彩分级等，保存后所有走 viewer26 流式渲染的模型预览自动生效。模型级可再通过 metadata_json.renderConfig.viewer26 覆盖全局。"
      />

      <Card
        size="small"
        style={{ marginBottom: 12 }}
        title="基础渲染"
        extra={
          <Space>
            <Button size="small" icon={<ReloadOutlined />} onClick={load}>重置读取</Button>
            <Button size="small" type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>保存</Button>
          </Space>
        }
      >
        <Row gutter={[16, 16]}>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>Tone Mapping（色调映射）</Text></div>
            <Select
              style={{ width: '100%' }}
              value={v26.tonemapping}
              onChange={(v) => setV26('tonemapping', v)}
              options={TONEMAP_OPTIONS}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>决定画面明暗风格：none=保持上传原始亮度；aces=电影压高光；hejl=提亮暗部</Text>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>High Precision（高精度渲染）</Text></div>
            <Switch
              checked={!!v26.highPrecisionRendering}
              onChange={(v) => setV26('highPrecisionRendering', v)}
            />
            <div style={{ marginTop: 4 }}>
              <Text type="secondary" style={{ fontSize: 11 }}>开启 = 高精度抗锯齿，画质更细腻（不影响性能模式 resolution 参数）</Text>
            </div>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>背景色（RGB 0~1）</Text></div>
            <Row gutter={8}>
              {(v26.background?.color || [0.05, 0.05, 0.06]).slice(0, 3).map((c: number, i: number) => (
                <Col span={8} key={i}>
                  <InputNumber
                    style={{ width: '100%' }}
                    min={0} max={1} step={0.01}
                    value={c}
                    onChange={(v) => {
                      const arr = [...(v26.background?.color || [0.05, 0.05, 0.06])];
                      arr[i] = v ?? 0;
                      setV26('background.color', arr);
                    }}
                  />
                </Col>
              ))}
            </Row>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>背景色预览</Text></div>
            <div
              style={{
                height: 32, borderRadius: 4,
                background: `rgb(${Math.round((v26.background?.color?.[0] ?? 0.05) * 255)}, ${Math.round((v26.background?.color?.[1] ?? 0.05) * 255)}, ${Math.round((v26.background?.color?.[2] ?? 0.06) * 255)})`,
                border: '1px solid #ccc',
              }}
            />
          </Col>
        </Row>
      </Card>

      <Card size="small" title="后处理效果（Post Effects）">
        <Row gutter={[16, 8]}>
          <Col span={24}>
            <Space size={16} wrap>
              {Object.keys(POST_EFFECTS_DESC).map((k) => (
                <Toggle key={k} label={k} checked={!!pe[k]?.enabled} onChange={(v) => setV26(`postEffectSettings.${k}.enabled`, v)} />
              ))}
            </Space>
          </Col>

          {/* sharpness */}
          {pe.sharpness?.enabled && (
            <Col span={12}>
              <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>锐化 Sharpness: {pe.sharpness?.amount}</Text></div>
              <Slider
                min={0} max={1} step={0.05}
                value={pe.sharpness?.amount}
                onChange={(v) => setV26('postEffectSettings.sharpness.amount', v)}
              />
            </Col>
          )}

          {/* bloom */}
          {pe.bloom?.enabled && (
            <Col span={12}>
              <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>泛光 Bloom: {pe.bloom?.intensity}</Text></div>
              <Slider
                min={0} max={2} step={0.05}
                value={pe.bloom?.intensity}
                onChange={(v) => setV26('postEffectSettings.bloom.intensity', v)}
              />
            </Col>
          )}

          {/* grading */}
          {pe.grading?.enabled && (
            <Col span={24}>
              <Divider style={{ margin: '8px 0' }} orientation="left" plain>色彩分级 Grading</Divider>
              <Row gutter={16}>
                <Col span={6}>
                  <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>亮度: {pe.grading?.brightness}</Text></div>
                  <Slider min={-1} max={1} step={0.01} value={pe.grading?.brightness} onChange={(v) => setV26('postEffectSettings.grading.brightness', v)} />
                </Col>
                <Col span={6}>
                  <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>对比度: {pe.grading?.contrast}</Text></div>
                  <Slider min={0} max={2} step={0.01} value={pe.grading?.contrast} onChange={(v) => setV26('postEffectSettings.grading.contrast', v)} />
                </Col>
                <Col span={6}>
                  <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>饱和度: {pe.grading?.saturation}</Text></div>
                  <Slider min={0} max={2} step={0.01} value={pe.grading?.saturation} onChange={(v) => setV26('postEffectSettings.grading.saturation', v)} />
                </Col>
                <Col span={6}>
                  <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>色调 Tint (R/G/B)</Text></div>
                  <Space size={4}>
                    {(pe.grading?.tint || [1, 1, 1]).map((t: number, i: number) => (
                      <InputNumber key={i} size="small" style={{ width: 60 }} min={0} max={2} step={0.01} value={t}
                        onChange={(v) => {
                          const arr = [...(pe.grading?.tint || [1, 1, 1])];
                          arr[i] = v ?? 1;
                          setV26('postEffectSettings.grading.tint', arr);
                        }} />
                    ))}
                  </Space>
                </Col>
              </Row>
            </Col>
          )}
        </Row>

        <Divider style={{ margin: '12px 0' }} />
        <Space size={16} wrap>
          <Tag>Tonemap: {v26.tonemapping}</Tag>
          <Tag color="processing">HPR: {v26.highPrecisionRendering ? 'on' : 'off'}</Tag>
          <Tag color="green">清晰度: 由 performanceMode 决定（非此面板，前端自动清理 localStorage）</Tag>
        </Space>
      </Card>

      {/* ★ 第 6 页签对应：全局 Viewer 引擎参数（清晰度/性能）统一管控 */}
      <Card size="small" title="Viewer 引擎参数（清晰度/性能 URL）" style={{ marginBottom: 12 }}>
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 10 }}
          message="统一清晰度/性能管控（第 6 页签）"
          description="Budget 决定 splat 预算上限（百万）= 渲染清晰度；单模型可在「模型渲染配置」抽屉里覆盖。菜单/界面层覆盖后续接入。"
        />
        <Row gutter={[16, 16]}>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>Splat 预算 Budget（百万）</Text></div>
            <InputNumber
              style={{ width: '100%' }}
              min={1} max={50} step={1}
              value={value.viewerParams?.budget}
              onChange={(v) => setVp('budget', v ?? 8)}
            />
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
              splatBudget = budget × 100万；8≈800万足够看清形状；大模型可上调到 12~20
            </Text>
          </Col>
          <Col span={12}>
            <div style={{ marginBottom: 6 }}><Text strong>性能模式 PerformanceMode（降分辨率→模糊）</Text></div>
            <Switch checked={!!value.viewerParams?.performanceMode} onChange={(v) => setVp('performanceMode', v)} />
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
              仅移动端/弱机才建议开；开启后会变模糊
            </Text>
          </Col>
        </Row>
        <Divider style={{ margin: '12px 0' }} />
        <Row gutter={[16, 16]}>
          <Col span={8}><Toggle label="强制 WebGL（避免倒立）" checked={!!value.viewerParams?.forceWebgl} onChange={(v) => setVp('forceWebgl', v)} /></Col>
          <Col span={8}><Toggle label="抗锯齿 AA" checked={!!value.viewerParams?.antialias} onChange={(v) => setVp('antialias', v)} /></Col>
          <Col span={8}><Toggle label="锁定最高 LOD（静态更清晰）" checked={!!value.viewerParams?.locklod} onChange={(v) => setVp('locklod', v)} /></Col>
          <Col span={8}><Toggle label="隐藏 UI（noui）" checked={!!value.viewerParams?.hideUi} onChange={(v) => setVp('hideUi', v)} /></Col>
          <Col span={8}><Toggle label="关闭相机动画（noanim）" checked={!!value.viewerParams?.disableAnimation} onChange={(v) => setVp('disableAnimation', v)} /></Col>
          <Col span={8}><Toggle label="首帧全加载（fullload）" checked={!!value.viewerParams?.fullLoad} onChange={(v) => setVp('fullLoad', v)} /></Col>
        </Row>
        <Divider style={{ margin: '12px 0' }} />
        <Space size={8} wrap>
          <Tag>Budget: {value.viewerParams?.budget ?? 8}M</Tag>
          <Tag color="processing">WebGL: {value.viewerParams?.forceWebgl ? 'on' : 'off'}</Tag>
          <Tag color="green">UI: {value.viewerParams?.hideUi ? 'hidden' : 'shown'}</Tag>
        </Space>
      </Card>
    </div>
  );
};

export default RenderDefaultsPanel;
