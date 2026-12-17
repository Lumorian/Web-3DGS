/**
 * EditorErrorBoundary - 编辑器崩溃隔离（商业级：不白屏，给可恢复提示）
 *
 * ★ 捕获渲染期异常，显示友好降级 UI + 重新加载按钮，避免整页白屏。
 */
import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class EditorErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(err: unknown): State {
    return { hasError: true, message: err instanceof Error ? err.message : String(err) };
  }

  componentDidCatch(err: unknown, info: React.ErrorInfo): void {
    console.error('[AnnotationEditor] render error:', err, info);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="aeed-error-boundary">
          <div className="aeed-error-box">
            <h3>⚠ 编辑器发生错误</h3>
            <pre>{this.state.message}</pre>
            <button className="aeed-btn" onClick={() => this.setState({ hasError: false, message: '' })}>
              重试
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
