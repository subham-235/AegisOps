import { createContext, useContext, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

const InsidePreContext = createContext(false);

function extractPlainText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') {
    return '';
  }
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join('');
  }
  if (typeof node === 'object' && node.props) {
    return extractPlainText(node.props.children);
  }
  return '';
}

function TerminalCodeBlock({ children }) {
  const [copied, setCopied] = useState(false);
  const rawCode = extractPlainText(children).replace(/\n$/, '');

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <InsidePreContext.Provider value={true}>
      <div className="relative my-2 rounded-lg border border-slate-700/80 bg-slate-950/90">
        <button
          type="button"
          onClick={handleCopy}
          title="Copy command"
          className="absolute right-2 top-2 inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy
            </>
          )}
        </button>
        <pre className="overflow-x-auto p-2.5 pr-16 font-mono text-xs leading-relaxed text-emerald-300">
          {children}
        </pre>
      </div>
    </InsidePreContext.Provider>
  );
}

const MARKDOWN_COMPONENTS = {
  p: ({ children }) => (
    <p className="mb-2 text-sm leading-relaxed text-slate-100 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-sm font-semibold text-white first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-sm font-semibold text-white first:mt-0">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-2.5 mb-1 text-sm font-semibold text-white first:mt-0">{children}</h4>
  ),
  h4: ({ children }) => (
    <h4 className="mt-2 mb-1 text-sm font-semibold text-white first:mt-0">{children}</h4>
  ),
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1.5 pl-4 text-sm text-slate-200">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1.5 pl-4 text-sm text-slate-200">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-purple-400/50 pl-3 text-xs italic text-purple-200/90">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => <TerminalCodeBlock>{children}</TerminalCodeBlock>,
  code: ({ className, children, ...props }) => {
    const insidePre = useContext(InsidePreContext);
    if (insidePre) {
      return (
        <code className={className} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code
        className="rounded border border-indigo-400/25 bg-slate-900/90 px-1.5 py-0.5 font-mono text-xs text-indigo-200"
        {...props}
      >
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded border border-slate-700 text-xs">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-slate-700 bg-slate-900/80 px-2 py-1 font-semibold text-slate-200">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-slate-800 px-2 py-1 text-slate-300">{children}</td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-indigo-300 underline hover:text-indigo-200"
    >
      {children}
    </a>
  ),
};

export function CopilotMarkdown({ content }) {
  return (
    <div className="min-w-0 break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
        {String(content || '')}
      </ReactMarkdown>
    </div>
  );
}
