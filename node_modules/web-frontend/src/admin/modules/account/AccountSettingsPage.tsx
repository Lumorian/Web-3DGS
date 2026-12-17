import React, { useEffect, useState } from 'react';
import {
  App,
  Button,
  Card,
  Col,
  Form,
  Input,
  Row,
  Space,
  Spin,
  Typography,
  Upload,
  theme,
} from 'antd';
import {
  LoadingOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import type { UploadChangeParam } from 'antd/es/upload';
import type { RcFile, UploadFile, UploadProps } from 'antd/es/upload/interface';
import axiosInstance from '@/admin/core/providers/axios';

const { Title, Text } = Typography;
const { useToken } = theme;

interface TenantData {
  id: string;
  name: string;
  code: string;
  logoUrl?: string;
  status: string;
  planType: string;
}

interface TenantConfigData {
  id: string;
  tenantId: string;
  siteTitle?: string;
  faviconUrl?: string;
  contactEmail?: string;
  contactPhone?: string;
  icp?: string;
  seoDescription?: string;
}

interface AccountSettingsData {
  tenant: TenantData;
  config: TenantConfigData;
}

interface AccountSettingsFormValues {
  siteTitle: string;
}

const AccountSettingsPage: React.FC = () => {
  const { token } = useToken();
  const { message: messageApi } = App.useApp();
  const [form] = Form.useForm<AccountSettingsFormValues>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [, setData] = useState<AccountSettingsData | null>(null);
  const [logoUrl, setLogoUrl] = useState<string>('/logo.png');

  const syncToLocalStorage = (title: string, logo: string) => {
    const safeTitle = title || 'Web 3D';
    const safeLogo = logo || '/logo.png';
    localStorage.setItem('siteTitle', safeTitle);
    localStorage.setItem('logoUrl', safeLogo);
    // 通知所有已挂载的 admin 组件（如 AdminSider）实时刷新
    window.dispatchEvent(new CustomEvent('tenant-config-updated'));
  };

  const fetchData = async () => {
    setLoading(true);
    try {
      const res = await axiosInstance.get('/tenants/me');
      const payload = res.data?.data || res.data;
      setData(payload);
      const currentLogoUrl = payload?.tenant?.logoUrl || '/logo.png';
      const currentSiteTitle = payload?.config?.siteTitle || 'Web 3D';
      setLogoUrl(currentLogoUrl);
      form.setFieldsValue({
        siteTitle: currentSiteTitle,
      });
      // 与 AdminSider / AdminHeader 共享配置
      syncToLocalStorage(currentSiteTitle, currentLogoUrl);
    } catch (err: any) {
      messageApi.error(err?.response?.data?.detail || '获取账号设置失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleSave = async (values: AccountSettingsFormValues) => {
    setSaving(true);
    try {
      await axiosInstance.put('/tenants/me', {
        site_title: values.siteTitle,
        logo_url: logoUrl,
      });
      messageApi.success('账号设置已保存');
      // 刷新浏览器标签页标题
      document.title = values.siteTitle || 'Web 3D';
      // 同步到 localStorage 并通知 AdminSider / AdminHeader 实时刷新
      syncToLocalStorage(values.siteTitle, logoUrl);
      fetchData();
    } catch (err: any) {
      messageApi.error(err?.response?.data?.detail || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const beforeUpload = (file: RcFile) => {
    const isImage = file.type.startsWith('image/');
    if (!isImage) {
      messageApi.error('只能上传图片文件');
      return Upload.LIST_IGNORE;
    }
    const isLt2M = file.size / 1024 / 1024 < 2;
    if (!isLt2M) {
      messageApi.error('图片大小不能超过 2MB');
      return Upload.LIST_IGNORE;
    }
    return true;
  };

  const handleUploadChange: UploadProps['onChange'] = (info: UploadChangeParam<UploadFile>) => {
    if (info.file.status === 'uploading') {
      setUploading(true);
      return;
    }
    if (info.file.status === 'done') {
      setUploading(false);
      const res = info.file.response;
      const url = res?.data?.logoUrl || res?.logo_url || res?.logoUrl;
      if (url) {
        setLogoUrl(url);
        messageApi.success('Logo 上传成功，请点击保存生效');
      } else {
        messageApi.error('上传成功但未能解析图片地址');
      }
    } else if (info.file.status === 'error') {
      setUploading(false);
      messageApi.error('Logo 上传失败');
    }
  };

  const uploadButton = (
    <button
      type="button"
      style={{
        border: 0,
        background: 'none',
        color: token.colorTextSecondary,
        cursor: 'pointer',
      }}
    >
      {uploading ? <LoadingOutlined /> : <PlusOutlined />}
      <div style={{ marginTop: 8 }}>上传 Logo</div>
    </button>
  );

  return (
    <div style={{ padding: token.paddingLG, background: token.colorBgLayout, minHeight: '100%' }}>
      <Spin spinning={loading}>
        <Card
          title={
            <Space>
              <Title level={5} style={{ margin: 0 }}>
                账号与站点设置
              </Title>
              <Text type="secondary" style={{ fontSize: 12 }}>
                修改前后端 Logo 与站点标题，保存后全局生效
              </Text>
            </Space>
          }
          extra={
            <Button icon={<ReloadOutlined />} onClick={fetchData} loading={loading}>
              刷新
            </Button>
          }
          style={{ maxWidth: 960, margin: '0 auto' }}
        >
          <Form
            form={form}
            layout="vertical"
            onFinish={handleSave}
            autoComplete="off"
          >
            <Row gutter={[24, 24]}>
              <Col xs={24} md={12}>
                <Form.Item
                  label="站点标题"
                  name="siteTitle"
                  rules={[{ required: true, message: '请输入站点标题' }]}
                  tooltip="将同时显示在前端顶部与后端顶部"
                >
                  <Input placeholder="例如：Web 3D" maxLength={50} showCount />
                </Form.Item>
              </Col>
              <Col xs={24} md={12}>
                <Form.Item label="当前 Logo">
                  <Upload
                    name="file"
                    accept="image/*"
                    listType="picture-card"
                    className="logo-uploader"
                    showUploadList={false}
                    action="/api/v1/tenants/me/logo"
                    beforeUpload={beforeUpload}
                    onChange={handleUploadChange}
                    headers={{
                      Authorization: `Bearer ${localStorage.getItem('access_token') || ''}`,
                    }}
                  >
                    {logoUrl ? (
                      <img
                        src={logoUrl}
                        alt="logo"
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: 'contain',
                          padding: 8,
                        }}
                        onError={(e) => {
                          (e.target as HTMLImageElement).src = '/logo.png';
                        }}
                      />
                    ) : (
                      uploadButton
                    )}
                  </Upload>
                  <Text type="secondary" style={{ fontSize: 12, display: 'block', marginTop: 8 }}>
                    建议尺寸 64×64 或 128×128 像素，支持 PNG / JPG / SVG / WebP
                  </Text>
                </Form.Item>
              </Col>
            </Row>

            <Form.Item style={{ marginTop: 16, marginBottom: 0 }}>
              <Space>
                <Button type="primary" htmlType="submit" icon={<SaveOutlined />} loading={saving}>
                  保存设置
                </Button>
                <Button
                  icon={<UploadOutlined />}
                  onClick={() => {
                    const input = document.querySelector('.logo-uploader input') as HTMLInputElement;
                    input?.click();
                  }}
                >
                  重新上传
                </Button>
              </Space>
            </Form.Item>
          </Form>
        </Card>
      </Spin>
    </div>
  );
};

export default AccountSettingsPage;
