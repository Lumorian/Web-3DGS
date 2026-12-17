/**
 * MarkdownMessage —— 助手回答的 Markdown 渲染（商业级可读性）
 * ------------------------------------------------------------------
 * react-markdown + remark-gfm（表格/列表）+ rehype-highlight（代码高亮）。
 * 代码块带「复制」悬浮按钮；整体用紧凑样式融入对话气泡。
 */
import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/github.css';

const P = '#4F46E5';

export interface MarkdownMessageProps {
  content: string;
}

/** 代码块复制按钮（包裹 pre） */
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const ref = React.useRef<HTMLPreElement>(null);
  const [copied, setCopied] = React.useState(false);
  const onCopy = () => {
    const code = ref.current?.innerText ?? '';
    navigator.clipboard?.writeText(code).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  };
  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={onCopy}
        style={{
          position: 'absolute',
          top: 6,
          right: 6,
          zIndex: 2,
          fontSize: 12,
          border: '1px solid #e2e8f0',
          background: '#fff',
          borderRadius: 6,
          padding: '2px 8px',
          cursor: 'pointer',
          color: '#475569',
        }}
      >
        {copied ? '已复制' : '复制'}
      </button>
      <pre ref={ref} style={{ margin: 0 }}>
        {children}
      </pre>
    </div>
  );
}

export const MarkdownMessage: React.FC<MarkdownMessageProps> = ({ content }) => {
  return (
    <div className="md-body" style={{ fontSize: 14, lineHeight: 1.7, wordBreak: 'break-word' }}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm as any]}
        rehypePlugins={[rehypeHighlight as any]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer" style={{ color: P }}>
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};

export default MarkdownMessage;
