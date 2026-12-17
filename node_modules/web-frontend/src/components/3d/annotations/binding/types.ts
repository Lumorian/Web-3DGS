/**
 * binding/types.ts - datasource 插件契约（数字孪生看板数据绑定层）
 *
 * 设计：所有数据源都是插件（mock / rest / ws 占位），
 * 新增一种数据源 = 注册一个 plugin，调用方零改动（组件化、插件化、易扩展）。
 *
 * @date 2026-08-23
 */
import type { AnnotationBinding } from '../types/ModelAnnotationTypes';

/** HUD 卡片一行（label 来自 binding.fields 的 key，value 为已格式化值） */
export interface BindingRow {
  label: string;
  value: string;
  raw: unknown;
}

export interface ResolveContext {
  /** 当前时间戳（ms），mock/ws 用于制造动态变化 */
  tick: number;
  /** 是否处于「实时轮询」模式 */
  live: boolean;
}

export interface DatasourcePlugin {
  /** 对应 AnnotationBinding.source */
  source: AnnotationBinding['source'];
  /**
   * 拉取原始数据，返回结构任意（由 resolveBinding 统一走字段路径解析）。
   * - mock：按 binding.fields 的路径生成嵌套随机对象
   * - rest：buildApiUrl(endpoint) 发起 fetch（支持 AbortSignal 中断）
   * - ws（Phase 3）：订阅后返回最近一帧
   * @param signal 可选中止信号：组件卸载/切换选中时中断进行中的请求（防竞态与泄漏）
   */
  resolve(binding: AnnotationBinding, ctx: ResolveContext, signal?: AbortSignal): Promise<unknown>;
  /** 是否支持轮询（决定 useBindingData 是否起定时器） */
  supportsPolling?: boolean;
}
