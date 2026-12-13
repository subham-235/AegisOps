import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Copy, Terminal } from 'lucide-react';

const SEVERITY_BADGE = {
  CRITICAL: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  INFO: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
};

export function AlertStackInspector({ alerts = [] }) {
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [copiedId, setCopiedId] = useState(null);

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
    setTimeout(() => setCopiedId((curr) => (curr === alertId ? null : curr)), 2000);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Terminal className="h-4.5 w-4.5 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Clustered Alerts & Stack Trace Inspector
            </h2>
            <p className="text-xs text-slate-400">
              Latest {alerts.length} raw alert events collapsed into this incident
            </p>
          </div>
        </div>
      </div>

      {alerts.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
          No raw alerts attached yet (incident was opened manually).
        </div>
      ) : (
        <div className="space-y-3">
          {alerts.map((alert, idx) => {
            const open = isExpanded(alert.id, idx);
            const hasMetadata =
              alert.metadata && Object.keys(alert.metadata).length > 0;

            return (
              <div
                key={alert.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => toggleExpand(alert.id, idx)}
                    className="flex min-w-0 flex-1 items-start gap-2 text-left cursor-pointer"
                  >
                    {open ? (
                      <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            SEVERITY_BADGE[alert.severity] || SEVERITY_BADGE.WARNING
                          }`}
                        >
                          {alert.severity}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {new Date(alert.createdAt).toLocaleString()}
                        </span>
                        {alert.idempotencyKey && (
                          <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                            key:{alert.idempotencyKey}
                          </span>
                        )}
                      </div>
                      <p className="break-words text-sm font-medium text-slate-200">
                        {alert.message}
                      </p>
                    </div>
                  </button>

                  {alert.stackTrace && (
                    <button
                      type="button"
                      onClick={() => copyStackTrace(alert.id, alert.stackTrace)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-slate-700 hover:text-white cursor-pointer"
                    >
                      {copiedId === alert.id ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          Copy Stack Trace
                        </>
                      )}
                    </button>
                  )}
                </div>

                {open && (
                  <div className="mt-3 space-y-2.5 pl-6">
                    {alert.stackTrace ? (
                      <pre className="overflow-x-auto rounded-lg border border-slate-800/90 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-rose-200/90">
                        {alert.stackTrace}
                      </pre>
                    ) : (
                      <p className="text-xs italic text-slate-500">
                        No stack trace attached to this event.
                      </p>
                    )}

                    {hasMetadata && (
                      <div>
                        <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-slate-500">
                          Metadata JSON
                        </p>
                        <pre className="overflow-x-auto rounded-lg border border-slate-800/90 bg-slate-950 p-2.5 font-mono text-[11px] text-sky-200/90">
                          {JSON.stringify(alert.metadata, null, 2)}
                        </pre>
                      </div>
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
