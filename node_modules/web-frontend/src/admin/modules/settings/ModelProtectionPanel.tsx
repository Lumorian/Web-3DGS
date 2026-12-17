import React, { useCallback, useEffect, useState } from 'react';
import { Alert, App, Button, Card, Divider, Switch, Typography } from 'antd';
import { SaveOutlined } from '@ant-design/icons';

// ===== 使用原生 fetch 获取数据（避免 axios 拦截器的 camelCase 转换） =====
const API_BASE = '/api/v1';
async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const fullUrl = `${API_BASE}${url}`;
  const res = await fetch(fullUrl, { ...options, headers });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = body.detail;
    } catch {
      /* ignore */
    }
    console.error(`[apiFetch] ${options?.method || 'GET'} ${fullUrl} → ${res.status}`, detail);
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

interface ModelProtection {
  allow_download: boolean;
  allow_hotlink: boolean;
}

const ModelProtectionPanel: React.FC = () => {
  const { message } = App.useApp();
  const [value, setValue] = useState<ModelProtection>({ allow_download: true, allow_hotlink: false });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ value: Partial<ModelProtection> }>('/settings/model-protection');
      const v = data?.value || {};
      setValue({
        allow_download: v.allow_download !== false,
        allow_hotlink: v.allow_hotlink === true,
      });
    } catch (err) {
      console.error('加载模型防护配置失败', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await apiFetch<{ value: ModelProtection }>('/settings/model-protection', {
        method: 'PUT',
        body: JSON.stringify({ value }),
      });
      setValue(res.value);
      message.success('模型防护设置已保存');
    } catch (err: any) {
      message.error(err?.message || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card loading={loading} style={{ maxWidth: 760 }}>
      <Alert
        type="warning"
        showIcon
        message="控制官网模型是否允许被下载 / 抓取"
        description="关闭「允许下载」后，后端模型下载接口（/api/v1/models/{id}/download）将返回 403，访客与第三方工具均无法下载官网模型原始文件。配合 nginx 静态资源防盗链，可进一步阻止其他网站直接引用（hotlink）官网模型。"
      />
      <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0' }}>
          <div style={{ flex: 1, paddingRight: 16 }}>
            <div style={{ fontWeight: 600 }}>允许下载 / 导出官网模型</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              关闭后：访客与第三方无法下载官网模型（后端返回 403）。开启后：任何人可下载模型文件（.sog / json+webp / .ply 等）。
            </Typography.Text>
          </div>
          <Switch
            checked={value.allow_download}
            onChange={(c) => setValue((v) => ({ ...v, allow_download: c }))}
          />
        </div>

        <Divider style={{ margin: '8px 0' }} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0' }}>
          <div style={{ flex: 1, paddingRight: 16 }}>
            <div style={{ fontWeight: 600 }}>允许跨站引用模型资源</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              配合运维层 nginx 防盗链使用。关闭（推荐）仅允许同源引用，阻止其他网站直接嵌入官网模型 URL。
            </Typography.Text>
          </div>
          <Switch
            checked={value.allow_hotlink}
            onChange={(c) => setValue((v) => ({ ...v, allow_hotlink: c }))}
          />
        </div>
      </div>

      <div style={{ marginTop: 16, textAlign: 'right' }}>
        <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>
          保存设置
        </Button>
      </div>
    </Card>
  );
};

export default ModelProtectionPanel;
