import React, { useMemo } from 'react';
import { InputNumber, Switch, Tooltip } from 'antd';
import { InfoCircleOutlined } from '@ant-design/icons';
import type { ViewerParams } from '@/types/render-config';
import { DEFAULT_RENDER_CONFIG } from '@/types/render-config';

interface ViewerParamsFormProps {
  value?: ViewerParams;
  onChange?: (value: ViewerParams) => void;
  /** 是否允许编辑；true 时只读 */
  disabled?: boolean;
  /** 是否显示顶部说明 */
  showHeader?: boolean;
}

const defaults = DEFAULT_RENDER_CONFIG.viewerParams;

const ParamRow: React.FC<{
  label: React.ReactNode;
  hint: string;
  children: React.ReactNode;
}> = ({ label, hint, children }) => (
  <div className="vparam-row">
    <div className="vparam-label">
      <span>{label}</span>
      <Tooltip title={hint}>
        <InfoCircleOutlined className="vparam-info" />
      </Tooltip>
    </div>
    <div className="vparam-control">{children}</div>
  </div>
);

/**
 * 第 6 页签「Viewer 引擎参数」的可复用表单。
 * 与 RenderConfigEditor 的 viewer 面板保持 100% 字段一致，
 * 抽取后可同时用于：① 单模型渲染配置 ② 菜单级全局渲染参数。
 */
export const ViewerParamsForm: React.FC<ViewerParamsFormProps> = ({
  value = {},
  onChange,
  disabled = false,
  showHeader = true,
}) => {
  const merged = useMemo<ViewerParams>(
    () => ({ ...defaults, ...value }),
    [value]
  );

  const patch = (next: Partial<ViewerParams>) => {
    onChange?.({ ...merged, ...next });
  };

  return (
    <div className="viewer-params-form">
      {showHeader && (
        <Tooltip
          title={
            <div style={{ fontSize: 12, lineHeight: 1.6 }}>
              此表单参数只控制 iframe 类引擎的渲染质量 / 性能。Budget 决定 splat 预算上限（百万）= 清晰度；
              性能模式会降分辨率变模糊。这些参数已统一收口于此，不得散落到其它页签。
            </div>
          }
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontWeight: 600,
              color: '#1d293b',
              fontSize: 13,
              cursor: 'help',
              marginBottom: 4,
            }}
          >
            <InfoCircleOutlined style={{ color: '#1677ff', fontSize: 14 }} />
            <span>Viewer 引擎参数（清晰度 / 性能）</span>
          </div>
        </Tooltip>
      )}

      <ParamRow label="Splat 预算 Budget（百万）" hint="splatBudget = budget × 100万。数值越大，可渲染的高斯点越多，画面越清晰，但对 GPU 压力越大。">
        <InputNumber
          min={1}
          max={64}
          value={merged.budget}
          disabled={disabled}
          onChange={(v) => patch({ budget: v ?? defaults.budget })}
          size="small"
          className="vparam-input"
        />
      </ParamRow>

      <ParamRow label="性能模式（降分辨率 → 模糊）" hint="开启后 viewer 会主动降低渲染分辨率，适合移动端或弱网 / 低端 GPU 场景。默认关闭以优先清晰度。">
        <Switch
          size="small"
          checked={merged.performanceMode}
          disabled={disabled}
          onChange={(v) => patch({ performanceMode: v })}
        />
      </ParamRow>

      <ParamRow label="强制 WebGL（避免倒立）" hint="部分设备默认使用 WebGPU 时会出现画面倒立，开启此项强制使用 WebGL 渲染。默认开启。">
        <Switch
          size="small"
          checked={merged.forceWebgl}
          disabled={disabled}
          onChange={(v) => patch({ forceWebgl: v })}
        />
      </ParamRow>

      <ParamRow label="抗锯齿 AA" hint="开启后会对画面进行抗锯齿处理，文字 / 边缘更平滑，但会略微增加 GPU 开销。">
        <Switch
          size="small"
          checked={merged.antialias}
          disabled={disabled}
          onChange={(v) => patch({ antialias: v })}
        />
      </ParamRow>

      <ParamRow label="锁定最高 LOD（静态更清晰）" hint="静态模型锁定最高 LOD 可获得更清晰细节；流式模型由前端自动禁用此项，避免加载阻塞。">
        <Switch
          size="small"
          checked={merged.locklod}
          disabled={disabled}
          onChange={(v) => patch({ locklod: v })}
        />
      </ParamRow>

      <ParamRow label="隐藏 UI（noui）" hint="官网 / 内嵌展示场景默认隐藏 viewer 自带按钮栏，保持页面简洁。">
        <Switch
          size="small"
          checked={merged.hideUi}
          disabled={disabled}
          onChange={(v) => patch({ hideUi: v })}
        />
      </ParamRow>

      <ParamRow label="关闭相机动画（noanim）" hint="开启后禁用 viewer 自动旋转 / 环绕动画，页面加载后保持静止。">
        <Switch
          size="small"
          checked={merged.disableAnimation}
          disabled={disabled}
          onChange={(v) => patch({ disableAnimation: v })}
        />
      </ParamRow>

      <ParamRow label="首帧全加载（fullload）" hint="开启后首帧强制加载全部 splats，适合截图 / 展示；关闭则渐进加载，更快看到画面。">
        <Switch
          size="small"
          checked={merged.fullLoad}
          disabled={disabled}
          onChange={(v) => patch({ fullLoad: v })}
        />
      </ParamRow>

      <style>{`
        .viewer-params-form { display: flex; flex-direction: column; gap: 3px; }
        .vparam-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 1px 0; }
        .vparam-label { display: flex; align-items: center; gap: 4px; color: #334155; font-size: 12px; font-weight: 500; line-height: 1.2; }
        .vparam-info { color: #94a3b8; cursor: help; font-size: 12px; }
        .vparam-control { display: flex; align-items: center; gap: 6px; min-width: 0; justify-content: flex-end; }
        .vparam-input { width: 56px; }

        @media (max-width: 520px) {
          .vparam-row { flex-direction: column; align-items: flex-start; gap: 3px; }
          .vparam-control { justify-content: flex-start; width: 100%; }
        }
      `}</style>
    </div>
  );
};

export default React.memo(ViewerParamsForm);
