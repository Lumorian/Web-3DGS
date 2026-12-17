import React, { useMemo } from 'react';
import { Form, Select, Input, Tag, Space, Alert } from 'antd';
import type { FormInstance } from 'antd/es/form';
import { ExperimentOutlined, CodeOutlined } from '@ant-design/icons';
import { engineIdentity, parseEngineIdentity, type RenderEngineRecord } from '../../../core/template/resolveViewer';

export interface EngineBindingPanelProps {
  /** 引擎列表 */
  engines: RenderEngineRecord[];
  /** antd Form 实例 */
  form: FormInstance;
  /** 表单字段名：engine_key（如 engineKey / engine_key） */
  fieldKey: string;
  /** 表单字段名：version（如 engineVersion / engine_version） */
  fieldVersion: string;
  /** 表单字段名：viewer_path（如 engineViewerPath / engine_viewer_path） */
  fieldViewerPath: string;
  /** 受控绑定值：key@version 或 key */
  value?: string;
  /** 绑定值变化回调 */
  onChange?: (value: string) => void;
  /** 是否正在加载引擎列表 */
  loading?: boolean;
  /** 自定义 Viewer 路径输入框后缀（如浏览按钮） */
  viewerPathAddonAfter?: React.ReactNode;
}

/**
 * 菜单渲染引擎绑定面板
 *
 * 统一封装「引擎版本选择 + 自定义 Viewer 路径」。
 * 同时用于官网导航与后台菜单编辑，避免两端实现不一致。
 */
export const EngineBindingPanel: React.FC<EngineBindingPanelProps> = ({
  engines,
  form,
  fieldKey,
  fieldVersion,
  fieldViewerPath,
  value,
  onChange,
  loading,
  viewerPathAddonAfter,
}) => {
  const selectedKey = Form.useWatch(fieldKey, form) as string | undefined;
  const selectedVersion = Form.useWatch(fieldVersion, form) as string | undefined;

  const bindingValue = value ?? (selectedKey
    ? engineIdentity(selectedKey, selectedVersion)
    : undefined);

  const selectedEngine = useMemo(() => {
    if (!selectedKey) return null;
    return engines.find(
      (e) => e.engine_key === selectedKey && (!selectedVersion || e.version === selectedVersion),
    ) || null;
  }, [engines, selectedKey, selectedVersion]);

  const options = useMemo(() => {
    // ★ 2026-08-14：编辑器/工具类引擎不可被菜单/模板绑定为「渲染引擎」，避免下拉出现选后不支持项
    const bindable = engines.filter((e) => e.is_bindable !== false);
    const sorted = [...bindable].sort((a, b) => b.priority - a.priority);
    return sorted.map((e) => {
      const status = e.status || 'stable';
      const isDisabled = status === 'disabled' || status === 'archived';
      const color = status === 'stable' ? 'green' : status === 'beta' ? 'blue' : 'default';
      return {
        value: engineIdentity(e.engine_key, e.version),
        disabled: isDisabled,
        label: (
          <span>
            {e.display_name || e.engine_key}@{e.version || 'latest'}
            <Tag color={color} style={{ marginLeft: 6, fontSize: 11 }}>
              {status}
            </Tag>
          </span>
        ),
      };
    });
  }, [engines]);

  const handleSelectChange = (v: string) => {
    if (v) {
      const { engine_key: k, version: ver } = parseEngineIdentity(v);
      form.setFieldsValue({ [fieldKey]: k, [fieldVersion]: ver });
    } else {
      // 清空选择时同步清除自定义路径，避免残留
      form.setFieldsValue({ [fieldKey]: undefined, [fieldVersion]: undefined, [fieldViewerPath]: undefined });
    }
    onChange?.(v);
  };

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Form.Item
        label={
          <Space>
            <span>渲染引擎版本</span>
            <Tag color="blue">{bindingValue || '跟随全局策略'}</Tag>
          </Space>
        }
        tooltip="选择本菜单页面使用的 3D 渲染引擎版本。留空则跟随全局策略，推荐用于统一升级。"
      >
        <Select
          placeholder="选择渲染引擎版本（留空则跟随全局策略）"
          allowClear
          loading={loading}
          value={bindingValue || undefined}
          onChange={handleSelectChange}
          options={options}
          optionLabelProp="value"
        />
      </Form.Item>

      {selectedEngine?.status === 'beta' && (
        <Alert
          type="warning"
          showIcon
          icon={<ExperimentOutlined />}
          message="当前选择为 beta / 开发源版本"
          description="该版本仅影响本菜单页面，适合小范围测试；生产环境建议切换回 stable。"
        />
      )}

      <Form.Item
        name={fieldViewerPath}
        label={
          <Space>
            <CodeOutlined />
            <span>自定义 Viewer 路径（高级兜底）</span>
          </Space>
        }
        tooltip={
          <span>
            <strong>仅当版本表中没有所选 engine_key 时</strong>才会采用此路径。
            通常留空即可，让后台按 engine_key + version 自动从版本表解析。
            必须以 / 开头或为完整 http(s) 地址。
          </span>
        }
        rules={[
          {
            validator: (_: any, val: string) => {
              if (!val) return Promise.resolve();
              if (val.startsWith('/') || /^https?:\/\//.test(val)) return Promise.resolve();
              return Promise.reject(new Error('必须以 / 开头或为完整 http(s) 地址'));
            },
          },
        ]}
      >
        <Input placeholder="通常留空，由版本表自动解析" addonAfter={viewerPathAddonAfter} />
      </Form.Item>
    </Space>
  );
};

export default EngineBindingPanel;
