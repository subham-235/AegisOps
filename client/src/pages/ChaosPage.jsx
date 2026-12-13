import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Database,
  DatabaseZap,
  Flame,
  HardDrive,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { Navbar } from '../components/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';

const FALLBACK_SCENARIOS = [
  {
    id: 'BAD_DEPLOY_DB_EXHAUSTION',
    title: 'Bad Deployment + DB Pool Exhaustion',
    category: 'Semantic Dedup & ReAct',
    severity: 'CRITICAL',
    alertsCount: 10,
    description:
      'Logs deployment v2.18.4-hotfix (8f3c91a) on payment-service, then fires 10 differently worded PostgreSQL connection pool crashes with stack traces.',
    layers: ['pgvector Dedup', 'LangChain ReAct', 'Deploy Correlation', 'HITL Approval'],
  },
  {
    id: 'CASCADING_GATEWAY_OUTAGE',
    title: 'Cascading Multi-Service Outage',
    category: 'Cross-Service Correlation',
    severity: 'CRITICAL',
    alertsCount: 3,
    description:
      'Simulates a 2-second failure domino chain across auth-service (Redis latency) -> payment-service (504 timeout) -> api-gateway (CircuitBreaker 502).',
    layers: ['Multi-Service Errors', 'LangChain ReAct', 'Live War Room'],
  },
  {
    id: 'RECURRING_CACHE_HIT_TEST',
    title: 'Recurring Outage — Semantic LLM Cache Proof',
    category: 'Semantic LLM Cache',
    severity: 'CRITICAL',
    alertsCount: 1,
    description:
      'Fires a ConnectionPoolExhaustedError crash on payment-service designed to trigger a sub-50ms pgvector Semantic Cache Hit when a matching prior incident exists.',
    layers: ['pgvector Cache >= 0.90', 'Zero Groq API Call', 'Redis Hit Metric'],
  },
  {
    id: 'ALERT_STORM_BURST',
    title: '25-Alert Traffic Storm & Deduplication Stress',
    category: 'Queue & Throughput',
    severity: 'WARNING',
    alertsCount: 25,
    description:
      'Blasts 25 rapid errors across order-worker and api-gateway (including 5 duplicate idempotency keys) to stress BullMQ concurrency and Noise Suppression.',
    layers: ['BullMQ Priority', 'Idempotency Guard', 'Noise Suppression KPI'],
  },
];

const EVENT_BADGE_STYLES = {
  INCIDENT_CREATED: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  INCIDENT_UPDATED: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  AI_AGENT_STEP: 'border-purple-500/40 bg-purple-500/15 text-purple-200',
  AI_DIAGNOSIS_READY: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  AGENT_ACTION_PROPOSED: 'border-sky-500/40 bg-sky-500/15 text-sky-200',
};

