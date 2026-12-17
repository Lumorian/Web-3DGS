/**
 * ModelPresets —— 模型厂商预设常量（参考界面：6 家 OpenAI 兼容服务）
 * ------------------------------------------------------------------
 * 供新增模型表单的「预设」下拉使用：选预设自动填充 Base URL 与默认模型 ID
 *
 * DeepSeek 官方模型（https://api-docs.deepseek.com/zh-cn/）：
 *   - deepseek-v4-pro:    深度推理，效果最强，适合多步骤复杂任务
 *   - deepseek-v4-flash:  轻量快速，工具循环首选（默认）
 *   - deepseek-chat:      旧名，向后兼容（仍可用，新部署建议迁移 v4）
 *   - deepseek-reasoner:  旧推理模型名（仍可用，v4-pro 等价升级）
 */
export interface ModelPreset {
  key: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  /** 同一预设下可用的备选模型（用于"模型 ID"下拉提示） */
  alternates?: string[];
}

export const MODEL_PRESETS: ModelPreset[] = [
  { key: 'openai', label: 'OpenAI 官方', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  {
    key: 'deepseek_v4_flash',
    label: 'DeepSeek-V4-Flash（官方·轻量快速）',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-v4-flash',
    alternates: ['deepseek-v4-flash', 'deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner'],
  },
  {
    key: 'deepseek_v4_pro',
    label: 'DeepSeek-V4-Pro（官方·深度推理）',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-v4-pro',
    alternates: ['deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-chat', 'deepseek-reasoner'],
  },
  { key: 'deepseek', label: 'DeepSeek（向后兼容别名）', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat' },
  { key: 'qwen', label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', defaultModel: 'qwen-plus' },
  { key: 'moonshot', label: '月之暗面 Moonshot', baseUrl: 'https://api.moonshot.cn/v1', defaultModel: 'moonshot-v1-8k' },
  { key: 'glm', label: '智谱 GLM', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', defaultModel: 'glm-4' },
  { key: 'ollama', label: 'Ollama (本地)', baseUrl: 'http://localhost:11434/v1', defaultModel: 'llama3' },
];

export function presetByKey(key?: string): ModelPreset | undefined {
  return MODEL_PRESETS.find((p) => p.key === key);
}
