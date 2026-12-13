import { createContext, useContext, useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Download, FileText, X } from 'lucide-react';

const InsidePreContext = createContext(false);

const POSTMORTEM_COMPONENTS = {
  h1: ({ children }) => (
    <h1 className="mb-3 text-lg font-bold tracking-tight text-slate-100">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-6 mb-3 border-b border-slate-800 pb-2 text-base font-semibold tracking-tight text-emerald-400 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 mb-2 text-sm font-semibold text-slate-100">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="mb-3 text-sm leading-relaxed text-slate-300 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
  hr: () => <hr className="my-5 border-slate-800" />,
  ul: ({ children }) => (
    <ul className="my-3 list-disc space-y-1.5 pl-5 text-sm text-slate-300">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-300">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-emerald-500/50 pl-3.5 text-sm italic text-slate-300">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <InsidePreContext.Provider value={true}>
      <pre className="my-3 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
        {children}
      </pre>
    </InsidePreContext.Provider>
  ),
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
        className="rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 font-mono text-xs text-indigo-300"
        {...props}
      >
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto rounded-lg border border-slate-800">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-slate-800 bg-slate-950/90 text-[11px] uppercase tracking-wider text-slate-300">
      {children}
    </thead>
  ),
  th: ({ children }) => <th className="px-3.5 py-2.5 font-semibold">{children}</th>,
  tr: ({ children }) => (
    <tr className="border-b border-slate-800/70 last:border-none hover:bg-slate-800/30">
      {children}
    </tr>
  ),
  td: ({ children }) => (
    <td className="px-3.5 py-2.5 align-top leading-relaxed text-slate-300">{children}</td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-emerald-400 underline hover:text-emerald-300"
    >
      {children}
    </a>
  ),
};

export function PostmortemModal({
  open,
  onClose,
  postmortemMd,
  incidentTitle,
  incidentId,
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !postmortemMd) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(postmortemMd);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API may fail on restricted origins
    }
  };

  const handleDownload = () => {
    const blob = new Blob([postmortemMd], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `postmortem-${String(incidentId || 'incident').slice(0, 8)}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-300">
              <FileText className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-100">
                Closed-Loop AI SRE Postmortem
              </h2>
              <p className="truncate text-xs text-slate-400">{incidentTitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Markdown
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              Download .md
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close postmortem modal"
              className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-slate-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={POSTMORTEM_COMPONENTS}>
            {String(postmortemMd)}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  );
}
