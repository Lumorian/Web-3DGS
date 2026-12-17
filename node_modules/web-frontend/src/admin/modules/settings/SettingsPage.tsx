import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, App, Button, Input, Radio, Select, Space, Spin, Switch, Tabs, Tag, Tooltip, Typography, theme,  } from 'antd';
import {
  ApiOutlined,
  AimOutlined,
  CloudOutlined,
  CopyOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  InfoCircleOutlined,
  KeyOutlined,
  ReloadOutlined,
  SaveOutlined,
  SafetyOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  type ApiKeyCategory,
  type ApiKeyItem,
  settingsApi,
} from './api';
import ServiceEndpointPanel from './ServiceEndpointPanel';
import ModelProtectionPanel from './ModelProtectionPanel';

const { Text } = Typography;
const { useToken } = theme;

// =============== 工具函数 ===============

/**
 * 来源标签：依据 key 的来源（db / env / none）展示，不再把「有值即环境变量」误判。
 * - db：数据库已保存（绿色）
 * - env：来自环境变量（蓝色）
 * - none 且没有值：未配置（橙色）
 * - 其它（有值但来源未知）：已配置（默认灰）
 */
const SourceTag: React.FC<{ source: string; hasValue: boolean }> = ({ source, hasValue }) => {
  if (source === 'none' && !hasValue) {
    return <Tag color="warning" style={{ margin: 0 }}>未配置</Tag>;
  }
  if (source === 'db') {
    return <Tag color="success" style={{ margin: 0 }}>数据库</Tag>;
  }
  if (source === 'env') {
    return <Tag color="processing" style={{ margin: 0 }}>环境变量</Tag>;
  }
  return <Tag color="default" style={{ margin: 0 }}>已配置</Tag>;
};

/** 复制文本到剪贴板 */
const copyText = (text: string, msg: ReturnType<typeof App.useApp>['message']) => {
  if (!text) return;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => msg.success('已复制到剪贴板'))
      .catch(() => msg.error('复制失败，请手动复制'));
  } else {
    msg.warning('当前环境不支持自动复制');
  }
};

// 步骤徽标
const StepBadge: React.FC<{ step: string; accent: string }> = ({ step, accent }) => (
  <span
    style={{
      display: 'inline-flex',
      width: 20,
      height: 20,
      borderRadius: '50%',
      background: accent,
      color: '#fff',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: 11,
      fontWeight: 700,
      flexShrink: 0,
    }}
  >
    {step}
  </span>
);

// 分类元信息（图标 / 主题色 / 描述）；未知分类在渲染处走兜底
const categoryMeta: Record<string, { accent: string; icon: React.ReactNode; desc: string }> = {
  hunyuan3d: {
    accent: '#1677ff',
    icon: <CloudOutlined />,
    desc: '腾讯混元3D 专业版生成所需的 SecretId / SecretKey 凭证与运行参数',
  },
  ai_llm: {
    accent: '#722ed1',
    icon: <AimOutlined />,
    desc: 'AI 大模型参数顾问（阿里百炼 / DeepSeek）。配置有效 key 后 AI 参数优化即可生效；免费额度耗尽时填入付费 key 即可恢复。',
  },
};

// 兜底推断字段输入类型（后端未返回 inputType 时使用）
const inferInputType = (configKey: string): 'secret' | 'bool' | 'enum' | 'url' | 'text' => {
  const k = configKey.toUpperCase();
  if (k.includes('SECRET') || k.includes('API_KEY') || k.includes('_KEY') || k.includes('PASSWORD') || k.includes('TOKEN'))
    return 'secret';
  if (k.includes('_ENABLED') || k.includes('_ENABLE')) return 'bool';
  if (k.includes('BASE_URL') || k.includes('ENDPOINT') || k.includes('URL')) return 'url';
  return 'text';
};

