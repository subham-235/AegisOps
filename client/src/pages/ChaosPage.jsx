import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { toast } from 'sonner';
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
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

const FALLBACK_SCENARIOS = [
  {
    id: 'BAD_DEPLOY_DB_EXHAUSTION',
    title: 'DB Pool Exhaustion + Bad Deployment',
    category: 'Semantic Dedup & ReAct',
    severity: 'CRITICAL',
    alertsCount: 10,
    description:
      'Logs deployment v2.18.4-hotfix (8f3c91a) on payment-service, then fires 10 differently worded PostgreSQL connection pool crashes.',
    layers: ['pgvector Dedup', 'LangChain ReAct', 'Deploy Correlation', 'HITL Approval'],
  },
  {
    id: 'CASCADING_GATEWAY_OUTAGE',
    title: 'Upstream 503 / Cascading Gateway Outage',
    category: 'Cross-Service Correlation',
    severity: 'CRITICAL',
    alertsCount: 3,
    description:
      'Simulates a 2-second domino chain across auth-service (Redis latency) -> payment-service (504 timeout) -> api-gateway (CircuitBreaker 502).',
    layers: ['Multi-Service Errors', 'LangChain ReAct', 'Live War Room'],
  },
  {
    id: 'RECURRING_CACHE_HIT_TEST',
    title: 'Recurring Outage — Semantic LLM Cache',
    category: 'Semantic LLM Cache',
    severity: 'CRITICAL',
    alertsCount: 1,
    description:
      'Fires a ConnectionPoolExhaustedError crash designed to trigger a sub-50ms pgvector Semantic Cache Hit when a matching prior incident exists.',
    layers: ['pgvector Cache >= 0.90', 'Zero Groq Call', 'Redis Hit Metric'],
  },
  {
    id: 'ALERT_STORM_BURST',
    title: '25-Alert Burst & Idempotency Storm',
    category: 'Queue & Throughput',
    severity: 'WARNING',
    alertsCount: 25,
    description:
      'Blasts 25 rapid errors across order-worker and api-gateway (including duplicate idempotency keys) to stress BullMQ concurrency & dedup.',
    layers: ['BullMQ Priority', 'Idempotency Guard', 'Noise Suppression'],
  },
];

const EVENT_BADGE_STYLES = {
  INCIDENT_CREATED: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  INCIDENT_UPDATED: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  AI_AGENT_STEP: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300',
  AI_DIAGNOSIS_READY: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  AGENT_ACTION_PROPOSED: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  HTTP_202_ACCEPTED: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
};

