/**
 * Host 宿主适配层 —— 接入任意系统后台的唯一契约（可移植 ACS §16.4）
 * ------------------------------------------------------------------
 * 移植 = 实现本接口（挂载点 + 统一后端网关 + 业务上下文）+ 选插件 + 挂 UI。
 * core 与插件绝不 import 宿主具体实现，只依赖此接口。
 */
export interface Host {
  /** 宿主唯一标识（如 'web3d-admin'） */
  id: string;
  /** Agent UI 挂载点：路由路径（如 /admin/ai/assistant）或 DOM 容器选择器 */
  mountPoint: string;
  /**
   * 统一后端网关：一切外部调用（CLI/API/SDK）只经此出口。
   * 浏览器不能直连的（密钥/内网）由宿主后端代理，防 Key 泄露。
   */
  callGateway<T = unknown>(path: string, body?: unknown): Promise<T>;
  /** 宿主业务上下文（当前租户/编辑器实例/权限等），随 dispatch 注入 */
  getContext(): Record<string, unknown>;
  /** UI 框架适配（如 AntD 主题/组件），可选 */
  ui?: { theme?: unknown; components?: Record<string, unknown> };
}