// 通用分类渲染：按后端 inputType / options 动态出控件（ai_llm 等动态处理）
const GenericCategoryBody: React.FC<{
  categoryKey: string;
  group: ApiKeyCategory;
  edited: Record<string, string | boolean>;
  setEdited: React.Dispatch<React.SetStateAction<Record<string, string | boolean>>>;
}> = ({ categoryKey, group, edited, setEdited }) => {
  const [reveal, setReveal] = useState<Record<string, boolean>>({});
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {group.items.map((item) => {
        const key = `${categoryKey}.${item.configKey}`;
        const inputType = item.inputType ?? inferInputType(item.configKey);
        const value = (edited[key] !== undefined ? edited[key] : item.value) as string;
        const boolVal: boolean =
          inputType === 'bool' &&
          (edited[key] !== undefined ? Boolean(edited[key]) : item.value === '1' || item.value === 'true');
        return (
          <div key={item.id}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>{item.label}</span>
              <SourceTag source={item.source} hasValue={!!value} />
            </div>
            <div style={{ color: 'rgba(0,0,0,0.45)', fontSize: 12, marginBottom: 6 }}>
              {item.description}
            </div>
            {inputType === 'bool' ? (
              <Switch
                checked={boolVal}
                onChange={(checked) => setEdited((prev) => ({ ...prev, [key]: checked }))}
              />
            ) : inputType === 'enum' ? (
              <Select
                value={value || undefined}
                onChange={(v) => setEdited((prev) => ({ ...prev, [key]: v }))}
                style={{ width: 320, maxWidth: '100%' }}
                placeholder="请选择"
                options={item.options ?? []}
              />
            ) : inputType === 'secret' ? (
              <Input.Password
                value={value}
                onChange={(e) => setEdited((prev) => ({ ...prev, [key]: e.target.value }))}
                placeholder={item.placeholder ?? '请输入或粘贴密钥'}
                style={{ maxWidth: 560, fontFamily: 'monospace' }}
                visibilityToggle={{
                  visible: !!reveal[item.configKey],
                  onVisibleChange: (v) => setReveal((p) => ({ ...p, [item.configKey]: v })),
                }}
              />
            ) : (
              <Input
                value={value}
                onChange={(e) => setEdited((prev) => ({ ...prev, [key]: e.target.value }))}
                type={inputType === 'url' ? 'url' : 'text'}
                placeholder={item.placeholder ?? '请输入'}
                style={{ maxWidth: 560, width: '100%', fontFamily: 'monospace' }}
                suffix={
                  value ? (
                    <Tooltip title="复制">
                      <Button
                        type="text"
                        size="small"
                        icon={<CopyOutlined />}
                        onClick={() => navigator.clipboard?.writeText(value)}
                      />
                    </Tooltip>
                  ) : undefined
                }
              />
            )}
          </div>
        );
      })}
    </div>
  );
};

// 全部混元3D生成模型（与专业版生成页 PROFESSIONAL_MODELS 对齐）
const HUNYUAN3D_MODELS: { icon: string; label: string; version: string }[] = [
  { icon: '🎯', label: 'hy-3d-3.0 标准版', version: 'hy-3d-3.0' },
  { icon: '✨', label: 'hy-3d-3.1 专业版', version: 'hy-3d-3.1' },
  { icon: '⚡', label: 'HY-3D-Express 极速版', version: 'HY-3D-Express' },
];

// 生成模型 → 启用开关配置项（与后端 API_KEY_DEFINITIONS 对齐）
const MODEL_ENABLE_KEY: Record<string, string> = {
  'hy-3d-3.0': 'HUNYUAN3D_MODEL_RAPID_ENABLED',
  'hy-3d-3.1': 'HUNYUAN3D_MODEL_PRO_ENABLED',
  'HY-3D-Express': 'HUNYUAN3D_MODEL_EXPRESS_ENABLED',
};

// 专业版生成页面路由（点击可直达，确认配置对应的模型）
const MODELS_LINK = '/admin/professional/generation';

// 非密钥类枚举配置项的下拉/分段选项
const MODE_OPTIONS = [
  { label: 'cloud（真实调用腾讯混元）', value: 'cloud' },
  { label: 'mock（仅返回示例模型，不消耗配额）', value: 'mock' },
];
const API_VERSION_OPTIONS = [
  { label: 'pro 专业版（多图 / 3.1）', value: 'pro' },
  { label: 'rapid 快速版', value: 'rapid' },
];

const KEY_ROLE: Record<string, { color: string; text: string }> = {
  HUNYUAN3D_MODE: {
    color: 'gold',
    text: '总开关：cloud = 真实调用腾讯（上面密钥才生效）；mock = 仅模拟返回示例模型',
  },
  HUNYUAN3D_API_VERSION: { color: 'default', text: '全局默认 API 版本（3.1 专业版需 pro）' },
};

