import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow from '@number-flow/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import {
  AlertCircle,
  BookOpen,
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
  Wrench,
  XCircle,
} from 'lucide-react';
import { AiThinkingWave } from '../ui/AiThinkingWave.jsx';
import { LivePulseBeacon } from '../ui/LivePulseBeacon.jsx';
import { SpotlightCard } from '../ui/SpotlightCard.jsx';
import { StatusBadge } from '../ui/StatusBadge.jsx';

function normalizeConfidence(rawConfidence) {
  const num = Number(rawConfidence);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 1) return Math.round(num * 100);
  return Math.max(0, Math.min(100, Math.round(num)));
}

function getRiskLabel(actionType) {
  if (actionType === 'ROLLBACK_DEPLOYMENT') return { label: 'HIGH RISK', value: 'HIGH' };
  if (actionType === 'RESTART_POOL') return { label: 'MEDIUM RISK', value: 'MEDIUM' };
  return { label: 'LOW RISK', value: 'LOW' };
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
  const [stepsRef] = useAutoAnimate({ duration: 180 });
  const [actionsRef] = useAutoAnimate({ duration: 200 });

  const diagnosis = incident?.aiDiagnosis ?? incident?.ai_diagnosis ?? null;
  const signature =
    incident?.normalizedSignature ?? incident?.normalized_signature ?? null;

  const confidencePct =
    diagnosis?.confidence !== undefined ? normalizeConfidence(diagnosis.confidence) : null;
  const reasoningTrace = Array.isArray(diagnosis?.reasoningTrace)
    ? diagnosis.reasoningTrace
    : [];
  const citedRunbooks = Array.isArray(diagnosis?.citedRunbooks)
    ? diagnosis.citedRunbooks
    : Array.isArray(diagnosis?.citations)
      ? diagnosis.citations
      : [];
  const cachePct = diagnosis?.cacheSimilarity
    ? Math.round(Number(diagnosis.cacheSimilarity) * 100)
    : null;

  const confidenceBarColor =
    confidencePct >= 80
      ? 'bg-emerald-500'
      : confidencePct >= 60
        ? 'bg-amber-500'
        : 'bg-rose-500';

  return (
    <SpotlightCard className="border-l-2 border-l-indigo-500 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#27272a] pb-3">
        <div className="flex items-center gap-2">
          <Bot className="h-4 w-4 shrink-0 text-indigo-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              AI SRE Root-Cause Analysis (Groq Llama 3.3 70B + Hybrid RAG)
            </h2>
            <p className="font-mono-tabular text-[11px] text-zinc-400">
              Autonomous ReAct loop &amp; pgvector Semantic LLM Cache
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {investigating ? (
            <LivePulseBeacon color="amber" label="INVESTIGATING" />
          ) : diagnosis?.cached ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono-tabular text-[11px] font-medium text-emerald-300">
              <DatabaseZap className="h-3 w-3" />
              Cache Hit{cachePct ? ` (${cachePct}%)` : ''}
            </span>
          ) : diagnosis ? (
            <span className="inline-flex items-center gap-1.5 rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[11px] font-medium text-indigo-300">
              <Cpu className="h-3 w-3" />
              Fresh Groq Inference
              {diagnosis.durationMs ? ` (${(diagnosis.durationMs / 1000).toFixed(1)}s)` : ''}
            </span>
          ) : (
            <span className="rounded border border-[#27272a] bg-[#18181b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-400">
              Awaiting Analysis
            </span>
          )}

          {canOperate && onRunInvestigation && (
            <motion.button
              type="button"
              disabled={investigating}
              whileTap={{ scale: 0.97 }}
              onClick={onRunInvestigation}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/25 disabled:opacity-50 cursor-pointer"
            >
              {investigating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : diagnosis ? (
                <RefreshCw className="h-3.5 w-3.5" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              {diagnosis ? 'Re-run Analysis' : 'Run AI Investigation'}
            </motion.button>
          )}
        </div>
      </div>

      {/* Live ReAct Wave + Step Stream */}
      {investigating && (
        <div className="mt-3">
          <AiThinkingWave label="Groq ReAct agent querying Hybrid RAG, deployments & Redis velocity..." />
        </div>
      )}

      {liveSteps.length > 0 && (investigating || !diagnosis) && (
        <div className="mt-3 rounded-md border border-indigo-500/30 bg-[#09090b] p-3">
          <div className="mb-2 flex items-center justify-between font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
            <span>Live Agent Tool Stream</span>
            <span className="text-zinc-400">{liveSteps.length} steps</span>
          </div>
          <div ref={stepsRef} className="max-h-44 space-y-1.5 overflow-y-auto pr-1 text-xs">
            {liveSteps.map((item, idx) => (
              <div
                key={`${item.timestamp || idx}-${item.step}-${item.status}`}
                className="flex items-start justify-between gap-2 rounded border border-[#27272a] bg-[#111113] px-2.5 py-1.5"
              >
                <div className="flex min-w-0 items-start gap-2">
                  {item.status === 'completed' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : item.status === 'error' ? (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  ) : (
                    <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-amber-400" />
                  )}
                  <span className="break-words font-mono-tabular text-[11px] text-zinc-200">
                    {item.message}
                  </span>
                </div>
                {item.durationMs !== undefined && (
                  <span className="shrink-0 font-mono-tabular text-[10px] text-zinc-400">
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
          <div className="mt-3.5 space-y-3">
            <p className="text-xs leading-relaxed text-zinc-300">
              Trigger <strong className="text-indigo-300">Run AI Investigation</strong> to run
              our Groq Llama 3.3 70B ReAct loop across Hybrid RAG runbooks, recent deployments,
              correlated incidents, and Redis error velocity.
            </p>

            {signature && (
              <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
                <div className="mb-1 flex items-center gap-1.5 font-mono-tabular text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  <Fingerprint className="h-3.5 w-3.5 text-indigo-400" />
                  Normalized Crash Signature
                </div>
                <code className="block break-all font-mono-tabular text-xs text-emerald-400">
                  {signature}
                </code>
              </div>
            )}
          </div>
        )
      ) : (
        <div className="mt-3.5 space-y-3 text-xs">
          {/* Animated Confidence Progress Bar + Metadata Pills */}
          <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {confidencePct !== null && (
                  <span className="font-mono-tabular text-xs font-semibold text-zinc-100">
                    Confidence:{' '}
                    <span className="text-emerald-400">
                      <NumberFlow value={confidencePct} suffix="%" />
                    </span>
                  </span>
                )}

                {diagnosis.proposedActionType && (
                  <span className="inline-flex items-center gap-1 rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] text-indigo-300">
                    <Wrench className="h-3 w-3" />
                    {diagnosis.proposedActionType}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono-tabular text-[10px] text-zinc-400">
                {diagnosis.durationMs !== undefined && (
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    {diagnosis.durationMs}ms
                  </span>
                )}
                {diagnosis.model && (
                  <span className="rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5">
                    {diagnosis.model}
                  </span>
                )}
              </div>
            </div>

            {confidencePct !== null && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#18181b]">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${confidencePct}%` }}
                  transition={{ duration: 0.55, ease: 'easeOut' }}
                  className={`h-full rounded-full ${confidenceBarColor}`}
                />
              </div>
            )}
          </div>

          {diagnosis.rootCause && (
            <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
              <p className="mb-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-indigo-400">
                Root-Cause Hypothesis
              </p>
              <p className="leading-relaxed text-zinc-100">{diagnosis.rootCause}</p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {diagnosis.affectedComponent && (
              <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
                <p className="mb-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                  Affected Component
                </p>
                <p className="font-mono-tabular text-zinc-200">{diagnosis.affectedComponent}</p>
              </div>
            )}

            {(diagnosis.recommendedAction ||
              diagnosis.suggestedFix ||
              diagnosis.remediation) && (
              <div className="rounded-md border border-emerald-500/30 bg-[#09090b] p-3">
                <p className="mb-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  Recommended Remediation
                </p>
                <p className="leading-relaxed text-zinc-100">
                  {diagnosis.recommendedAction ||
                    diagnosis.suggestedFix ||
                    diagnosis.remediation}
                </p>
              </div>
            )}
          </div>

          {diagnosis.evidenceSummary && (
            <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
              <p className="mb-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                Evidence Summary
              </p>
              <p className="whitespace-pre-line leading-relaxed text-zinc-300">
                {diagnosis.evidenceSummary}
              </p>
            </div>
          )}

          {/* Cited Runbook / Postmortem Chips */}
          {citedRunbooks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-500">
                Cited Sources:
              </span>
              {citedRunbooks.map((cite, idx) => {
                const title = typeof cite === 'string' ? cite : cite.sourceTitle || cite.title;
                const rrf = typeof cite === 'object' ? cite.rrfScore : null;
                return (
                  <Link
                    key={`${title || 'cite'}-${idx}`}
                    to="/runbooks"
                    className="inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] text-indigo-300 transition-colors hover:border-indigo-500/40 hover:text-indigo-200"
                  >
                    <BookOpen className="h-3 w-3" />
                    <span>{title}</span>
                    {rrf !== null && rrf !== undefined && (
                      <span className="text-emerald-400">(RRF {Number(rrf).toFixed(3)})</span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}

          {/* Expandable Reasoning & Tool Call Trace */}
          {reasoningTrace.length > 0 && (
            <div className="rounded-md border border-[#27272a] bg-[#09090b]">
              <button
                type="button"
                onClick={() => setTraceExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-zinc-200 transition-colors hover:bg-[#18181b] cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {traceExpanded ? (
                    <ChevronDown className="h-3.5 w-3.5 text-indigo-400" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-indigo-400" />
                  )}
                  Reasoning &amp; Tool Call Trace ({reasoningTrace.length} steps)
                </span>
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  {traceExpanded ? 'Hide' : 'Inspect'}
                </span>
              </button>

              <AnimatePresence initial={false}>
                {traceExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.18 }}
                    className="overflow-hidden border-t border-[#27272a]"
                  >
                    <div className="space-y-2 p-3">
                      {reasoningTrace.map((trace, idx) => (
                        <div
                          key={`${trace.step}-${trace.tool}-${idx}`}
                          className="rounded border border-[#27272a] bg-[#111113] p-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-indigo-300">
                                #{trace.step}
                              </span>
                              <code className="font-mono-tabular text-[11px] font-semibold text-amber-300">
                                {trace.tool}
                              </code>
                            </div>
                            {trace.durationMs !== undefined && (
                              <span className="font-mono-tabular text-[10px] text-zinc-400">
                                {trace.durationMs}ms
                              </span>
                            )}
                          </div>

                          {trace.args && Object.keys(trace.args).length > 0 && (
                            <pre className="mt-1.5 overflow-x-auto rounded border border-[#27272a] bg-[#09090b] px-2 py-1 font-mono-tabular text-[10px] text-zinc-400">
                              args: {JSON.stringify(trace.args)}
                            </pre>
                          )}

                          {trace.summary && (
                            <p className="mt-1.5 text-[11px] text-zinc-300">{trace.summary}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      )}

      {/* Human-in-the-Loop (HITL) Remediation Bar */}
      {agentActions.length > 0 && (
        <div className="mt-4 space-y-2.5 border-t border-[#27272a] pt-3.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-amber-400">
              <ShieldAlert className="h-3.5 w-3.5" />
              Human-in-the-Loop Remediation Approvals ({agentActions.length})
            </span>
          </div>

          <div ref={actionsRef} className="space-y-2">
            {agentActions.map((action) => {
              const isPending = action.status === 'PENDING_APPROVAL';
              const isExecuted = action.status === 'EXECUTED' || action.status === 'APPROVED';
              const isBusy = actionBusyId === action.id;
              const receipt = action.payload?.executionReceipt;
              const risk = getRiskLabel(action.actionType);

              return (
                <div
                  key={action.id}
                  className={`rounded-md border p-3 ${
                    isPending
                      ? 'border-amber-500/40 bg-[#09090b]'
                      : isExecuted
                        ? 'border-emerald-500/35 bg-[#09090b]'
                        : 'border-rose-500/35 bg-[#09090b]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-indigo-300">
                          {action.actionType}
                        </span>
                        <span className="font-mono-tabular text-xs text-zinc-200">
                          {action.target}
                        </span>
                        <StatusBadge value={risk.value} />
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                            isPending
                              ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                              : isExecuted
                                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                                : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
                          }`}
                        >
                          {action.status}
                        </span>
                      </div>

                      <p className="text-xs leading-relaxed text-zinc-300">{action.reason}</p>

                      {!isPending && (
                        <div className="pt-0.5 text-[11px] text-zinc-400">
                          {isExecuted ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              Executed by {action.approvedByName || 'Responder'}
                              {action.executedAt
                                ? ` · ${new Date(action.executedAt).toLocaleString()}`
                                : ''}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-rose-400">
                              <XCircle className="h-3.5 w-3.5" />
                              Rejected by {action.approvedByName || 'Responder'}
                            </span>
                          )}
                        </div>
                      )}

                      {receipt?.message && (
                        <p className="mt-1 rounded border border-emerald-500/25 bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-emerald-300">
                          {receipt.message}
                        </p>
                      )}
                    </div>

                    {isPending && (
                      <div
                        className="flex shrink-0 items-center gap-2"
                        title={
                          canOperate
                            ? 'Approve or reject remediation'
                            : 'Requires ADMIN or RESPONDER role'
                        }
                      >
                        <motion.button
                          type="button"
                          disabled={isBusy || !canOperate}
                          whileTap={canOperate ? { scale: 0.97 } : undefined}
                          onClick={() => onApproveAction?.(action.id)}
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          )}
                          Approve &amp; Execute
                        </motion.button>

                        <motion.button
                          type="button"
                          disabled={isBusy || !canOperate}
                          whileTap={canOperate ? { scale: 0.97 } : undefined}
                          onClick={() => onRejectAction?.(action.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </motion.button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </SpotlightCard>
  );
}
