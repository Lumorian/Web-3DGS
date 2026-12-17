/**
 * AI 助手模块共享类型（模块化：UI 组件/ hooks 共用）
 * ------------------------------------------------------------------
 * 仅定义数据类型，不依赖任何 UI 库 —— 组件与 hooks 各自 import。
 */

/** 一条对话消息（参考界面气泡） */
export interface ChatTurn {
  /** 稳定 key（旧会话可能无 id，ChatArea 用 `id ?? i` 兜底，向后兼容） */
  id?: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  toolName?: string;
  /** 附加说明（工具执行结果摘要） */
  meta?: string;
  createdAt?: number;
  /** 流式/失败等中间态标记（用于 UI 区分「思考中」气泡） */
  pending?: boolean;
  error?: boolean;
}

/** 会话（左侧历史列表项） */
export interface ChatSession {
  id: string;
  title: string;
  turns: ChatTurn[];
  createdAt: number;
  updatedAt: number;
}

/** 执行进度项（当前执行进度面板：CLI / API / SDK） */
export interface ProgressItem {
  key: string;
  /** 类型标签：CLI / API / SDK / 命令 */
  category: 'CLI' | 'API' | 'SDK' | '命令';
  /** 动作名称，如 resource.exec */
  name: string;
  /** 执行状态 */
  status: 'running' | 'success' | 'failed';
  /** 意图识别标签，如 识别目标环境 */
  intent?: string;
  /** 开始时间戳 */
  startedAt?: number;
}

/** 执行日志项（执行日志抽屉：详情卡） */
export interface ExecLogItem {
  id: string;
  category: 'CLI' | 'API' | 'SDK' | '命令';
  name: string;
  intent: string;
  status: 'success' | 'failed' | 'blocked';
  startedAt: number;
  durationMs?: number;
  /** 请求参数摘要 */
  request?: string;
  /** 响应摘要 */
  response?: string;
  /** 是否可回退 */
  rollbackable?: boolean;
}

/** 模型配置（后端 /api/v1/llm/models 返回，脱敏） */
export interface ModelConfig {
  id: string;
  name: string;
  base_url: string;
  api_key_masked: string;
  has_key: boolean;
  model_id: string;
  temperature: number;
  is_active: boolean;
}