export function ChaosPage() {
  const { user } = useAuth();
  const { subscribe } = useSocket();
  const canOperate = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  const [telemetry, setTelemetry] = useState(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(true);
  const [triggeringId, setTriggeringId] = useState(null);
  const [lastTriggered, setLastTriggered] = useState(null);
  const [error, setError] = useState('');
  const [streamEvents, setStreamEvents] = useState([]);
  const [latestIncident, setLatestIncident] = useState(null);
  const [dlqJobs, setDlqJobs] = useState([]);
  const [loadingDlq, setLoadingDlq] = useState(false);
  const [dlqBusyId, setDlqBusyId] = useState(null);
  const [dlqFeedback, setDlqFeedback] = useState('');
  const [dlqError, setDlqError] = useState('');
  const [expandedDlqId, setExpandedDlqId] = useState(null);
  const [overrideJsonByJob, setOverrideJsonByJob] = useState({});

  const isAdmin = user?.role === 'ADMIN';

  const loadDlqJobs = useCallback(async () => {
    if (!canOperate) return;
    setLoadingDlq(true);
    try {
      const data = await apiRequest('/api/v1/dlq');
      setDlqJobs(Array.isArray(data?.jobs) ? data.jobs : []);
      setDlqError('');
    } catch (err) {
      setDlqError(err.message || 'Failed to inspect Dead-Letter Queue');
    } finally {
      setLoadingDlq(false);
    }
  }, [canOperate]);

  const loadTelemetry = useCallback(async () => {
    try {
      const data = await apiRequest('/api/v1/chaos/telemetry');
      setTelemetry(data);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load pipeline telemetry');
    } finally {
      setLoadingTelemetry(false);
    }
  }, []);

  useEffect(() => {
    loadTelemetry();
    loadDlqJobs();
    const timer = setInterval(() => {
      loadTelemetry();
      loadDlqJobs();
    }, 4_000);
    return () => clearInterval(timer);
  }, [loadTelemetry, loadDlqJobs]);

  const appendStreamEntry = useCallback((type, payload) => {
    const entry = {
      uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type,
      incidentId: payload?.incidentId || null,
      serviceName: payload?.serviceName || null,
      timestamp: payload?.timestamp || new Date().toISOString(),
      summary: buildStreamSummary(type, payload),
      badgeText: payload?.matchedVia || (payload?.aiDiagnosis?.cached ? 'CACHE_HIT' : null),
    };

    if (payload?.incidentId) {
      setLatestIncident((prev) => ({
        id: payload.incidentId,
        title: payload.title || prev?.title || payload.serviceName || 'Active Incident',
        serviceName: payload.serviceName || prev?.serviceName || '',
        status: payload.status || prev?.status || 'OPEN',
        alertCount: payload.alertCount ?? prev?.alertCount ?? null,
      }));
    }

    setStreamEvents((prev) => [entry, ...prev].slice(0, 40));
  }, []);

  useEffect(() => {
    const unsubs = [
      subscribe('incident:event', (payload) => {
        if (!payload) return;
        appendStreamEntry(payload.event || 'INCIDENT_UPDATED', payload);
        loadTelemetry();
      }),
      subscribe('AI_AGENT_STEP', (payload) => {
        if (!payload) return;
        appendStreamEntry('AI_AGENT_STEP', payload);
      }),
      subscribe('AI_DIAGNOSIS_READY', (payload) => {
        if (!payload) return;
        appendStreamEntry('AI_DIAGNOSIS_READY', payload);
        loadTelemetry();
      }),
      subscribe('AGENT_ACTION_PROPOSED', (payload) => {
        if (!payload) return;
        appendStreamEntry('AGENT_ACTION_PROPOSED', payload);
      }),
    ];
    return () => unsubs.forEach((unsub) => unsub?.());
  }, [subscribe, appendStreamEntry, loadTelemetry]);

  const handleTrigger = async (scenarioId) => {
    setTriggeringId(scenarioId);
    setError('');
    try {
      const data = await apiRequest('/api/v1/chaos/trigger', {
        method: 'POST',
        body: { scenarioId },
      });
      setLastTriggered(data);
      loadTelemetry();
    } catch (err) {
      setError(err.message || 'Failed to trigger chaos scenario');
    } finally {
      setTriggeringId(null);
    }
  };

  const handleSimulatePoison = async () => {
    setDlqBusyId('test-poison');
    setDlqError('');
    setDlqFeedback('');
    try {
      const data = await apiRequest('/api/v1/dlq/test-poison', {
        method: 'POST',
        body: {},
      });
      setDlqFeedback(
        `Injected synthetic poison job #${data.job?.id} (${data.job?.originalJobId}) into dead-letter-alerts.`
      );
      await Promise.all([loadDlqJobs(), loadTelemetry()]);
    } catch (err) {
      setDlqError(err.message || 'Failed to simulate poisoned job');
    } finally {
      setDlqBusyId(null);
    }
  };

  const handleReplayDlqJob = async (job) => {
    setDlqBusyId(job.id);
    setDlqError('');
    setDlqFeedback('');
    try {
      let overrideData;
      const rawOverride = (overrideJsonByJob[job.id] || '').trim();
      if (rawOverride) {
        try {
          overrideData = JSON.parse(rawOverride);
        } catch {
          setDlqError(`Invalid JSON repair override for DLQ job #${job.id}`);
          setDlqBusyId(null);
          return;
        }
      }

      const data = await apiRequest(`/api/v1/dlq/${encodeURIComponent(job.id)}/replay`, {
        method: 'POST',
        body: overrideData ? { overrideData } : {},
      });
      setDlqFeedback(
        `Replayed DLQ job #${job.id} back into ingest-alerts (new jobId: ${data.replayedJobId}).`
      );
      setExpandedDlqId((prev) => (prev === job.id ? null : prev));
      await Promise.all([loadDlqJobs(), loadTelemetry()]);
    } catch (err) {
      setDlqError(err.message || 'Failed to replay DLQ job');
    } finally {
      setDlqBusyId(null);
    }
  };

  const handlePurgeDlqJob = async (jobId) => {
    setDlqBusyId(jobId);
    setDlqError('');
    setDlqFeedback('');
    try {
      await apiRequest(`/api/v1/dlq/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
      });
      setDlqFeedback(`Purged DLQ job #${jobId} permanently.`);
      setExpandedDlqId((prev) => (prev === jobId ? null : prev));
      await Promise.all([loadDlqJobs(), loadTelemetry()]);
    } catch (err) {
      setDlqError(err.message || 'Failed to purge DLQ job');
    } finally {
      setDlqBusyId(null);
    }
  };

  const scenarios = telemetry?.scenarios || FALLBACK_SCENARIOS;
  const ingestWait = telemetry?.queues?.ingest?.waiting ?? 0;
  const ingestActive = telemetry?.queues?.ingest?.active ?? 0;
  const triagePending =
    (telemetry?.queues?.aiTriage?.waiting ?? 0) +
    (telemetry?.queues?.aiTriage?.active ?? 0);
  const dlqTotal = telemetry?.queues?.dlq?.total ?? 0;
  const cacheHits = telemetry?.semanticCache?.hits ?? 0;
  const cacheMisses = telemetry?.semanticCache?.misses ?? 0;
  const cacheHitRatePct = telemetry?.semanticCache?.hitRatePct ?? 0;
  const noiseSuppressionPct = telemetry?.database?.noiseSuppressionPct ?? 0;
  const totalAlertEvents = telemetry?.database?.totalAlertEvents ?? 0;
  const totalIncidents = telemetry?.database?.totalIncidents ?? 0;
  const pgPool = telemetry?.pool || { totalCount: 0, idleCount: 0, waitingCount: 0, max: 15 };
  const redisStats = telemetry?.redis || {
    usedMemoryHuman: 'N/A',
    usedMemoryPeakHuman: 'N/A',
    maxmemoryHuman: 'N/A',
  };
  const queueRows = [
    { name: 'ingest-alerts', counts: telemetry?.queues?.ingest },
    { name: 'ai-triage', counts: telemetry?.queues?.aiTriage },
    { name: 'ai-postmortem', counts: telemetry?.queues?.aiPostmortem },
    { name: 'dead-letter-alerts', counts: telemetry?.queues?.dlq },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {/* Page Header */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              Fault Injection &amp; Live Observability
            </div>
            <h1 className="mt-2.5 text-2xl font-semibold tracking-tight text-slate-100">
              Interactive Chaos Engineering Studio
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Trigger realistic production failure bursts to watch BullMQ queuing,{' '}
              <code className="text-emerald-400">pgvector</code> deduplication, LangChain ReAct
              investigation, Semantic Caching, and HITL approvals work together in real time.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              loadTelemetry();
              loadDlqJobs();
            }}
            disabled={loadingTelemetry}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingTelemetry ? 'animate-spin' : ''}`} />
            Refresh Telemetry
          </button>
        </div>

        {error && (
          <div className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {lastTriggered && (
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-4 py-3 text-sm text-emerald-200">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-emerald-400" />
              <div>
                <span className="font-semibold">{lastTriggered.scenarioId}</span> dispatched (
                {lastTriggered.alertsScheduled} alert job
                {lastTriggered.alertsScheduled === 1 ? '' : 's'}) — {lastTriggered.summary}
              </div>
            </div>
            {latestIncident && (
              <Link
                to={`/incidents/${latestIncident.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Inspect in War Room
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        )}

        {/* Top Pipeline Telemetry Strip */}
        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Ingest Queue (BullMQ)</span>
              <Layers className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-100">
                {ingestWait} / {ingestActive}
              </span>
              <span className="text-xs text-slate-400">waiting / active</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              AI triage queue: <strong className="text-purple-300">{triagePending}</strong> pending
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Dead-Letter Queue (DLQ)</span>
              <AlertOctagon
                className={`h-4 w-4 ${dlqTotal > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
              />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span
                className={`font-mono text-2xl font-bold ${
                  dlqTotal > 0 ? 'text-rose-300' : 'text-emerald-300'
                }`}
              >
                {dlqTotal}
              </span>
              <span className="text-xs text-slate-400">poisoned jobs</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              Completed ingest jobs:{' '}
              <strong className="text-slate-200">
                {telemetry?.queues?.ingest?.completed ?? 0}
              </strong>
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Semantic LLM Cache</span>
              <DatabaseZap className="h-4 w-4 text-purple-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-purple-300">
                {cacheHitRatePct}%
              </span>
              <span className="text-xs text-slate-400">cache hit rate</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              <strong className="text-emerald-300">{cacheHits}</strong> hits vs{' '}
              <strong className="text-amber-300">{cacheMisses}</strong> misses
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Noise Suppression Rate</span>
              <Sparkles className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-emerald-300">
                {noiseSuppressionPct}%
              </span>
              <span className="text-xs text-slate-400">deduplicated</span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400">
              <strong className="text-slate-200">{totalAlertEvents}</strong> raw events &rarr;{' '}
              <strong className="text-slate-200">{totalIncidents}</strong> incidents
            </p>
          </div>
        </section>

        {/* Infrastructure Health & Queue Depths */}
        <section className="mb-8 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* PostgreSQL Connection Pool & Storage */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                PostgreSQL Pool &amp; Store
              </span>
              <Database className="h-4 w-4 text-sky-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-100">
                {pgPool.totalCount} / {pgPool.max}
              </span>
              <span className="text-xs text-slate-400">connections allocated</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-300">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Idle / Waiting:{' '}
                <strong className="font-mono text-emerald-300">
                  {pgPool.idleCount} / {pgPool.waitingCount}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Stored Alerts:{' '}
                <strong className="font-mono text-slate-100">
                  {telemetry?.database?.storedAlerts ?? 0}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Runbook Chunks:{' '}
                <strong className="font-mono text-slate-100">
                  {telemetry?.database?.totalRunbookChunks ?? 0}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Pending HITL:{' '}
                <strong className="font-mono text-amber-300">
                  {telemetry?.database?.pendingAgentActions ?? 0}
                </strong>
              </div>
            </div>
          </div>

          {/* Redis Cloud Memory & Keyspace Stats */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Redis Cloud Memory
              </span>
              <HardDrive className="h-4 w-4 text-rose-400" />
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-bold text-slate-100">
                {redisStats.usedMemoryHuman}
              </span>
              <span className="text-xs text-slate-400">
                used (cap: {redisStats.maxmemoryHuman})
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] text-slate-300">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Peak Memory:{' '}
                <strong className="font-mono text-slate-100">
                  {redisStats.usedMemoryPeakHuman}
                </strong>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                Cache Ratio:{' '}
                <strong className="font-mono text-purple-300">{cacheHitRatePct}%</strong>
              </div>
              <div className="col-span-2 rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-slate-400">
                Prefix Isolation: <code className="text-emerald-300">aegisops:*</code> (shared
                Redis safe)
              </div>
            </div>
          </div>

          {/* BullMQ Queue Depths Matrix */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                BullMQ Queue Depths
              </span>
              <Cpu className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="mt-3 space-y-2 text-xs">
              {queueRows.map((q) => (
                <div
                  key={q.name}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5"
                >
                  <code className="text-[11px] text-slate-200">{q.name}</code>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-sky-300" title="Waiting">
                      W:{q.counts?.waiting ?? 0}
                    </span>
                    <span className="text-amber-300" title="Active">
                      A:{q.counts?.active ?? 0}
                    </span>
                    <span className="text-emerald-300" title="Completed">
                      C:{q.counts?.completed ?? 0}
                    </span>
                    <span className="text-rose-300" title="Failed">
                      F:{q.counts?.failed ?? 0}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Dead-Letter Queue (DLQ) Inspector & Replay Studio */}
        <section className="mb-8 rounded-xl border border-slate-800 bg-slate-900/90 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertOctagon
                className={`h-5 w-5 ${dlqJobs.length > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
              />
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-slate-100">
                    Dead-Letter Queue (DLQ) Inspector &amp; Replay
                  </h2>
                  <span
                    className={`rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                      dlqJobs.length > 0
                        ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                        : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                    }`}
                  >
                    {dlqJobs.length} job{dlqJobs.length === 1 ? '' : 's'}
                  </span>
                </div>
                <p className="text-xs text-slate-400">
                  Inspect failed alerts after max retries, optionally patch malformed JSON fields,
                  and replay safely back into <code className="text-sky-300">ingest-alerts</code>.
                </p>
              </div>
            </div>

            {canOperate && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadDlqJobs}
                  disabled={loadingDlq}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingDlq ? 'animate-spin' : ''}`} />
                  Refresh DLQ
                </button>
                <button
                  type="button"
                  onClick={handleSimulatePoison}
                  disabled={dlqBusyId === 'test-poison'}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:opacity-50 cursor-pointer"
                >
                  {dlqBusyId === 'test-poison' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <AlertOctagon className="h-3.5 w-3.5" />
                  )}
                  Simulate Poisoned Job
                </button>
              </div>
            )}
          </div>

          {dlqError && (
            <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              {dlqError}
            </div>
          )}

          {dlqFeedback && (
            <div className="mb-4 rounded-lg border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-200">
              {dlqFeedback}
            </div>
          )}

          {!canOperate ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
              DLQ inspection and replay require <strong>ADMIN</strong> or{' '}
              <strong>RESPONDER</strong> privileges.
            </div>
          ) : dlqJobs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              Zero poisoned jobs in <code className="text-slate-300">dead-letter-alerts</code>.
              Click <strong>Simulate Poisoned Job</strong> above to test failure recovery and
              one-click replay.
            </div>
          ) : (
            <div className="space-y-3">
              {dlqJobs.map((job) => {
                const isExpanded = expandedDlqId === job.id;
                const isBusy = dlqBusyId === job.id;
                return (
                  <div
                    key={job.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/75 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-300">
                            DLQ #{job.id}
                          </span>
                          {job.originalJobId && (
                            <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                              orig: {job.originalJobId}
                            </span>
                          )}
                          <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] text-sky-300">
                            {job.data?.service || 'unknown-service'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-400">
                            attempts: {job.attemptsMade} &middot;{' '}
                            {job.failedAt ? new Date(job.failedAt).toLocaleString() : 'n/a'}
                          </span>
                        </div>

                        <p className="mt-2 font-mono text-xs text-rose-200">{job.failedReason}</p>
                        {job.data?.message && (
                          <p className="mt-1 truncate text-xs text-slate-400">{job.data.message}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedDlqId((prev) => (prev === job.id ? null : job.id))
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                          Payload
                        </button>

                        <button
                          type="button"
                          onClick={() => handleReplayDlqJob(job)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          Replay to Ingest Queue
                        </button>

                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handlePurgeDlqJob(job.id)}
                            disabled={isBusy}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Purge
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 space-y-3 border-t border-slate-800 pt-3">
                        <div>
                          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            Stored Alert Payload (JSON)
                          </p>
                          <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
                            {JSON.stringify(job.data, null, 2)}
                          </pre>
                        </div>

                        <div>
                          <label
                            htmlFor={`override-${job.id}`}
                            className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-slate-500"
                          >
                            Optional JSON Repair Override (merged on Replay)
                          </label>
                          <textarea
                            id={`override-${job.id}`}
                            rows={2}
                            placeholder='e.g. {"service": "payment-service", "severity": "CRITICAL"}'
                            value={overrideJsonByJob[job.id] || ''}
                            onChange={(e) =>
                              setOverrideJsonByJob((prev) => ({
                                ...prev,
                                [job.id]: e.target.value,
                              }))
                            }
                            className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 4 Interactive Chaos Scenarios */}
        <section className="mb-8 grid grid-cols-1 gap-5 md:grid-cols-2">
          {scenarios.map((scenario) => {
            const isTriggering = triggeringId === scenario.id;
            const isCritical = scenario.severity === 'CRITICAL';
            return (
              <div
                key={scenario.id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/90 p-5 transition hover:border-slate-700"
              >
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                          isCritical
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {scenario.severity}
                      </span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] text-slate-300">
                        {scenario.category}
                      </span>
                    </div>

                    <span className="font-mono text-xs text-slate-400">
                      {scenario.alertsCount}{' '}
                      {scenario.alertsCount === 1 ? 'alert' : 'alerts'}
                    </span>
                  </div>

                  <h2 className="text-base font-semibold text-slate-100">
                    {scenario.title}
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    {scenario.description}
                  </p>

                  <div className="mt-4">
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Pipeline Layers Exercised
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {scenario.layers.map((layer) => (
                        <span
                          key={layer}
                          className="rounded-md border border-purple-500/25 bg-purple-500/10 px-2 py-0.5 text-[11px] text-purple-200"
                        >
                          {layer}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-slate-800/80 pt-4">
                  <code className="text-[11px] text-slate-500">{scenario.id}</code>

                  {canOperate ? (
                    <button
                      type="button"
                      disabled={Boolean(triggeringId)}
                      onClick={() => handleTrigger(scenario.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                    >
                      {isTriggering ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Injecting Faults...
                        </>
                      ) : (
                        <>
                          <Zap className="h-3.5 w-3.5" />
                          Trigger Outage
                        </>
                      )}
                    </button>
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      ADMIN / RESPONDER only
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </section>

        {/* Bottom Live Chaos Execution Stream */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Activity className="h-5 w-5 text-emerald-400" />
              <div>
                <h2 className="text-base font-semibold text-slate-100">
                  Live Chaos Execution Stream
                </h2>
                <p className="text-xs text-slate-400">
                  Real-time Socket.io feed from worker ingestion, semantic deduplication, LangChain
                  tool calls, and HITL proposals
                </p>
              </div>
            </div>

            {latestIncident && (
              <Link
                to={`/incidents/${latestIncident.id}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Inspect in War Room
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>

          {streamEvents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-10 text-center text-xs text-slate-500">
              Trigger any scenario above to watch real-time deduplication, AI investigation steps,
              and remediation proposals stream here.
            </div>
          ) : (
            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
              {streamEvents.map((ev) => (
                <div
                  key={ev.uid}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/75 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        EVENT_BADGE_STYLES[ev.type] ||
                        'border-slate-700 bg-slate-900 text-slate-300'
                      }`}
                    >
                      {ev.type}
                    </span>

                    {ev.badgeText && (
                      <span className="shrink-0 rounded border border-purple-500/30 bg-purple-500/10 px-1.5 py-0.5 font-mono text-[10px] text-purple-200">
                        {ev.badgeText}
                      </span>
                    )}

                    <span className="truncate font-mono text-slate-200">{ev.summary}</span>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="font-mono text-[11px] text-slate-500">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                    {ev.incidentId && (
                      <Link
                        to={`/incidents/${ev.incidentId}`}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400 hover:text-emerald-300"
                      >
                        <Bot className="h-3 w-3" />
                        War Room &rarr;
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function buildStreamSummary(type, payload) {
  if (type === 'AI_AGENT_STEP') {
    return payload.message || `${payload.tool || 'agent'}: ${payload.status}`;
  }
  if (type === 'AI_DIAGNOSIS_READY') {
    const conf = payload.aiDiagnosis?.confidence;
    const cachedLabel = payload.aiDiagnosis?.cached ? ' [Semantic Cache Hit]' : '';
    return `Diagnosis ready${cachedLabel} (${conf ?? '?'}% confidence) -> status ${payload.status}`;
  }
  if (type === 'AGENT_ACTION_PROPOSED') {
    return `HITL approval requested: ${payload.action?.actionType} on ${payload.action?.target}`;
  }
  const count = payload.alertCount !== undefined ? ` (${payload.alertCount} grouped)` : '';
  return `${payload.title || payload.serviceName || 'Incident'}${count}`;
}
