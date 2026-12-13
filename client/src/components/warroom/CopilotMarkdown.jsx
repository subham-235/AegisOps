import { createContext, useContext, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';
import { toast } from 'sonner';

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
      toast.success('Command copied');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted browser context
    }
  };

  return (
    <InsidePreContext.Provider value={true}>
      <div className="relative my-2 rounded-md border border-[#27272a] bg-[#09090b]">
        <button
          type="button"
          onClick={handleCopy}
          title="Copy command"
          className="absolute right-2 top-2 inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#18181b] px-2 py-0.5 font-mono text-[10px] font-medium text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-white cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#10b981]" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy
            </>
          )}
        </button>
        <pre className="overflow-x-auto p-2.5 pr-16 font-mono text-xs leading-relaxed text-[#10b981]">
          {children}
        </pre>
      </div>
    </InsidePreContext.Provider>
  );
}

const MARKDOWN_COMPONENTS = {
  p: ({ children }) => (
    <p className="mb-2 text-xs leading-relaxed text-zinc-200 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic text-zinc-300">{children}</em>,
  h1: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-xs font-semibold text-zinc-100 first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h3 className="mt-3 mb-1.5 text-xs font-semibold text-zinc-100 first:mt-0">{children}</h3>
  ),
  h3: ({ children }) => (
    <h4 className="mt-2.5 mb-1 text-xs font-semibold text-zinc-100 first:mt-0">{children}</h4>
  ),
  h4: ({ children }) => (
    <h4 className="mt-2 mb-1 text-xs font-semibold text-zinc-100 first:mt-0">{children}</h4>
  ),
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-4 text-xs text-zinc-200">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-4 text-xs text-zinc-200">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-[#818cf8]/60 pl-3 text-xs italic text-zinc-300">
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
        className="rounded border border-[#818cf8]/30 bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] text-[#818cf8]"
        {...props}
      >
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-md border border-[#27272a] text-xs">
      <table className="w-full border-collapse text-left">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-[#27272a] bg-[#09090b] text-zinc-300">{children}</thead>
  ),
  th: ({ children }) => <th className="px-2.5 py-1.5 font-semibold">{children}</th>,
  td: ({ children }) => (
    <td className="border-t border-[#27272a] px-2.5 py-1.5 text-zinc-300">{children}</td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-[#818cf8] underline hover:text-indigo-300"
    >
      {children}
    </a>
  ),
};

export function CopilotMarkdown({ content }) {
  if (!content) {
    return null;
  }

  return (
    <div className="min-w-0 break-words">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
        {String(content)}
      </ReactMarkdown>
    </div>
  );
}
