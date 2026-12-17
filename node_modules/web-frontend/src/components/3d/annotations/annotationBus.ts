/**
 * annotationBus - 3D 标注 ↔ 看板 解耦事件总线（数字孪生核心通信）
 *
 * 职责：标注层（AnnotationLayer）点击某标注后，发出 'annotation:selected'，
 * 看板层（HudPanel）订阅该事件 → 拉取绑定数据源 → 刷新自身。
 * 通过事件总线解耦，标注层与看板层互不直接依赖，满足「插件化/组件化做大」。
 *
 * ★ 不复用 editor/core/EventBus（那是编辑器搭建器的全局总线，事件类型已固化），
 *   单独建一个轻量、独立的总线，避免污染编辑器事件契约。
 *
 * @date 2026-08-23
 */

type Handler<T> = (payload: T) => void;

class AnnotationBus {
  private handlers = new Map<string, Set<Handler<any>>>();

  /** 订阅事件，返回取消订阅函数 */
  on<T = unknown>(event: string, cb: Handler<T>): () => void {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(cb as Handler<any>);
    return () => {
      this.handlers.get(event)?.delete(cb as Handler<any>);
    };
  }

  /** 派发事件（处理器异常被捕获，不影响其他订阅者） */
  emit<T = unknown>(event: string, payload: T): void {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return;
    set.forEach((cb) => {
      try {
        cb(payload);
      } catch (err) {
        console.warn(`[annotationBus] handler error for "${event}":`, err);
      }
    });
  }

  /** 清空（测试/卸载用） */
  clear(): void {
    this.handlers.clear();
  }
}

/** 单例 */
export const annotationBus = new AnnotationBus();

/** 事件名常量 */
export const ANNOTATION_EVENTS = {
  /** 选中某标注（含其 binding） */
  SELECTED: 'annotation:selected',
} as const;
