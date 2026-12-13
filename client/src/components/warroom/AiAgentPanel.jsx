import { useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  DatabaseZap,
  Fingerprint,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';

function normalizeConfidence(rawConfidence) {
  const num = Number(rawConfidence);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 1) return Math.round(num * 100);
  return Math.max(0, Math.min(100, Math.round(num)));
}

function getConfidenceClasses(pct) {
  if (pct >= 80) return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  if (pct >= 60) return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

export function AiAgentPanel({
  incident,
  liveSteps = [],
  investigating = false,
  canOperate = false,
  onRunInvestigation,
  agentActions = [],
  actionBusyId = null,
  onApproveAction,
  onRejectAction,
}) {
  const [traceExpanded, setTraceExpanded] = useState(false);

  const diagnosis = incident?.aiDiagnosis ?? incident?.ai_diagnosis ?? null;
  const signature =
    incident?.normalizedSignature ?? incident?.normalized_signature ?? null;

  const confidencePct =
    diagnosis?.confidence !== undefined ? normalizeConfidence(diagnosis.confidence) : null;
  const reasoningTrace = Array.isArray(diagnosis?.reasoningTrace)
    ? diagnosis.reasoningTrace
    : [];
  const cachePct = diagnosis?.cacheSimilarity
    ? Math.round(Number(diagnosis.cacheSimilarity) * 100)
    : null;

  return (
    <section className="rounded-xl border border-purple-500/30 bg-purple-950/20 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-purple-500/40 bg-purple-500/15 text-purple-300">
            <Bot className="h-4.5 w-4.5" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-purple-100">
              AI SRE Investigation Agent (Groq Llama 3.3 70B + Hybrid RAG)
            </h2>
            <p className="text-xs text-purple-300/75">
              Autonomous ReAct root-cause triage &amp; pgvector Semantic LLM Cache
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {investigating ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200">
              <Loader2 className="h-3 w-3 animate-spin" />
              Investigating Live...
            </span>
          ) : diagnosis?.cached ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200">
              <DatabaseZap className="h-3 w-3" />
              Semantic Cache Hit{cachePct ? ` (${cachePct}%)` : ''}
            </span>
          ) : diagnosis ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/35 bg-purple-500/15 px-2.5 py-1 text-[11px] font-medium text-purple-200">
              <Cpu className="h-3 w-3" />
              Fresh Groq Inference
              {diagnosis.durationMs ? ` (${(diagnosis.durationMs / 1000).toFixed(1)}s)` : ''}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300">
              <Sparkles className="h-3 w-3" />
              Awaiting Analysis
            </span>
          )}

          {canOperate && onRunInvestigation && (
            <button
              type="button"
              disabled={investigating}
              onClick={onRunInvestigation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/45 bg-purple-500/20 px-3 py-1.5 text-xs font-semibold text-purple-100 transition hover:bg-purple-500/30 disabled:opacity-50 cursor-pointer"
            >
              {investigating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : diagnosis ? (
                <RefreshCw className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {diagnosis ? 'Re-run Analysis' : 'Run AI Investigation'}
            </button>
          )}
        </div>
      </div>

      {/* Live ReAct Tool-Calling Stream */}
      {liveSteps.length > 0 && (investigating || !diagnosis) && (
        <div className="mt-4 rounded-lg border border-purple-500/25 bg-slate-950/90 p-3.5">
          <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-purple-300">
            <span>Live Agent Investigation Feed</span>
            <span className="font-mono text-slate-400">{liveSteps.length} event(s)</span>
          </div>
          <div className="max-h-48 space-y-2 overflow-y-auto pr-1 text-xs">
            {liveSteps.map((item, idx) => (
              <div
                key={`${item.timestamp || idx}-${item.step}-${item.status}`}
                className="flex items-start justify-between gap-2 rounded border border-slate-800/80 bg-slate-900/70 px-2.5 py-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {item.status === 'completed' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : item.status === 'error' ? (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  ) : (
                    <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                  )}
                  <span className="break-words font-mono text-[11px] text-slate-200">
                    {item.message}
                  </span>
                </div>
                {item.durationMs !== undefined && (
                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                    {item.durationMs}ms
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {!diagnosis ? (
        !investigating && (
          <div className="mt-4 space-y-3">
            <p className="text-xs leading-relaxed text-slate-300">
              Click <strong className="text-purple-200">Run AI Investigation</strong> (or ingest a
              new alert with <code className="text-purple-300">GROQ_API_KEY</code> set) to run
              our Groq Llama 3.3 70B ReAct loop across Hybrid RAG runbooks, recent deployments,
              correlated incidents, and Redis error velocity.
            </p>

            {signature && (
              <div className="rounded-lg border border-purple-500/20 bg-slate-950/80 p-3">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-purple-300/80">
                  <Fingerprint className="h-3.5 w-3.5" />
                  Normalized Crash Signature Fingerprint
                </div>
                <code className="block break-all font-mono text-xs text-emerald-300">
                  {signature}
                </code>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="mt-4 space-y-3 text-xs">
          {/* Top Metrics Row */}
          <div className="flex flex-wrap items-center gap-2">
            {confidencePct !== null && (
              <span
                className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${getConfidenceClasses(confidencePct)}`}
              >
                Confidence: {confidencePct}%
              </span>
            )}

            {diagnosis.proposedActionType && (
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 font-mono text-[11px] text-sky-200">
                <Wrench className="h-3 w-3" />
                {diagnosis.proposedActionType}
              </span>
            )}

            {diagnosis.durationMs !== undefined && (
              <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-400">
                <Clock className="h-3 w-3" />
                {diagnosis.durationMs}ms
              </span>
            )}

            {diagnosis.model && (
              <span className="rounded-md border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[11px] text-slate-400">
                {diagnosis.model}
              </span>
            )}
          </div>

          {diagnosis.rootCause && (
            <div className="rounded-lg border border-purple-500/20 bg-slate-950/75 p-3.5">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                Root Cause
              </p>
              <p className="leading-relaxed text-slate-100">{diagnosis.rootCause}</p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {diagnosis.affectedComponent && (
              <div className="rounded-lg border border-purple-500/20 bg-slate-950/75 p-3.5">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                  Affected Component
                </p>
                <p className="font-mono text-slate-200">{diagnosis.affectedComponent}</p>
              </div>
            )}

            {(diagnosis.recommendedAction ||
              diagnosis.suggestedFix ||
              diagnosis.remediation) && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-950/20 p-3.5">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                  Recommended Remediation
                </p>
                <p className="leading-relaxed text-slate-100">
                  {diagnosis.recommendedAction ||
                    diagnosis.suggestedFix ||
                    diagnosis.remediation}
                </p>
              </div>
            )}
          </div>

          {diagnosis.evidenceSummary && (
            <div className="rounded-lg border border-purple-500/20 bg-slate-950/75 p-3.5">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-purple-300">
                Evidence Summary
              </p>
              <p className="whitespace-pre-line leading-relaxed text-slate-300">
                {diagnosis.evidenceSummary}
              </p>
            </div>
          )}

          {/* Expandable Reasoning & Tool Call Trace Accordion */}
          {reasoningTrace.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/80">
              <button
                type="button"
                onClick={() => setTraceExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-slate-200 hover:bg-slate-900/60 cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {traceExpanded ? (
                    <ChevronDown className="h-4 w-4 text-purple-400" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-purple-400" />
                  )}
                  Reasoning &amp; Tool Call Trace ({reasoningTrace.length} steps)
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {traceExpanded ? 'Hide' : 'Inspect'}
                </span>
              </button>

              {traceExpanded && (
                <div className="space-y-2 border-t border-slate-800 p-3">
                  {reasoningTrace.map((trace, idx) => (
                    <div
                      key={`${trace.step}-${trace.tool}-${idx}`}
                      className="rounded-md border border-slate-800/80 bg-slate-900/70 p-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-purple-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-purple-200">
                            #{trace.step}
                          </span>
                          <code className="font-mono text-[11px] font-semibold text-amber-300">
                            {trace.tool}
                          </code>
                        </div>
                        {trace.durationMs !== undefined && (
                          <span className="font-mono text-[10px] text-slate-400">
                            {trace.durationMs}ms
                          </span>
                        )}
                      </div>

                      {trace.args && Object.keys(trace.args).length > 0 && (
                        <pre className="mt-1.5 overflow-x-auto rounded bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400">
                          args: {JSON.stringify(trace.args)}
                        </pre>
                      )}

                      {trace.summary && (
                        <p className="mt-1.5 text-[11px] text-slate-200">{trace.summary}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Human-in-the-Loop (HITL) Remediation Proposals */}
      {agentActions.length > 0 && (
        <div className="mt-4 space-y-2.5 border-t border-purple-500/20 pt-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              <ShieldAlert className="h-3.5 w-3.5" />
              Human-in-the-Loop Remediation Approvals ({agentActions.length})
            </span>
          </div>

          {agentActions.map((action) => {
            const isPending = action.status === 'PENDING_APPROVAL';
            const isExecuted = action.status === 'EXECUTED' || action.status === 'APPROVED';
            const isBusy = actionBusyId === action.id;
            const receipt = action.payload?.executionReceipt;

            return (
              <div
                key={action.id}
                className={`rounded-lg border p-3.5 ${
                  isPending
                    ? 'border-amber-500/45 bg-amber-950/20'
                    : isExecuted
                      ? 'border-emerald-500/35 bg-emerald-950/15'
                      : 'border-rose-500/30 bg-rose-950/15'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-sky-500/35 bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-200">
                        {action.actionType}
                      </span>
                      <span className="font-mono text-xs text-slate-200">
                        {action.target}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          isPending
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                            : isExecuted
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                              : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {action.status}
                      </span>
                    </div>

                    <p className="text-xs leading-relaxed text-slate-300">
                      {action.reason}
                    </p>

                    {!isPending && (
                      <div className="pt-1 text-[11px] text-slate-400">
                        {isExecuted ? (
                          <span className="inline-flex items-center gap-1 text-emerald-300">
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Executed by {action.approvedByName || 'Responder'}
                            {action.executedAt
                              ? ` • ${new Date(action.executedAt).toLocaleString()}`
                              : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-rose-300">
                            <XCircle className="h-3.5 w-3.5" />
                            Rejected by {action.approvedByName || 'Responder'}
                          </span>
                        )}
                      </div>
                    )}

                    {receipt?.message && (
                      <p className="mt-1 rounded border border-emerald-500/20 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px] text-emerald-200">
                        {receipt.message}
                      </p>
                    )}
                  </div>

                  {isPending && canOperate && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onApproveAction?.(action.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        )}
                        Approve &amp; Execute
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onRejectAction?.(action.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