// =============== 卡片组件 ===============

/** 分类卡片：包裹一组相关配置，头部展示图标 / 标题 / 描述 / 健康度 */
const CategoryCard: React.FC<{
  title: React.ReactNode;
  desc?: React.ReactNode;
  icon: React.ReactNode;
  accent: string;
  health?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, desc, icon, accent, health, children }) => {
  const { token } = useToken();
  return (
    <div
      style={{
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer,
        overflow: 'hidden',
        marginBottom: token.margin,
        boxShadow: token.boxShadowTertiary,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          padding: `${token.paddingSM}px ${token.padding}px`,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
          background: token.colorFillQuaternary || token.colorFillSecondary,
        }}
      >
        <span
          style={{
            width: 38,
            height: 38,
            borderRadius: token.borderRadius,
            background: accent,
            color: '#fff',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 18,
            flexShrink: 0,
          }}
        >
          {icon}
        </span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: token.fontSizeLG }}>{title}</div>
          {desc && (
            <div style={{ fontSize: token.fontSizeSM, color: token.colorTextSecondary, marginTop: 2 }}>
              {desc}
            </div>
          )}
        </div>
        {health && <div style={{ marginLeft: 'auto', flexShrink: 0 }}>{health}</div>}
      </div>
      <div style={{ padding: token.padding }}>{children}</div>
    </div>
  );
};

/** 分区卡片：步骤化呈现，标题带步骤徽标，内容紧凑对齐 */
const SectionCard: React.FC<{
  title: React.ReactNode;
  step?: string;
  accent?: string;
  extra?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, step, accent, extra, children }) => {
  const { token } = useToken();
  return (
    <div
      style={{
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadius,
        background: token.colorBgContainer,
        marginBottom: token.marginSM,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          padding: `${token.paddingXS}px ${token.paddingSM}px`,
          borderBottom: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        {step && <StepBadge step={step} accent={accent || '#1677ff'} />}
        <Text strong style={{ fontSize: token.fontSize }}>
          {title}
        </Text>
        {extra && <div style={{ marginLeft: 'auto' }}>{extra}</div>}
      </div>
      <div style={{ padding: token.paddingSM }}>{children}</div>
    </div>
  );
};

// 关联生成模型：紧凑列表 + 启用开关（可编辑）
const ModelEnabledList: React.FC<{
  models: { icon: string; label: string; version: string }[];
  items: ApiKeyItem[];
  edited: Record<string, string | boolean>;
  categoryKey: string;
  onToggle: (configKey: string, checked: boolean) => void;
}> = ({ models, items, edited, categoryKey, onToggle }) => {
  const { token } = useToken();
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {models.map((m) => {
        const enableKey = MODEL_ENABLE_KEY[m.version];
        const item = items.find((i) => i.configKey === enableKey);
        const editedVal = edited[`${categoryKey}.${enableKey}`];
        const enabled = editedVal !== undefined ? Boolean(editedVal) : (item ? item.isActive : true);
        return (
          <div
            key={m.version}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              border: `1px solid ${token.colorBorderSecondary}`,
              borderRadius: 8,
              background: token.colorBgLayout,
              minWidth: 0,
            }}
          >
            <span style={{ fontSize: 15, flexShrink: 0 }}>{m.icon}</span>
            <span style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>{m.label}</span>
            <Switch
              size="small"
              checked={enabled}
              onChange={(c) => onToggle(enableKey, c)}
            />
          </div>
        );
      })}
    </div>
  );
};

// 单条枚举配置项（运行模式 / 版本）
const EnumRow: React.FC<{
  item: ApiKeyItem;
  editedValue: string | undefined;
  configKey: string;
  onValueChange: (value: string) => void;
  roleHint?: { color: string; text: string };
  options: { label: string; value: string }[];
}> = ({ item, editedValue, onValueChange, roleHint, options }) => {
  const { token } = useToken();
  const displayValue = editedValue ?? item.value ?? '';
  const isUnconfigured = !displayValue;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16 }}>
      <div style={{ flex: '0 0 160px', minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2 }}>{item.label}</div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {item.description}
        </Text>
        {roleHint && (
          <div style={{ marginTop: 4, fontSize: 12, color: token.colorTextSecondary, lineHeight: 1.5 }}>
            <InfoCircleOutlined style={{ marginRight: 4, color: token.colorInfo }} />
            {roleHint.text}
          </div>
        )}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <Select
          value={displayValue || undefined}
          onChange={onValueChange}
          options={options}
          style={{ width: '100%' }}
          status={isUnconfigured ? 'warning' : undefined}
        />
      </div>
    </div>
  );
};

