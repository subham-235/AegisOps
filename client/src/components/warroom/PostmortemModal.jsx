import { createContext, useContext, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Drawer } from 'vaul';
import { Check, Copy, Download, FileText, X } from 'lucide-react';
import { toast } from 'sonner';

const InsidePreContext = createContext(false);

const POSTMORTEM_COMPONENTS = {
  h1: ({ children }) => (
    <h1 className="mb-3 text-base font-bold tracking-tight text-zinc-100">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-6 mb-3 border-b border-[#27272a] pb-2 text-sm font-semibold tracking-tight text-[#10b981] first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 mb-2 text-xs font-semibold text-zinc-100">{children}</h3>
  ),
  p: ({ children }) => (
    <p className="mb-3 text-xs leading-relaxed text-zinc-300 last:mb-0">{children}</p>
  ),
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic text-zinc-200">{children}</em>,
  hr: () => <hr className="my-4 border-[#27272a]" />,
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1.5 pl-5 text-xs text-zinc-300">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2.5 list-decimal space-y-1.5 pl-5 text-xs text-zinc-300">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-[#10b981]/60 pl-3 text-xs italic text-zinc-300">
      {children}
    </blockquote>
  ),
  pre: ({ children }) => (
    <InsidePreContext.Provider value={true}>
      <pre className="my-3 overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b] p-3 font-mono text-xs text-[#10b981]">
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
        className="rounded border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 font-mono text-[11px] text-[#818cf8]"
        {...props}
      >
        {children}
      </code>
    );
  },
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-md border border-[#27272a]">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-[#27272a] bg-[#09090b] font-mono text-[10px] uppercase tracking-wider text-zinc-300">
      {children}
    </thead>
  ),
  th: ({ children }) => <th className="px-3 py-2 font-semibold">{children}</th>,
  tr: ({ children }) => (
    <tr className="border-b border-[#27272a] last:border-none hover:bg-[#18181b]">
      {children}
    </tr>
  ),
  td: ({ children }) => (
    <td className="px-3 py-2 align-top leading-relaxed text-zinc-300">{children}</td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-[#10b981] underline hover:text-emerald-300"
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

  if (!postmortemMd) {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(postmortemMd);
      setCopied(true);
      toast.success('Postmortem Markdown copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted contexts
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
    toast.success('Downloaded postmortem .md');
  };

  return (
    <Drawer.Root
      direction="right"
      open={open}
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
    >
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-black/75" />
        <Drawer.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-3xl flex-col border-l border-[#27272a] bg-[#111113] text-zinc-100 focus:outline-none">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27272a] bg-[#09090b] px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <FileText className="h-4 w-4 shrink-0 text-[#10b981]" />
              <div className="min-w-0">
                <Drawer.Title className="truncate text-sm font-semibold text-zinc-100">
                  Closed-Loop AI SRE Postmortem
                </Drawer.Title>
                <Drawer.Description className="truncate font-mono text-[11px] text-zinc-400">
                  {incidentTitle || 'Incident Postmortem Report'}
                </Drawer.Description>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272a] cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#10b981]" />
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
                className="inline-flex items-center gap-1.5 rounded-md bg-[#10b981] px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Download .md
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close postmortem drawer"
                className="rounded-md border border-[#27272a] bg-[#18181b] p-1.5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-5">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={POSTMORTEM_COMPONENTS}>
              {postmortemMd}
            </ReactMarkdown>
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}