export function ChaosPage() {
  const { user } = useAuth();
  const { subscribe } = useSocket();
  const canOperate = user?.role === 'ADMIN' || user?.role === 'RESPONDER';
  const isAdmin = user?.role === 'ADMIN';

  const { rootRef, scrollToSection } = useGsapScrollChoreography();
  const chaosMedia = resolveMediaSlot({
    videoStem: 'chaos-storm',
    imageStem: 'chaos-fault-storm',
    fallbackImage: '/landing-media/chaos-fault-storm.jpg',
  });

  const [dlqRef] = useAutoAnimate({ duration: 180 });
  const [streamRef] = useAutoAnimate({ duration: 160 });

  const [telemetry, setTelemetry] = useState(null);
  const [loadingTelemetry, setLoadingTelemetry] = useState(true);
  const [triggeringId, setTriggeringId] = useState(null);
  const [shockwaveId, setShockwaveId] = useState(null);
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
    setShockwaveId(scenarioId);
    setTimeout(() => setShockwaveId((prev) => (prev === scenarioId ? null : prev)), 700);
    setError('');
    try {
      const data = await apiRequest('/api/v1/chaos/trigger', {
        method: 'POST',
        body: { scenarioId },
      });
      setLastTriggered(data);
      appendStreamEntry('HTTP_202_ACCEPTED', {
        summaryOverride: `POST /api/v1/chaos/trigger -> 202 Accepted (${scenarioId}, ${data.alertsScheduled} jobs queued)`,
      });
      toast.success(`${scenarioId} accepted (202): ${data.alertsScheduled} jobs queued`);
      loadTelemetry();
    } catch (err) {
      const msg = err.message || 'Failed to trigger chaos scenario';
      setError(msg);
      toast.error(msg);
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
      toast.info('Injected synthetic poison job into DLQ');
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
      toast.success(`Replayed DLQ job #${job.id}`);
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
      toast.success(`Purged DLQ job #${jobId}`);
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
    <div ref={rootRef} className="overflow-x-clip">
      {/* Hero Chaos Simulator Banner (.bg-dot-grid) */}
      <section className="bg-dot-grid border-b border-[#27272a]">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="gsap-hero-item inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="amber" label="CONTROLLED FAULT INJECTION" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-amber-300">
                  BULLMQ + PGVECTOR OBSERVABILITY
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Chaos Engineering Simulator &amp; DLQ Studio
                </h1>
                <p className="gsap-hero-item mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Trigger realistic crash storms to watch <code className="text-zinc-200">202 Accepted</code>{' '}
                  ingestion, <code className="font-mono-tabular text-emerald-400">pgvector</code>{' '}
                  deduplication, LangChain ReAct triage, and poisoned-job replay live.
                </p>
              </div>

              <div className="gsap-hero-item flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('#chaos-scenarios')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Scenarios
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#chaos-stream')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Execution Stream
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#chaos-infra')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Infra Health
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#chaos-dlq')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  DLQ Studio ({dlqJobs.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    loadTelemetry();
                    loadDlqJobs();
                  }}
                  disabled={loadingTelemetry}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 font-mono-tabular text-[11px] font-medium text-amber-300 transition-colors hover:bg-amber-500/20 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingTelemetry ? 'animate-spin' : ''}`} />
                  Refresh Telemetry
                </button>
              </div>
            </div>

            <div className="gsap-hero-item lg:col-span-5">
              <ObsidianMediaFrame
                media={chaosMedia}
                chromeLabel={
                  chaosMedia.hasVideo
                    ? 'chaos // chaos-storm.mp4'
                    : 'chaos // queue-dampener-topology'
                }
                badgeSlot={
                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-amber-300">
                    <Flame className="h-3 w-3" />
                    CHAOS LAB
                  </span>
                }
                alt="Fault-injection shockwaves dampened cleanly through queue buffer"
                footerStats={[
                  {
                    label: 'QUEUE WAIT/ACT',
                    value: `${ingestWait} / ${ingestActive}`,
                    accent: 'text-zinc-200',
                  },
                  {
                    label: 'CACHE HIT',
                    value: `${cacheHitRatePct}%`,
                    accent: 'text-indigo-400',
                  },
                  {
                    label: 'POISONED DLQ',
                    value: dlqTotal,
                    accent: dlqTotal > 0 ? 'text-rose-400' : 'text-emerald-400',
                  },
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-5 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {lastTriggered && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-zinc-100">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <div>
                <span className="font-mono-tabular font-semibold text-emerald-300">
                  {lastTriggered.scenarioId}
                </span>{' '}
                dispatched ({lastTriggered.alertsScheduled} jobs) &mdash; {lastTriggered.summary}
              </div>
            </div>
            {latestIncident && (
              <Link
                to={`/incidents/${latestIncident.id}`}
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-2.5 py-1 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Inspect War Room
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        )}

        {/* Telemetry KPI Strip */}
        <NumberFlowGroup>
          <section className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SpotlightCard className="gsap-batch-card p-4">
            <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
              <span>Ingest Queue</span>
              <Layers className="h-3.5 w-3.5 text-zinc-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2 font-mono-tabular text-2xl font-semibold text-zinc-100">
              <span>
                <NumberFlow value={ingestWait} /> / <NumberFlow value={ingestActive} />
              </span>
              <span className="text-xs font-normal text-zinc-500">wait / active</span>
            </div>
            <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
              AI triage pending: <strong className="text-indigo-300">{triagePending}</strong>
            </p>
          </SpotlightCard>

          <SpotlightCard className="gsap-batch-card p-4">
            <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
              <span>Dead-Letter Queue</span>
              <AlertOctagon
                className={`h-3.5 w-3.5 ${dlqTotal > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
              />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span
                className={`font-mono-tabular text-2xl font-semibold ${
                  dlqTotal > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                <NumberFlow value={dlqTotal} />
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">poisoned jobs</span>
            </div>
            <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
              Completed:{' '}
              <strong className="text-zinc-200">
                {telemetry?.queues?.ingest?.completed ?? 0}
              </strong>
            </p>
          </SpotlightCard>

          <SpotlightCard className="gsap-batch-card p-4">
            <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
              <span>Semantic LLM Cache</span>
              <DatabaseZap className="h-3.5 w-3.5 text-indigo-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-indigo-400">
                <NumberFlow value={cacheHitRatePct} suffix="%" />
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">hit rate</span>
            </div>
            <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
              <strong className="text-emerald-400">{cacheHits}</strong> hits ·{' '}
              <strong className="text-amber-400">{cacheMisses}</strong> misses
            </p>
          </SpotlightCard>

          <SpotlightCard className="gsap-batch-card p-4">
            <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
              <span>Noise Suppression</span>
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono-tabular text-2xl font-semibold text-emerald-400">
                <NumberFlow value={noiseSuppressionPct} suffix="%" />
              </span>
              <span className="font-mono-tabular text-xs text-zinc-500">deduplicated</span>
            </div>
            <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
              <strong className="text-zinc-200">{totalAlertEvents}</strong> raw &rarr;{' '}
              <strong className="text-zinc-200">{totalIncidents}</strong> incidents
            </p>
          </SpotlightCard>
        </section>
      </NumberFlowGroup>

      {/* 2-Column Fault Injection Cards with Radial Shockwave */}
      <section
        id="chaos-scenarios"
        className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-2"
      >
        {scenarios.map((scenario) => {
          const isTriggering = triggeringId === scenario.id;
          const hasShockwave = shockwaveId === scenario.id;
          return (
            <SpotlightCard key={scenario.id} className="gsap-batch-card relative overflow-hidden p-5">
              <AnimatePresence>
                {hasShockwave && (
                  <motion.div
                    key={`wave-${scenario.id}`}
                    aria-hidden="true"
                    initial={{ scale: 0.25, opacity: 0.65 }}
                    animate={{ scale: 2.6, opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.65, ease: 'easeOut' }}
                    className="pointer-events-none absolute left-1/2 top-1/2 h-40 w-40 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-amber-400/50 bg-amber-500/10"
                  />
                )}
              </AnimatePresence>

              <div className="flex h-full flex-col justify-between">
                <div>
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={scenario.severity} />
                      <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-300">
                        {scenario.category}
                      </span>
                    </div>
                    <span className="font-mono-tabular text-[11px] text-zinc-400">
                      {scenario.alertsCount} {scenario.alertsCount === 1 ? 'alert' : 'alerts'}
                    </span>
                  </div>

                  <h2 className="text-sm font-semibold text-zinc-100">{scenario.title}</h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    {scenario.description}
                  </p>

                  <div className="mt-3.5 flex flex-wrap gap-1.5">
                    {scenario.layers.map((layer) => (
                      <span
                        key={layer}
                        className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] text-indigo-300"
                      >
                        {layer}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[#27272a] pt-3.5">
                  <code className="font-mono-tabular text-[11px] text-zinc-500">
                    {scenario.id}
                  </code>

                  {canOperate ? (
                    <motion.button
                      type="button"
                      disabled={Boolean(triggeringId)}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => handleTrigger(scenario.id)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                    >
                      {isTriggering ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Injecting...
                        </>
                      ) : (
                        <>
                          <Zap className="h-3.5 w-3.5" />
                          Trigger Outage
                        </>
                      )}
                    </motion.button>
                  ) : (
                    <span className="font-mono-tabular text-[11px] text-zinc-500">
                      ADMIN / RESPONDER only
                    </span>
                  )}
                </div>
              </div>
            </SpotlightCard>
          );
        })}
      </section>

      {/* Live Monospace 202 Accepted Ingestion & Execution Console */}
      <section
        id="chaos-stream"
        className="gsap-scrub-section mb-6 rounded-lg border border-[#27272a] bg-[#111113] p-5"
      >
        <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-emerald-400" />
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Live Ingestion &amp; Deduplication Console
                </h2>
                <LivePulseBeacon color="emerald" label="STREAM" />
              </div>
              <p className="font-mono-tabular text-[11px] text-zinc-400">
                Real-time 202 Accepted telemetry, semantic dedup, LangChain tools &amp; HITL events
              </p>
            </div>
          </div>

          {latestIncident && (
            <Link
              to={`/incidents/${latestIncident.id}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Inspect in War Room
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>

        {streamEvents.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#27272a] bg-[#09090b] p-8 text-center font-mono-tabular text-xs text-zinc-500">
            Trigger any fault-injection module above to watch 202 Accepted dispatches, semantic
            dedup merges, and agent tool steps stream here.
          </div>
        ) : (
          <div
            ref={streamRef}
            className="max-h-72 space-y-1.5 overflow-y-auto rounded-md border border-[#27272a] bg-[#09090b] p-2.5"
          >
            {streamEvents.map((ev) => (
              <div
                key={ev.uid}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-[#27272a] bg-[#111113] px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                      EVENT_BADGE_STYLES[ev.type] ||
                      'border-[#27272a] bg-[#18181b] text-zinc-300'
                    }`}
                  >
                    {ev.type}
                  </span>

                  {ev.badgeText && (
                    <span className="shrink-0 rounded border border-indigo-500/35 bg-indigo-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] text-indigo-300">
                      {ev.badgeText}
                    </span>
                  )}

                  <span className="truncate font-mono-tabular text-zinc-200">{ev.summary}</span>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span className="font-mono-tabular text-[11px] text-zinc-500">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                  {ev.incidentId && (
                    <Link
                      to={`/incidents/${ev.incidentId}`}
                      className="inline-flex items-center gap-1 font-mono-tabular text-[11px] font-semibold text-emerald-400 hover:text-emerald-300"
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

      {/* Infrastructure Health Matrix */}
      <section
        id="chaos-infra"
        className="gsap-scrub-section mb-6 grid grid-cols-1 gap-3 lg:grid-cols-3"
      >
        <div className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              PostgreSQL Pool &amp; Store
            </span>
            <Database className="h-3.5 w-3.5 text-zinc-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-mono-tabular text-xl font-semibold text-zinc-100">
              {pgPool.totalCount} / {pgPool.max}
            </span>
            <span className="font-mono-tabular text-[11px] text-zinc-500">connections</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 font-mono-tabular text-[11px] text-zinc-300">
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Idle / Wait:{' '}
              <strong className="text-emerald-400">
                {pgPool.idleCount} / {pgPool.waitingCount}
              </strong>
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Alerts:{' '}
              <strong className="text-zinc-100">
                {telemetry?.database?.storedAlerts ?? 0}
              </strong>
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Chunks:{' '}
              <strong className="text-zinc-100">
                {telemetry?.database?.totalRunbookChunks ?? 0}
              </strong>
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Pending HITL:{' '}
              <strong className="text-amber-400">
                {telemetry?.database?.pendingAgentActions ?? 0}
              </strong>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Redis Cloud Memory
            </span>
            <HardDrive className="h-3.5 w-3.5 text-rose-400" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2">
            <span className="font-mono-tabular text-xl font-semibold text-zinc-100">
              {redisStats.usedMemoryHuman}
            </span>
            <span className="font-mono-tabular text-[11px] text-zinc-500">
              cap: {redisStats.maxmemoryHuman}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 font-mono-tabular text-[11px] text-zinc-300">
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Peak: <strong className="text-zinc-100">{redisStats.usedMemoryPeakHuman}</strong>
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
              Cache Ratio: <strong className="text-indigo-400">{cacheHitRatePct}%</strong>
            </div>
            <div className="col-span-2 rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5 text-zinc-400">
              Prefix Isolation: <code className="text-emerald-400">aegisops:*</code>
            </div>
          </div>
        </div>

        <div className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              BullMQ Queue Depths
            </span>
            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-2.5 space-y-1.5 text-xs">
            {queueRows.map((q) => (
              <div
                key={q.name}
                className="flex items-center justify-between rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5"
              >
                <code className="font-mono-tabular text-[11px] text-zinc-200">{q.name}</code>
                <div className="flex items-center gap-2 font-mono-tabular text-[11px]">
                  <span className="text-zinc-300">W:{q.counts?.waiting ?? 0}</span>
                  <span className="text-amber-400">A:{q.counts?.active ?? 0}</span>
                  <span className="text-emerald-400">C:{q.counts?.completed ?? 0}</span>
                  <span className="text-rose-400">F:{q.counts?.failed ?? 0}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Dead-Letter Queue (DLQ) Inspector & Replay Studio */}
      <section
        id="chaos-dlq"
        className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertOctagon
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                dlqJobs.length > 0 ? 'text-rose-400' : 'text-emerald-400'
              }`}
            />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  Dead-Letter Queue (DLQ) Inspector &amp; Replay
                </h2>
                <span
                  className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                    dlqJobs.length > 0
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                  }`}
                >
                  {dlqJobs.length} job{dlqJobs.length === 1 ? '' : 's'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                Inspect exhausted alert jobs, patch malformed JSON, and replay into{' '}
                <code className="font-mono-tabular text-zinc-200">ingest-alerts</code>.
              </p>
            </div>
          </div>

          {canOperate && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={loadDlqJobs}
                disabled={loadingDlq}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#18181b] cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingDlq ? 'animate-spin' : ''}`} />
                Refresh DLQ
              </button>
              <button
                type="button"
                onClick={handleSimulatePoison}
                disabled={dlqBusyId === 'test-poison'}
                className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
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
          <div className="mb-3 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {dlqError}
          </div>
        )}

        {dlqFeedback && (
          <div className="mb-3 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {dlqFeedback}
          </div>
        )}

        {!canOperate ? (
          <div className="rounded-md border border-dashed border-[#27272a] p-6 text-center font-mono-tabular text-xs text-zinc-500">
            DLQ inspection and replay require <strong>ADMIN</strong> or{' '}
            <strong>RESPONDER</strong> privileges.
          </div>
        ) : dlqJobs.length === 0 ? (
          <div className="rounded-md border border-dashed border-[#27272a] p-7 text-center font-mono-tabular text-xs text-zinc-500">
            Zero poisoned jobs in <code className="text-zinc-300">dead-letter-alerts</code>.
          </div>
        ) : (
          <div ref={dlqRef} className="space-y-2.5">
            {dlqJobs.map((job) => {
              const isExpanded = expandedDlqId === job.id;
              const isBusy = dlqBusyId === job.id;
              return (
                <div
                  key={job.id}
                  className="rounded-md border border-[#27272a] bg-[#09090b] p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold text-rose-300">
                          DLQ #{job.id}
                        </span>
                        {job.originalJobId && (
                          <span className="rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-300">
                            orig: {job.originalJobId}
                          </span>
                        )}
                        <span className="rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-300">
                          {job.data?.service || 'unknown-service'}
                        </span>
                        <span className="font-mono-tabular text-[11px] text-zinc-400">
                          attempts: {job.attemptsMade} ·{' '}
                          {job.failedAt ? new Date(job.failedAt).toLocaleString() : 'n/a'}
                        </span>
                      </div>

                      <p className="mt-2 font-mono-tabular text-xs text-rose-300">
                        {job.failedReason}
                      </p>
                      {job.data?.message && (
                        <p className="mt-1 truncate text-xs text-zinc-400">{job.data.message}</p>
                      )}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedDlqId((prev) => (prev === job.id ? null : job.id))
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-[#27272a] bg-[#18181b] px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-[#27272a] cursor-pointer"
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
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        Replay
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => handlePurgeDlqJob(job.id)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Purge
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-3 space-y-2.5 border-t border-[#27272a] pt-3">
                      <div>
                        <p className="mb-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                          Stored Alert Payload (JSON)
                        </p>
                        <pre className="max-h-48 overflow-auto rounded border border-[#27272a] bg-[#111113] p-3 font-mono-tabular text-[11px] text-zinc-300">
                          {JSON.stringify(job.data, null, 2)}
                        </pre>
                      </div>

                      <div>
                        <label
                          htmlFor={`override-${job.id}`}
                          className="mb-1 block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-500"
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
                          className="w-full rounded-md border border-[#27272a] bg-[#111113] px-3 py-2 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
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
      </div>
    </div>
  );
}

function buildStreamSummary(type, payload) {
  if (type === 'HTTP_202_ACCEPTED') {
    return payload.summaryOverride || 'POST /api/v1/ingest -> 202 Accepted';
  }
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
