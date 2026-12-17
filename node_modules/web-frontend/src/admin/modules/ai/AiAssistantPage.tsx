/**
 * AiAssistantPage —— 后台「AI管理 → AI智能助手」主页面（设计图对齐）
 * ------------------------------------------------------------------
 * 组件化组装（避免大文件，各模块独立可维护）：
 *   Sidebar（会话侧栏 + 个人中心/设置/退出登录） + TopNav（顶部/连接状态）
 *   + ChatArea（聊天区） + ProgressPanel（执行进度） + InputArea（输入区）
 *   + ExecLogDrawer（执行日志详情抽屉）
 *   + SettingsDrawer（设置→配置中心：当前使用/模型列表/空状态引导）
 *   + ModelFormModal（新增/编辑模型：预设下拉 + Temperature + 「新增并使用」）
 * 状态/数据层：
 *   useChats（会话 CRUD + localStorage） + useAgent（底座四层 + 进度/日志收集）
 *   + useConnectionStatus（后端探活）；模型切换经 /api/v1/llm/models
 *
 * @phase 后台接入 · UI-1/2/3/4 + 设计图对齐（docs/mage-UI/deepseek_html_20260819_ec82d8.html）
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Avatar, Button, Modal, Tag } from 'antd';
import { UserOutlined, LogoutOutlined } from '@ant-design/icons';
import axiosInstance from '../../core/providers/axios';
import { Sidebar } from './components/Sidebar';
import { TopNav } from './components/TopNav';
import { ChatArea } from './components/ChatArea';
import { ProgressPanel } from './components/ProgressPanel';
import { InputArea } from './components/InputArea';
import { ExecLogDrawer } from './components/ExecLogDrawer';
import { SettingsDrawer } from './components/SettingsDrawer';
import { ModelFormModal } from './components/ModelFormModal';
import { useChats } from './hooks/useChats';
import { useAgent } from './hooks/useAgent';
import { useConnectionStatus } from './hooks/useConnectionStatus';
import type { ModelConfig } from './types';

/** ★ v0.2.18 修复：移除原 useRef aliveRef + useEffect(() => () => aliveRef.current=false)，
 *   原写法在 React StrictMode 双 mount 下，cleanup 立即把 aliveRef.current 置 false，
 *   导致第一轮 async loadModels 在 setModels 前判断 aliveRef.current === false，
 *   最终 models state 永远是空 → 配置中心抽屉"再次打开列表空"。
 *   现在直接 setModels —— 此页面 AiAssistantPage 几乎不会被卸载（路由内挂在 /admin/ai/assistant），
 *   即使真卸载，setState 也不会引发 UI 崩溃（React 18+ 已支持，在 dev 模式仅给 warning）。 */
