/**
 * ModelFormModal —— 模型配置表单弹窗（共享组件）
 * ------------------------------------------------------------------
 * 供两处复用（对齐设计图 docs/mage-UI/deepseek_html_20260819_ec82d8.html）：
 *   ① AI 助手「配置中心」抽屉 → 「新增并使用」（默认语义）
 *   ② 模型管理页 → 「新增 / 保存」（编辑时）
 * 字段：配置名称 / Base URL（预设下拉 6 家）/ API Key（编辑留空=保留）/
 *       模型 ID / Temperature 滑块 / 启用开关
 * 后端：POST/PUT /api/v1/llm/models（Key 加密存储，返回脱敏 + id）
 */
import React, { useEffect, useState } from 'react';
import { Dropdown, Form, Input, Modal, Slider, Switch } from 'antd';
import axiosInstance from '../../../core/providers/axios';
import { MODEL_PRESETS } from '../services/ModelPresets';
import type { ModelConfig } from '../types';

interface FormValues {
  name: string;
  base_url: string;
  api_key?: string;
  model_id: string;
  temperature: number;
  is_active: boolean;
}

export interface ModelFormModalProps {
  open: boolean;
  /** null = 新增；非 null = 编辑 */
  editing: ModelConfig | null;
  /** 底部按钮文案（默认「新增并使用」，编辑时自动「保存」） */
  okText?: string;
  onClose: () => void;
  /** 保存成功回调；created 为新增时后端返回的完整记录（可用于「并使用」切换） */
  onSaved: (created?: ModelConfig) => void;
}

export const ModelFormModal: React.FC<ModelFormModalProps> = ({ open, editing, okText, onClose, onSaved }) => {
  const [form] = Form.useForm<FormValues>();
  const [presetKey, setPresetKey] = useState('');
  const [saving, setSaving] = useState(false);

  // 打开时重置表单：新增 → 默认温度/启用；编辑 → 回填（Key 留空 = 保留）
  useEffect(() => {
    if (!open) return;
    if (editing) {
      setPresetKey('');
      form.setFieldsValue({
        name: editing.name,
        base_url: editing.base_url,
        model_id: editing.model_id,
        temperature: editing.temperature,
        is_active: editing.is_active,
        api_key: '',
      });
    } else {
      setPresetKey('');
      form.resetFields();
      form.setFieldsValue({ temperature: 0.7, is_active: true });
    }
  }, [open, editing, form]);

  const applyPreset = (key: string) => {
    const p = MODEL_PRESETS.find((x) => x.key === key);
    if (!p) return;
    setPresetKey(key);
    form.setFieldsValue({ base_url: p.baseUrl, model_id: p.defaultModel });
  };

  const presetMenu = {
    items: MODEL_PRESETS.map((p) => ({
      key: p.key,
      label: (
        <div>
          <div>{p.label}</div>
          <div style={{ fontSize: 12, color: '#94a3b8' }}>{p.baseUrl}</div>
        </div>
      ),
    })),
    onClick: ({ key }: { key: string }) => applyPreset(key),
  };

  const handleSave = async () => {
    let values: FormValues;
    try {
      values = await form.validateFields();
    } catch {
      return; // 校验失败，表单内已提示
    }
    setSaving(true);
    try {
      if (editing) {
        await axiosInstance.put(`/llm/models/${editing.id}`, values);
        onSaved();
      } else {
        const { data } = await axiosInstance.post<ModelConfig>('/llm/models', values);
        onSaved(data); // 返回完整记录 → 父级可「并使用」切换
      }
      onClose();
    } catch {
      /* 拦截器已提示 */
    } finally {
      setSaving(false);
    }
  };

  const isEdit = !!editing;

  return (
    <Modal
      title={isEdit ? '编辑模型' : '新增模型'}
      open={open}
      onOk={handleSave}
      onCancel={onClose}
      confirmLoading={saving}
      okText={isEdit ? '保存' : okText || '新增并使用'}
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        <Form.Item name="name" label="配置名称" rules={[{ required: true, max: 50, message: '请输入配置名称（≤50 字）' }]}>
          <Input placeholder="如：日常对话 / 代码助手" />
        </Form.Item>

        <Form.Item name="base_url" label="Base URL" rules={[{ required: true, message: '请输入 Base URL' }]}>
          <Input
            placeholder="https://api.deepseek.com/v1"
            suffix={
              <Dropdown menu={presetMenu} trigger={['click']}>
                <span style={{ cursor: 'pointer', color: '#4F46E5', whiteSpace: 'nowrap' }}>
                  {presetKey ? MODEL_PRESETS.find((p) => p.key === presetKey)?.label : '预设'} ▾
                </span>
              </Dropdown>
            }
          />
        </Form.Item>

        <Form.Item name="api_key" label={isEdit ? 'API Key（留空 = 保留原 Key）' : 'API Key（Ollama 本地可留空）'}>
          <Input.Password placeholder="sk-..." autoComplete="new-password" />
        </Form.Item>

        <Form.Item name="model_id" label="模型 ID" rules={[{ required: true, message: '请输入模型 ID' }]}>
          <Input placeholder="如：deepseek-chat / gpt-4o-mini" />
        </Form.Item>

        <Form.Item name="temperature" label="Temperature" initialValue={0.7} extra="越高越有创造性，0 更确定">
          <Slider min={0} max={2} step={0.1} marks={{ 0: '0', 1: '1', 2: '2' }} />
        </Form.Item>

        <Form.Item name="is_active" label="启用" valuePropName="checked" initialValue>
          <Switch />
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default ModelFormModal;