// 凭证字段（SecretId / SecretKey）
const SecretField: React.FC<{
  label: string;
  configKey: string;
  value: string;
  isSecret: boolean;
  reveal: boolean;
  onRevealToggle: () => void;
  onChange: (v: string) => void;
  source: string;
  sourceHasValue: boolean;
  messageApi: ReturnType<typeof App.useApp>['message'];
}> = ({ label, configKey, value, isSecret, reveal, onRevealToggle, onChange, source, sourceHasValue, messageApi }) => {
  const { token } = useToken();
  return (
    <div style={{ minWidth: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 6,
        }}
      >
        <span style={{ fontSize: 12, color: token.colorTextSecondary, fontWeight: 500 }}>{label}</span>
        <SourceTag source={source} hasValue={sourceHasValue} />
      </div>
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={`请输入 ${label}`}
        type={isSecret && !reveal ? 'password' : 'text'}
        suffix={
          <Space size={2}>
            {isSecret && (
              <Button
                type="text"
                size="small"
                icon={reveal ? <EyeInvisibleOutlined /> : <EyeOutlined />}
                onClick={onRevealToggle}
              />
            )}
            <Button
              type="text"
              size="small"
              icon={<CopyOutlined />}
              onClick={() => copyText(value, messageApi)}
            />
          </Space>
        }
        style={{ width: '100%', fontFamily: 'monospace' }}
      />
      <div style={{ marginTop: 4 }}>
        <Text type="secondary" style={{ fontSize: 11, fontFamily: 'monospace' }}>
          {configKey}
        </Text>
      </div>
    </div>
  );
};

// =============== 自定义 Hook ===============