const AiAssistantPage: React.FC = () => {
  const { modal, message } = AntApp.useApp();
  const navigate = useNavigate();

  // 会话 + Agent + 连接
  const { sessions, activeId, createChat, selectChat, removeChat, appendTurn, updateTurn } = useChats();

  // 模型列表（UI-3：自建模型切换；配置中心抽屉共用同一份数据）
  const [models, setModels] = useState<ModelConfig[]>([]);
  const [selectedModelId, setSelectedModelId] = useState(''); // '' = 系统默认
  const loadModels = useCallback(async () => {
    try {
      const resp = await axiosInstance.get<ModelConfig[]>('/llm/models');
      const data = resp.data;
      setModels(data || []);
    } catch {
      /* 拦截器已提示 */
    }
  }, []);
  useEffect(() => {
    loadModels();
  }, [loadModels]);

  // UI 状态（context 须在 useAgent 之前声明，避免 TDZ）
  const [collapsed, setCollapsed] = useState(false);
  const [input, setInput] = useState('');
  const [context, setContext] = useState('system');
  const [logsOpen, setLogsOpen] = useState(false);
  // 设置 → 配置中心抽屉 + 新增/编辑模型弹窗 + 个人中心
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<ModelConfig | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);

  const agent = useAgent(selectedModelId || undefined, context);
  const { connected, checking } = useConnectionStatus();

  const activeSession = sessions.find((s) => s.id === activeId) ?? null;
  const turns = activeSession?.turns ?? [];

  /** 最近一次用户消息（重试用） */
  const lastUserTextRef = useRef<string>('');

  /** 执行一条用户消息：占位 assistant 气泡 → 流式写入 → 完成/失败回写 */
  const doRun = useCallback(
    async (text: string) => {
      if (agent.running || !agent.ready) return;
      let chatId = activeId;
      if (!chatId) chatId = createChat();
      lastUserTextRef.current = text;
      const assistantId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      appendTurn(chatId, { role: 'user', text, createdAt: Date.now() });
      appendTurn(chatId, { id: assistantId, role: 'assistant', text: '', pending: true, createdAt: Date.now() });
      let acc = '';
      try {
        const final = await agent.run(text, {
          onToken: (delta) => {
            acc += delta;
            updateTurn(chatId, assistantId, { text: acc });
          },
        });
        // 流式内容优先；final 兜底（agent 可能返回「已完成。」空回答占位）
        updateTurn(chatId, assistantId, { text: acc || final || '已完成。', pending: false });
      } catch (e: any) {
        const msg = e?.name === 'AbortError' ? '已停止生成。' : `⚠️ 调用失败：${e?.message || e}`;
        updateTurn(chatId, assistantId, { text: msg, pending: false, error: e?.name !== 'AbortError' });
        if (e?.name !== 'AbortError') message.error('执行失败，请查看执行日志');
      }
    },
    [agent, activeId, createChat, appendTurn, updateTurn, message],
  );

  /** 发送：写入用户消息 → Agent 执行 → 回写结果 */
  const handleSend = useCallback(() => {
    const text = input.trim();
    if (!text || agent.running || !agent.ready) return;
    setInput('');
    void doRun(text);
  }, [input, agent, doRun]);

  /** 重试：用最近一次用户消息重新执行 */
  const handleRetry = useCallback(() => {
    if (agent.running) return;
    const text = lastUserTextRef.current;
    if (text) void doRun(text);
  }, [agent, doRun]);

  const handleDeleteChat = useCallback(
    (id: string) => {
      modal.confirm({
        title: '删除会话',
        content: '该会话的历史消息将被移除（本地存储），确定删除？',
        okText: '删除',
        okButtonProps: { danger: true },
        onOk: () => removeChat(id),
      });
    },
    [modal, removeChat],
  );

  const handleLogout = useCallback(() => {
    modal.confirm({ title: '退出登录', content: '确定退出当前账号？', onOk: () => navigate('/admin/login') });
  }, [modal, navigate]);

  /** 删除模型配置（配置中心抽屉）—— 立即从 state 移除 + 后台 GET 兜底刷新 */
  const handleDeleteModel = useCallback(
    async (m: ModelConfig) => {
      try {
        await axiosInstance.delete(`/llm/models/${m.id}`);
        // ★ 立即本地移除（避免异步 GET 失败导致"已删但还显示"）
        setModels((prev) => prev.filter((x) => x.id !== m.id));
        if (selectedModelId === m.id) setSelectedModelId('');
        message.success(`已删除「${m.name}」`);
        loadModels();
      } catch {
        /* 拦截器已提示 */
      }
    },
    [selectedModelId, loadModels, message],
  );

  /** 模型表单保存回调：新增 → 立即切换使用并合并到列表（不等异步 GET） */
  const handleModelSaved = useCallback(
    (created?: ModelConfig) => {
      if (created) {
        // ★ 关键：先把 created 合并到 models state（处理新增/编辑两种情况）
        //   之前只 setSelectedModelId + 异步 loadModels，GET 失败被静默 → 抽屉空状态
        setModels((prev) => {
          const idx = prev.findIndex((m) => m.id === created.id);
          if (idx >= 0) {
            const cp = [...prev];
            cp[idx] = created;
            return cp;
          }
          return [...prev, created];
        });
        setSelectedModelId(created.id);
        message.success(`已新增并使用「${created.name}」`);
      } else {
        message.success('配置已保存');
      }
      // 后台兜底再 GET 一次，确保与服务端最终一致
      loadModels().catch((err) => console.warn('[Models] reload after save failed', err));
    },
    [loadModels, message],
  );

  return (
    <div style={{ display: 'flex', height: 'calc(100vh - 64px)', background: '#fff', borderRadius: 16, overflow: 'hidden', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
      {/* 左：可折叠侧栏 */}
      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        sessions={sessions}
        activeId={activeId}
        onSelect={selectChat}
        onNewChat={() => createChat()}
        onDelete={handleDeleteChat}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenProfile={() => setProfileOpen(true)}
        onLogout={handleLogout}
      />

      {/* 右：主交互区 */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <TopNav
          collapsed={collapsed}
          onToggle={() => setCollapsed((v) => !v)}
          onOpenLogs={() => setLogsOpen(true)}
          connected={connected}
          checking={checking}
          models={models}
          selectedModelId={selectedModelId}
          onSelectModel={setSelectedModelId}
        />
        <ChatArea
          turns={turns}
          running={agent.running}
          onStop={agent.stop}
          onRetry={handleRetry}
        />
        <ProgressPanel items={agent.progress} />
        <InputArea
          value={input}
          onChange={setInput}
          onSend={handleSend}
          onStop={agent.stop}
          running={agent.running}
          context={context}
          onContextChange={setContext}
        />
      </div>

      {/* 执行日志详情抽屉 */}
      <ExecLogDrawer open={logsOpen} onClose={() => setLogsOpen(false)} logs={agent.logs} />

      {/* 设置 → 配置中心抽屉（设计图：当前使用 + 模型列表 + 空状态引导） */}
      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        models={models}
        selectedModelId={selectedModelId}
        onSelectModel={setSelectedModelId}
        onAddModel={() => { setEditingModel(null); setFormOpen(true); }}
        onEditModel={(m) => { setEditingModel(m); setFormOpen(true); }}
        onDeleteModel={handleDeleteModel}
      />

      {/* 新增/编辑模型弹窗（预设下拉 + Temperature + 新增并使用） */}
      <ModelFormModal
        open={formOpen}
        editing={editingModel}
        onClose={() => setFormOpen(false)}
        onSaved={handleModelSaved}
      />

      {/* 个人中心（设计图占位：账号信息 + 退出） */}
      <Modal
        title="个人中心"
        open={profileOpen}
        onCancel={() => setProfileOpen(false)}
        footer={null}
      >
        <div style={{ textAlign: 'center', padding: '12px 0 20px' }}>
          <Avatar size={64} icon={<UserOutlined />} style={{ background: '#cbd5e1', marginBottom: 12 }} />
          <div style={{ fontSize: 16, fontWeight: 600, color: '#0f172a' }}>超级管理员</div>
          <div style={{ fontSize: 12, color: '#94a3b8', margin: '4px 0 16px' }}>系统管理员 · 全部权限</div>
          <Tag color="success">在线</Tag>
        </div>
        <Button block icon={<LogoutOutlined />} danger onClick={handleLogout}>
          退出登录
        </Button>
      </Modal>
    </div>
  );
};

export default AiAssistantPage;
