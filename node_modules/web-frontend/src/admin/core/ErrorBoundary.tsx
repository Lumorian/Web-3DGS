import React from 'react';

interface Props {
  children: React.ReactNode;
  /** 模块名，便于定位是哪个页面崩了 */
  label?: string;
}
interface State {
  hasError: boolean;
  error: Error | null;
}

/**
 * 通用错误边界：
 * - 防止单个页面/组件（如 3D Canvas / R3F）崩溃拖垮整个后台白屏
 * - 崩溃时显示具体错误信息 + 堆栈 + 复制按钮，便于直接定位
 * - 同时输出到 localStorage 日志队列（最近 50 条），方便统一排查
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    const entry = {
      time: new Date().toISOString(),
      label: this.props.label || window.location.pathname,
      message: error.message,
      stack: (error.stack || '').slice(0, 2000),
      componentStack: (info.componentStack || '').slice(0, 1500),
    };
    // 输出到控制台
    console.error('[ErrorBoundary] ' + entry.label + ' 渲染崩溃:', error, info.componentStack);
    // 写入 localStorage 日志队列（最多保留 50 条）
    try {
      const key = 'error_boundary_logs';
      const raw = localStorage.getItem(key);
      const logs: unknown[] = raw ? JSON.parse(raw) : [];
      logs.push(entry);
      if (logs.length > 50) logs.splice(0, logs.length - 50);
      localStorage.setItem(key, JSON.stringify(logs));
    } catch { /* ignore */ }
  }

  handleReload = () => {
    this.setState({ hasError: false, error: null });
  };

  handleCopy = () => {
    const err = this.state.error;
    if (!err) return;
    const text = [
      '[ErrorBoundary] ' + (this.props.label || window.location.pathname) + ' 渲染崩溃',
      '时间: ' + new Date().toISOString(),
      '错误: ' + err.message,
      '',
      '堆栈:',
      err.stack || '(无)',
      '',
      '组件栈:',
      '(见浏览器控制台 componentDidCatch)',
    ].join('\n');
    navigator.clipboard.writeText(text).then(() => {
      const btn = document.getElementById('eb-copy-btn');
      if (btn) { btn.textContent = '已复制!'; setTimeout(() => { btn.textContent = '复制日志'; }, 2000); }
    }).catch(() => { /* fallback */ });
  };

  handleExportAll = () => {
    try {
      const logs = JSON.parse(localStorage.getItem('error_boundary_logs') || '[]');
      const text = logs.map((e: Record<string, string>) =>
        `[${e.time}] ${e.label}\n  ${e.message}\n  ${(e.stack || '').split('\n').slice(0,5).join('\n  ')}`
      ).join('\n\n');
      navigator.clipboard.writeText(text).then(() => {
        const btn = document.getElementById('eb-export-btn');
        if (btn) { btn.textContent = '已复制全部(' + logs.length + '条)!'; setTimeout(() => { btn.textContent = '复制全部日志'; }, 2000); }
      });
    } catch {}
  };

  render() {
    if (this.state.hasError && this.state.error) {
      const err = this.state.error;
      return (
        <div style={{
          margin: 24, padding: 20, borderRadius: 8,
          border: '1px solid #ffccc7', background: '#fff2f0',
        }}>
          {/* 标题行 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <h3 style={{ margin: 0, color: '#cf1322' }}>
              ⚠️ {this.props.label || '页面'} 渲染出错
            </h3>
            <span style={{ fontSize: 12, color: '#999' }}>
              {new Date().toLocaleString()}
            </span>
          </div>

          {/* 错误信息 */}
          <p style={{
            fontFamily: 'monospace', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
            margin: '0 0 8px', fontSize: 13, color: '#cf1322', background: '#fff',
            padding: 10, borderRadius: 4, border: '1px solid #ffccc7',
          }}>
            {err.message}
          </p>

          {/* 堆栈（可折叠） */}
          {err.stack && (
            <pre style={{
              maxHeight: 240, overflow: 'auto', fontSize: 11.5,
              background: '#fff', padding: 12, borderRadius: 6,
              border: '1px solid #ffccc7', whiteSpace: 'pre-wrap', wordBreak: 'break-all',
              color: '#666', marginBottom: 12,
            }}>
              {err.stack}
            </pre>
          )}

          {/* 操作按钮 */}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={this.handleReload} style={btnStyle('#1890ff')}>
              重试
            </button>
            <button id="eb-copy-btn" onClick={this.handleCopy} style={btnStyle('#faad14')}>
              复制日志
            </button>
            <button id="eb-export-btn" onClick={this.handleExportAll} style={btnStyle('#52c41a')}>
              复制全部日志({(() => { try { return JSON.parse(localStorage.getItem('error_boundary_logs') || '[]').length; } catch { return 0; } })()}条)
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function btnStyle(color: string): React.CSSProperties {
  return {
    padding: '6px 16px', cursor: 'pointer', border: '1px solid ' + color,
    background: '#fff', borderRadius: 6, color, fontSize: 13,
  };
}
