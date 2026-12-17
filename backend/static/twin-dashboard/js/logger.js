/**
 * TwinViewer 日志工具
 * 统一输出到控制台与页面 #log 面板
 */
export class Logger {
  constructor(containerId = 'log') {
    this.el = document.getElementById(containerId);
  }

  log(level, message) {
    const time = new Date().toLocaleTimeString();
    const line = `[${time}] ${message}`;
    // eslint-disable-next-line no-console
    console[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log'](line);
    if (!this.el) return;
    const span = document.createElement('div');
    span.className = level;
    span.textContent = line;
    this.el.appendChild(span);
    this.el.scrollTop = this.el.scrollHeight;
  }

  info(message) { this.log('info', message); }
  warn(message) { this.log('warn', message); }
  error(message) { this.log('error', message); }
}
