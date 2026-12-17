/**
 * contextPrompts —— 上下文选择器 → 系统提示词映射（UI-4 真实化）
 * ------------------------------------------------------------------
 * 设计图（docs/mage-UI/deepseek_html_20260819_ec82d8.html）4 个上下文：
 *   系统默认 / 数据分析库 / 代码生成库 / 文档问答库
 * 选择后注入 ReActAgent system prompt，引导 LLM 在该上下文下的工具偏好与回答风格。
 */
export const CONTEXT_OPTIONS = [
  { key: 'system', label: '系统默认' },
  { key: 'data', label: '数据分析库' },
  { key: 'code', label: '代码生成库' },
  { key: 'doc', label: '文档问答库' },
] as const;

export type ContextKey = (typeof CONTEXT_OPTIONS)[number]['key'];

/** 上下文 → 系统提示词（空 = 用默认 SYSTEM_PROMPT） */
export const CONTEXT_SYSTEM_PROMPTS: Record<ContextKey, string> = {
  system: '',
  data: '你当前处于【数据分析库】上下文。优先使用 resource.apiCall 调用数据接口、resource.exec 查看目录/文件（只读命令）。回答聚焦数据分析结论，步骤清晰。',
  code: '你当前处于【代码生成库】上下文。回答聚焦代码生成与代码解释，给出可直接运行的最小示例；可用 resource.exec 查看项目结构。',
  doc: '你当前处于【文档问答库】上下文。回答聚焦设计文档/规范/README 等内容，引用原文出处；可用 resource.exec（只读）查找项目文档与代码注释。',
};

export function promptForContext(key: string): string | undefined {
  const p = CONTEXT_SYSTEM_PROMPTS[key as ContextKey];
  return p || undefined;
}
