/**
 * 兼容壳：老路径 @/agent/AgentChatPanel → 宿主无关组件 agent/ui/AgentChatPanel
 * （可移植 ACS §16.5：UI 组件统一收口在 agent/ui/，此处仅做向后兼容转发）
 */
export * from './ui/AgentChatPanel';
