import { useState } from 'react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { Check, ChevronDown, ChevronRight, Copy, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { StatusBadge } from '../ui/StatusBadge.jsx';

export function AlertStackInspector({ alerts = [] }) {
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [copiedId, setCopiedId] = useState(null);
  const [listRef] = useAutoAnimate({ duration: 180 });

  const toggleExpand = (alertId, index) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      const isDefaultExpanded = index === 0 && !prev.has(`__collapsed_${alertId}`);
      if (isDefaultExpanded) {
        next.add(`__collapsed_${alertId}`);
        next.delete(alertId);
      } else if (next.has(alertId)) {
        next.delete(alertId);
      } else {
        next.delete(`__collapsed_${alertId}`);
        next.add(alertId);
      }
      return next;
    });
  };

  const isExpanded = (alertId, index) => {
    if (index === 0 && !expandedIds.has(`__collapsed_${alertId}`)) {
      return true;
    }
    return expandedIds.has(alertId);
  };

  const copyStackTrace = async (alertId, stackTrace) => {
    if (!stackTrace) return;
    await navigator.clipboard.writeText(stackTrace);
    setCopiedId(alertId);
    toast.success('Stack trace copied');
    setTimeout(() => setCopiedId((curr) => (curr === alertId ? null : curr)), 2000);
  };

  return (
    <section className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Correlated Alerts &amp; Stack Trace Stream
            </h2>
            <p className="font-mono-tabular text-[11px] text-zinc-500">
              Latest {alerts.length} raw alert events collapsed into this incident
            </p>
          </div>
        </div>
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-md border border-dashed border-[#27272a] p-6 text-center font-mono-tabular text-xs text-zinc-500">
          No raw alerts attached yet (incident opened manually).
        </div>
      ) : (
        <div ref={listRef} className="space-y-2">
          {alerts.map((alert, idx) => {
            const open = isExpanded(alert.id, idx);
            const hasMetadata = alert.metadata && Object.keys(alert.metadata).length > 0;

            return (
              <div
                key={alert.id}
                className="rounded-md border border-[#27272a] bg-[#09090b] p-3.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleExpand(alert.id, idx)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer"
                  >
                    {open ? (
                      <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <StatusBadge value={alert.severity} />
                        <span className="font-mono-tabular text-[11px] text-zinc-400">
                          {new Date(alert.createdAt).toLocaleString()}
                        </span>
                        {alert.idempotencyKey && (
                          <span className="rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
                            key:{alert.idempotencyKey}
                          </span>
                        )}
                      </div>
                      <p className="break-words text-xs font-medium text-zinc-200">
                        {alert.message}
                      </p>
                    </div>
                  </button>

                  {alert.stackTrace && (
                    <button
                      type="button"
                      onClick={() => copyStackTrace(alert.id, alert.stackTrace)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-[#27272a] bg-[#18181b] px-2 py-1 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-white cursor-pointer"
                    >
                      {copiedId === alert.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Stack
                        </>
                      )}
                    </button>
                  )}
                </div>

                {open && (
                  <div className="mt-3 space-y-2.5 border-t border-[#27272a] pt-2.5">
                    {alert.stackTrace ? (
                      <pre className="max-h-60 overflow-auto rounded-md border border-[#27272a] bg-[#09090b] p-3 font-mono-tabular text-[11px] leading-relaxed text-rose-300">
                        {alert.stackTrace}
                      </pre>
                    ) : (
                      <p className="font-mono-tabular text-xs italic text-zinc-500">
                        No stack trace included on this event.
                      </p>
                    )}

                    {hasMetadata && (
                      <pre className="overflow-x-auto rounded-md border border-[#27272a] bg-[#111113] p-2.5 font-mono-tabular text-[11px] text-zinc-400">
                        {JSON.stringify(alert.metadata, null, 2)}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