const useApiKeyConfigs = () => {
  const [categories, setCategories] = useState<Record<string, ApiKeyCategory> | undefined>(undefined);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await settingsApi.getApiKeys();
      setCategories(res.data.categories);
    } catch (err) {
      console.error('获取 API 配置失败', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { categories, loading, refresh };
};

// =============== API 密钥配置 Tab ===============

const ApiKeyTab = () => {
  const { categories, loading, refresh } = useApiKeyConfigs();
  const [edited, setEdited] = useState<Record<string, string | boolean>>({});
  const [showGuide, setShowGuide] = useState(false);
  const [saving, setSaving] = useState(false);
  const { message: messageApi } = App.useApp();
  const [showPassword, setShowPassword] = useState<Record<string, boolean>>({});
  const { token } = useToken();

  // 自动高亮未配置项（按分类动态判断：存在非开关类字段且未填值/仅环境变量）
  useEffect(() => {
    if (!categories) return;
    const unconfigured = Object.entries(categories).some(([_cat, group]) => {
      return group.items.some(
        (it) => it.inputType !== 'bool' && (!it.value || it.source === 'none' || it.source === 'env'),
      );
    });
    if (unconfigured) setShowGuide(true);
  }, [categories]);

  const handleSave = async () => {
    if (!categories) return;
    const itemsToUpdate: { id: string; value: string | null; isActive: boolean | null }[] = [];

    Object.entries(categories).forEach(([_cat, group]) => {
      group.items.forEach((item) => {
        const key = `${item.category}.${item.configKey}`;
        if (edited[key] !== undefined) {
          let val: string | null;
          if (typeof edited[key] === 'boolean') {
            val = edited[key] ? '1' : '0';
          } else {
            val = edited[key] || null;
          }
          itemsToUpdate.push({
            id: item.id,
            value: val,
            isActive: item.isActive,
          });
        }
      });
    });

    if (itemsToUpdate.length === 0) {
      messageApi.info('没有需要保存的修改');
      return;
    }

    setSaving(true);
    try {
      const res = await settingsApi.batchUpdateApiKeys(itemsToUpdate);
      messageApi.success(`保存成功，已更新 ${res.data.updatedCount} 项配置`);
      setEdited({});
      refresh();
    } catch (err: any) {
      messageApi.error(err?.response?.data?.detail || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async () => {
    try {
      const res = await settingsApi.syncApiKeyDefinitions();
      messageApi.success(`同步完成：新增 ${res.data.added} 项，更新 ${res.data.updated} 项`);
      refresh();
    } catch (err: any) {
      messageApi.error(err?.response?.data?.detail || '同步失败');
    }
  };

  const categoryOrder = useMemo(() => {
    if (!categories) return [];
    const order = ['hunyuan3d'];
    return Object.keys(categories).sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  }, [categories]);

  const renderCategoryBody = (categoryKey: string, group: ApiKeyCategory) => {
    // 非混元3D 分类（如 ai_llm）走通用动态渲染，按后端 inputType / options 出控件
    if (categoryKey !== 'hunyuan3d') {
      return <GenericCategoryBody categoryKey={categoryKey} group={group} edited={edited} setEdited={setEdited} />;
    }
    const secretIdItem = group.items.find((i) => i.configKey === 'HUNYUAN3D_SECRET_ID');
    const secretKeyItem = group.items.find((i) => i.configKey === 'HUNYUAN3D_SECRET_KEY');
    const endpointItem = group.items.find((i) => i.configKey === 'HUNYUAN3D_ENDPOINT');
    const modelEnableKeys = new Set(Object.values(MODEL_ENABLE_KEY));
    const otherItems = group.items.filter(
      (i) =>
        i.configKey !== 'HUNYUAN3D_SECRET_ID' &&
        i.configKey !== 'HUNYUAN3D_SECRET_KEY' &&
        i.configKey !== 'HUNYUAN3D_ENDPOINT' &&
        !modelEnableKeys.has(i.configKey),
    );

    const endpointKey = endpointItem ? `${categoryKey}.${endpointItem.configKey}` : '';
    const endpointVal = endpointItem
      ? edited[endpointKey] ?? endpointItem.value ?? 'domestic'
      : 'domestic';
    const isIntl = endpointVal === 'intl';

    return (
      <div>
        {/* ① 选择 API 站点 */}
        {endpointItem && (
          <SectionCard
            title="选择 API 站点"
            step="1"
            accent="#1677ff"
            extra={
              <Tag color={isIntl ? 'green' : 'blue'}>
                {isIntl ? '已选：国际站 intl' : '已选：国内站 domestic'}
              </Tag>
            }
          >
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              value={endpointVal}
              onChange={(e) => setEdited((prev) => ({ ...prev, [endpointKey]: e.target.value }))}
            >
              <Radio.Button value="domestic">国内站 domestic</Radio.Button>
              <Radio.Button value="intl">国际站 intl（免费资源包）</Radio.Button>
            </Radio.Group>
            <div style={{ marginTop: 10 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {isIntl
                  ? '已选择国际站：调用走腾讯混元「免费资源包」账号。请在 ② 填写【国际站账号】的 SecretId / SecretKey（与国内站账号不同）。'
                  : '已选择国内站：请在 ② 填写【国内站账号】的 SecretId / SecretKey。'}
              </Text>
            </div>
          </SectionCard>
        )}

        {/* ② 腾讯云密钥（SecretId / SecretKey 配对） */}
        {secretIdItem && secretKeyItem && (
          <SectionCard
            title="腾讯云密钥（SecretId / SecretKey）"
            step="2"
            accent="#722ed1"
            extra={
              <Space size={8}>
                <Tag color={isIntl ? 'green' : 'blue'}>{isIntl ? '用于国际站' : '用于国内站'}</Tag>
                <SecretToggle
                  active={
                    (edited[`${categoryKey}.${secretIdItem.configKey}`] !== undefined
                      ? Boolean(edited[`${categoryKey}.${secretIdItem.configKey}`])
                      : secretIdItem.isActive) &&
                    (edited[`${categoryKey}.${secretKeyItem.configKey}`] !== undefined
                      ? Boolean(edited[`${categoryKey}.${secretKeyItem.configKey}`])
                      : secretKeyItem.isActive)
                  }
                  onToggle={async (checked) => {
                    setSaving(true);
                    try {
                      await settingsApi.batchUpdateApiKeys([
                        { id: secretIdItem.id, value: null, isActive: checked },
                        { id: secretKeyItem.id, value: null, isActive: checked },
                      ]);
                      messageApi.success('状态已更新');
                      refresh();
                    } catch (err: any) {
                      messageApi.error(err?.response?.data?.detail || '更新失败');
                    } finally {
                      setSaving(false);
                    }
                  }}
                  messageApi={messageApi}
                />
              </Space>
            }
          >
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
              <SecretField
                label="SecretId"
                configKey={secretIdItem.configKey}
                value={String(edited[`${categoryKey}.${secretIdItem.configKey}`] ?? secretIdItem.value ?? '')}
                isSecret={!!secretIdItem.isSecret}
                reveal={!!showPassword[secretIdItem.configKey]}
                onRevealToggle={() =>
                  setShowPassword((prev) => ({
                    ...prev,
                    [secretIdItem.configKey]: !prev[secretIdItem.configKey],
                  }))
                }
                onChange={(v) =>
                  setEdited((prev) => ({ ...prev, [`${categoryKey}.${secretIdItem.configKey}`]: v }))
                }
                source={secretIdItem.source}
                sourceHasValue={!!(edited[`${categoryKey}.${secretIdItem.configKey}`] ?? secretIdItem.value)}
                messageApi={messageApi}
              />
              <SecretField
                label="SecretKey"
                configKey={secretKeyItem.configKey}
                value={String(edited[`${categoryKey}.${secretKeyItem.configKey}`] ?? secretKeyItem.value ?? '')}
                isSecret={!!secretKeyItem.isSecret}
                reveal={!!showPassword[secretKeyItem.configKey]}
                onRevealToggle={() =>
                  setShowPassword((prev) => ({
                    ...prev,
                    [secretKeyItem.configKey]: !prev[secretKeyItem.configKey],
                  }))
                }
                onChange={(v) =>
                  setEdited((prev) => ({ ...prev, [`${categoryKey}.${secretKeyItem.configKey}`]: v }))
                }
                source={secretKeyItem.source}
                sourceHasValue={!!(edited[`${categoryKey}.${secretKeyItem.configKey}`] ?? secretKeyItem.value)}
                messageApi={messageApi}
              />
            </div>
            <div
              style={{
                marginTop: 14,
                paddingTop: 12,
                borderTop: `1px dashed ${token.colorBorderSecondary}`,
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
              }}
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                🔗 用于生成模型
              </Text>
              {HUNYUAN3D_MODELS.map((m) => (
                <Tag key={m.label} color="blue" style={{ margin: 0, fontSize: 12 }}>
                  {m.icon} {m.label}
                </Tag>
              ))}
            </div>
          </SectionCard>
        )}

        {/* ③ 关联生成模型 */}
        {categoryKey === 'hunyuan3d' && (
          <SectionCard
            title="关联生成模型"
            step="3"
            accent="#1677ff"
            extra={
              <a href={MODELS_LINK} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                前往生成页核对 →
              </a>
            }
          >
            <ModelEnabledList
              models={HUNYUAN3D_MODELS}
              items={group.items}
              edited={edited}
              categoryKey={categoryKey}
              onToggle={(configKey, checked) => {
                setEdited((prev) => ({ ...prev, [`${categoryKey}.${configKey}`]: checked }));
              }}
            />
          </SectionCard>
        )}

        {/* ④ 运行模式与版本（高级） */}
        <SectionCard title="运行模式与版本（高级）" step="4" accent="#fa8c16">
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: `${token.paddingSM}px ${token.paddingLG}px`,
            }}
          >
            {otherItems.map((item) => {
              const key = `${item.category}.${item.configKey}`;
              const roleHint = KEY_ROLE[item.configKey];
              return (
                <EnumRow
                  key={item.id}
                  item={item}
                  editedValue={edited[key] as string | undefined}
                  configKey={item.configKey}
                  onValueChange={(value) => setEdited((prev) => ({ ...prev, [key]: value }))}
                  roleHint={roleHint}
                  options={
                    item.configKey === 'HUNYUAN3D_MODE'
                      ? MODE_OPTIONS
                      : item.configKey === 'HUNYUAN3D_API_VERSION'
                        ? API_VERSION_OPTIONS
                        : []
                  }
                />
              );
            })}
          </div>
        </SectionCard>
      </div>
    );
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto', padding: '4px 4px 24px' }}>
      {/* 顶部标题 + 操作条 */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
          <CloudOutlined style={{ color: token.colorPrimary }} />
          API 密钥配置
          <span style={{ fontSize: 12, color: token.colorTextSecondary, fontWeight: 400 }}>
            动态配置各类 AI 服务的密钥与端点（按后端定义渲染）
          </span>
        </div>
        <Space size={8} wrap>
          <Button size="small" icon={<SyncOutlined />} onClick={handleSync}>
            同步
          </Button>
          <Button size="small" icon={<ReloadOutlined />} onClick={refresh} loading={loading}>
            刷新
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={handleSave}
            disabled={Object.keys(edited).length === 0}
          >
            保存修改
          </Button>
          {Object.keys(edited).length > 0 && (
            <Tag color="gold">{Object.keys(edited).length} 项待保存</Tag>
          )}
        </Space>
      </div>

      {/* 待配置指引 */}
      {showGuide && categories && (
        <Alert
          type="warning"
          showIcon
          closable
          onClose={() => setShowGuide(false)}
          style={{ marginBottom: token.margin }}
          message="检测到部分密钥 / 参数尚未配置"
          description={
            <div>
              <p style={{ margin: '0 0 4px' }}>以下分类的密钥 / 参数尚未配置完整，相关 AI 功能暂不可用：</p>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {Object.entries(categories)
                  .filter(([_cat, group]) =>
                    group.items.some(
                      (it) => it.inputType !== 'bool' && (!it.value || it.source === 'none' || it.source === 'env'),
                    ),
                  )
                  .map(([cat, group]) => (
                    <li key={cat}>
                      <strong>{group.label || cat}</strong>：
                      {categoryMeta[cat]?.desc || '请在对应分类标签页填写密钥 / 参数'}
                    </li>
                  ))}
              </ul>
            </div>
          }
        />
      )}

      <Spin spinning={loading}>
        <Tabs
          defaultActiveKey="keys"
          size="middle"
          items={[
            {
              key: 'keys',
              label: (
                <span>
                  <KeyOutlined /> 密钥配置
                </span>
              ),
              children: categories ? (
                categoryOrder.map((key) => {
                  const group = categories[key];
                  const meta =
                    categoryMeta[key] || { accent: token.colorPrimary, icon: <KeyOutlined />, desc: '' };
                  const configured = group.items.filter((it) => it.value && it.source !== 'none').length;
                  const total = group.items.length;
                  const allSet = configured === total;
                  return (
                    <CategoryCard
                      key={key}
                      title={group.label}
                      desc={meta.desc}
                      icon={meta.icon}
                      accent={meta.accent}
                      health={
                        <Tag color={allSet ? 'success' : 'warning'} style={{ margin: 0 }}>
                          {allSet ? `已配置 ${total}/${total}` : `待配置 ${configured}/${total}`}
                        </Tag>
                      }
                    >
                      {renderCategoryBody(key, group)}
                    </CategoryCard>
                  );
                })
              ) : null,
            },
            {
              key: 'endpoint',
              label: (
                <span>
                  <ApiOutlined /> 部署访问地址
                </span>
              ),
              children: (
                <>
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="静态包部署后，在此填写后端 API 地址（IP:端口），前端将动态指向它，无需改代码或重新打包。"
                  />
                  <ServiceEndpointPanel />
                </>
              ),
            },
            {
              key: 'protection',
              label: (
                <span>
                  <SafetyOutlined /> 模型保护
                </span>
              ),
              children: <ModelProtectionPanel />,
            },
          ]}
        />
      </Spin>
    </div>
  );
};

// 凭证启用开关（与 SecretId/SecretKey 联动）
const SecretToggle: React.FC<{
  active: boolean;
  onToggle: (checked: boolean) => void;
  messageApi: ReturnType<typeof App.useApp>['message'];
}> = ({ active, onToggle, messageApi }) => (
  <Space size={6}>
    <Text type="secondary" style={{ fontSize: 12 }}>
      启用
    </Text>
    <Switch
      size="small"
      checked={active}
      onChange={onToggle}
      disabled={messageApi === undefined}
    />
    {!active && (
      <Tag color="warning" style={{ margin: 0, fontSize: 11 }}>
        已停用
      </Tag>
    )}
  </Space>
);

// =============== 主页面 ===============

const SettingsPage: React.FC = () => {
  const { token } = useToken();
  return (
    <div style={{ padding: token.paddingLG, background: token.colorBgLayout, minHeight: '100%' }}>
      <ApiKeyTab />
    </div>
  );
};

export default SettingsPage;
