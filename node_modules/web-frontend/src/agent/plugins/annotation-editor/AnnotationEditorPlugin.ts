/**
 * AnnotationEditorPlugin —— 3D 高斯标注编辑器适配插件（Phase 3 骨架）
 * ------------------------------------------------------------------
 * 把 ModelAnnotationEditor 的命令式 ref API 包成原子命令（§6.1），
 * 宿主无关：编辑器实例由宿主经 Host.getContext().annotationEditor 注入。
 * 未注入时命令返回明确错误（不静默失败）。
 *
 * removeAnnotation 标记 risk='destructive' → 命令总线自动要求 confirm
 * （核心诉求③：删除必须弹「即将删除 XXX，确认？」）。
 */
import type { AgentPlugin } from '../../plugin/types';
import type { CommandHandler, CommandContext } from '../../command-bus/types';
import type { Host } from '../../host/types';

/** 宿主注入的编辑器实例（ref API） */
interface EditorLike {
  addAnnotation?: (a: { position: [number, number, number]; label?: string }) => unknown;
  removeAnnotation?: (index: number) => unknown;
  exportJSON?: () => unknown;
  focusAnnotation?: (index: number) => unknown;
}

function editorOf(ctx: CommandContext): EditorLike | undefined {
  const host = (ctx as CommandContext & { host?: Host }).host;
  const ed = host?.getContext?.()?.annotationEditor;
  return (ed as EditorLike) || undefined;
}

const addAnnotation: CommandHandler = {
  type: 'annotation.add',
  description: '在 3D 标注编辑器添加一条标注',
  risk: 'write',
  inputSchema: {
    type: 'object',
    required: ['position'],
    properties: {
      position: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 },
      label: { type: 'string', description: '标注文字（可选）' },
    },
  },
  execute: async (payload, ctx) => {
    const ed = editorOf(ctx);
    if (!ed?.addAnnotation) return { ok: false, error: '宿主未注入 3D 标注编辑器实例', risk: 'write' };
    const data = ed.addAnnotation({ position: payload.position, label: payload.label });
    return { ok: true, data };
  },
};

/** 删除标注 → destructive，必须经确认（Phase 2 GuardEngine 弹窗） */
const removeAnnotation: CommandHandler = {
  type: 'annotation.remove',
  description: '删除一条 3D 标注（危险操作，需用户确认）',
  risk: 'destructive',
  inputSchema: {
    type: 'object',
    required: ['index'],
    properties: { index: { type: 'number', description: '标注序号' } },
  },
  execute: async (payload, ctx) => {
    const ed = editorOf(ctx);
    if (!ed?.removeAnnotation) return { ok: false, error: '宿主未注入 3D 标注编辑器实例', risk: 'destructive' };
    const data = ed.removeAnnotation(payload.index);
    return { ok: true, data };
  },
};

const exportAnnotations: CommandHandler = {
  type: 'annotation.export',
  description: '导出当前全部 3D 标注（只读）',
  risk: 'read',
  inputSchema: { type: 'object', properties: {} },
  execute: async (_payload, ctx) => {
    const ed = editorOf(ctx);
    if (!ed?.exportJSON) return { ok: false, error: '宿主未注入 3D 标注编辑器实例', risk: 'read' };
    return { ok: true, data: ed.exportJSON() };
  },
};

/** 3D 标注编辑器插件（Phase 3 端到端收口） */
export const annotationEditorPlugin: AgentPlugin = {
  id: 'annotation-editor',
  name: '3D 标注编辑器',
  version: '0.1.0',
  description: '自然语言驱动真实 3D 高斯标注编辑器（add/remove/export）',
  commands: [addAnnotation, removeAnnotation, exportAnnotations],
  activate: async () => {
    // Phase 3：可在此校验宿主已注入编辑器实例（当前骨架留空）
  },
};
