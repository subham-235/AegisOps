import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Layers,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { AnimatedTabs } from '../components/ui/AnimatedTabs.jsx';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { TelemetryPipelineObject } from '../components/ui/TelemetryPipelineObject.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

function formatRelativeTime(isoString) {
  if (!isoString) return 'just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoString).getTime()) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function normalizeConfidence(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return null;
  if (num > 0 && num <= 1) return Math.round(num * 100);
  return Math.max(0, Math.min(100, Math.round(num)));
}

function SparklineTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const pt = payload[0].payload;
  return (
    <div className="rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-1.5 font-mono-tabular text-[11px]">
      <p className="text-zinc-400">{pt.label}</p>
      <p className="text-zinc-200">Raw alerts: {pt.alerts}</p>
      <p className="text-emerald-400">Correlated incidents: {pt.incidents}</p>
    </div>
  );
}

export function DashboardPage() {
  const { user } = useAuth();
  const { subscribe } = useSocket();
  const { rootRef, scrollToSection } = useGsapScrollChoreography();
  const [feedRef] = useAutoAnimate({ duration: 200 });

  const dashboardMedia = resolveMediaSlot({
    videoStem: 'dashboard-telemetry',
    imageStem: 'hero-warroom',
    fallbackImage: '/landing-media/hero-warroom.jpg',
  });

  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [claimingId, setClaimingId] = useState(null);
  const [pipelineOpen, setPipelineOpen] = useState(true);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [, setClockTick] = useState(0);

  const [highlighted, setHighlighted] = useState({});
  const highlightTimersRef = useRef(new Map());

  const triggerHighlight = useCallback((incidentId, kind) => {
    setHighlighted((prev) => ({ ...prev, [incidentId]: kind }));

    const existingTimer = highlightTimersRef.current.get(incidentId);
    if (existingTimer) clearTimeout(existingTimer);

    const timer = setTimeout(() => {
      setHighlighted((prev) => {
        const next = { ...prev };
        delete next[incidentId];
        return next;
      });
      highlightTimersRef.current.delete(incidentId);
    }, 2200);

    highlightTimersRef.current.set(incidentId, timer);
  }, []);

  useEffect(() => {
    const timers = highlightTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const id = setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const loadIncidents = useCallback(async () => {
    try {
      setError('');
      const data = await apiRequest('/api/v1/incidents?limit=100');
      setIncidents(data.incidents || []);
    } catch (err) {
      setError(err.message || 'Failed to load incidents');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadIncidents();
  }, [loadIncidents]);

  useEffect(() => {
    return subscribe('incident:event', (payload) => {
      if (!payload?.incidentId) return;

      setIncidents((prev) => {
        const idx = prev.findIndex((item) => item.id === payload.incidentId);
        if (idx === -1) {
          const newIncident = {
            id: payload.incidentId,
            orgId: payload.orgId,
            serviceId: payload.serviceId,
            serviceName: payload.serviceName || 'unknown-service',
            title: payload.title || 'New incident detected',
            status: payload.status || 'OPEN',
            severity: payload.severity || 'WARNING',
            assignedTo: payload.assignedTo || null,
            assignedToName: payload.assignedToName || null,
            alertCount: payload.alertCount ?? 1,
            version: payload.version ?? 1,
            aiDiagnosis: payload.aiDiagnosis ?? null,
            createdAt: payload.createdAt || payload.timestamp || new Date().toISOString(),
            updatedAt: payload.updatedAt || payload.timestamp || new Date().toISOString(),
            resolvedAt: payload.resolvedAt || null,
          };
          return [newIncident, ...prev];
        }

        const existing = prev[idx];
        const merged = {
          ...existing,
          ...(payload.serviceName ? { serviceName: payload.serviceName } : {}),
          ...(payload.title ? { title: payload.title } : {}),
          ...(payload.status ? { status: payload.status } : {}),
          ...(payload.severity ? { severity: payload.severity } : {}),
          ...(payload.alertCount !== undefined ? { alertCount: payload.alertCount } : {}),
          ...(payload.assignedTo !== undefined ? { assignedTo: payload.assignedTo } : {}),
          ...(payload.assignedToName !== undefined
            ? { assignedToName: payload.assignedToName }
            : {}),
          ...(payload.version !== undefined ? { version: payload.version } : {}),
          ...(payload.aiDiagnosis !== undefined ? { aiDiagnosis: payload.aiDiagnosis } : {}),
          ...(payload.resolvedAt !== undefined ? { resolvedAt: payload.resolvedAt } : {}),
          updatedAt: payload.updatedAt || payload.timestamp || existing.updatedAt,
        };

        const next = [...prev];
        next[idx] = merged;
        return next;
      });

      triggerHighlight(
        payload.incidentId,
        payload.event === 'INCIDENT_CREATED' ? 'created' : 'updated'
      );
    });
  }, [subscribe, triggerHighlight]);

  const handleClaim = async (incidentId) => {
    setClaimingId(incidentId);
    setError('');
    try {
      const data = await apiRequest(`/api/v1/incidents/${incidentId}/claim`, {
        method: 'POST',
      });
      const claimed = data.incident;
      setIncidents((prev) =>
        prev.map((item) => (item.id === incidentId ? { ...item, ...claimed } : item))
      );
      triggerHighlight(incidentId, 'updated');
      toast.success('Incident claimed and locked');
    } catch (err) {
      const msg = err.message || 'Unable to claim incident';
      setError(msg);
      toast.error(msg);
      if (err.status === 409) {
        loadIncidents();
      }
    } finally {
      setClaimingId(null);
    }
  };

  const kpis = useMemo(() => {
    const activeIncidents = incidents.filter((i) => i.status !== 'RESOLVED').length;
    const criticalOutages = incidents.filter(
      (i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED'
    ).length;
    const totalEvents = incidents.reduce((sum, i) => sum + (Number(i.alertCount) || 1), 0);
    const totalIncidents = incidents.length;
    const suppressionRate =
      totalEvents > 0
        ? Math.max(0, Math.round(((totalEvents - totalIncidents) / totalEvents) * 100))
        : 0;

    const durationsMs = incidents
      .map((i) => Number((i.aiDiagnosis ?? i.ai_diagnosis)?.durationMs))
      .filter((v) => Number.isFinite(v) && v > 0);
    const meanTriageSec =
      durationsMs.length > 0
        ? Number((durationsMs.reduce((a, b) => a + b, 0) / durationsMs.length / 1000).toFixed(1))
        : 0;

    return { activeIncidents, criticalOutages, suppressionRate, meanTriageSec, totalEvents };
  }, [incidents]);

  const sparklineData = useMemo(() => {
    const now = Date.now();
    const bucketCount = 12;
    const bucketMs = 15 * 60 * 1000;
    const buckets = Array.from({ length: bucketCount }, (_, idx) => {
      const endMs = now - (bucketCount - 1 - idx) * bucketMs;
      const d = new Date(endMs);
      return {
        startMs: endMs - bucketMs,
        endMs,
        label: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }),
        alerts: 0,
        incidents: 0,
      };
    });

    for (const inc of incidents) {
      const ts = new Date(inc.createdAt || inc.updatedAt).getTime();
      if (!Number.isFinite(ts)) continue;
      let target = buckets.find((b) => ts >= b.startMs && ts <= b.endMs);
      if (!target && ts < buckets[0].startMs) {
        target = buckets[0];
      }
      if (!target && ts > buckets[buckets.length - 1].endMs) {
        target = buckets[buckets.length - 1];
      }
      if (target) {
        target.incidents += 1;
        target.alerts += Number(inc.alertCount) || 1;
      }
    }
    return buckets;
  }, [incidents]);

  const statusTabs = useMemo(() => {
    const counts = {
      ALL: incidents.length,
      OPEN: incidents.filter((i) => i.status === 'OPEN').length,
      ACKNOWLEDGED: incidents.filter((i) => i.status === 'ACKNOWLEDGED').length,
      INVESTIGATING: incidents.filter((i) => i.status === 'INVESTIGATING').length,
      RESOLVED: incidents.filter((i) => i.status === 'RESOLVED').length,
    };
    return [
      { id: 'ALL', label: 'All', count: counts.ALL },
      { id: 'OPEN', label: 'Open', count: counts.OPEN },
      { id: 'ACKNOWLEDGED', label: 'Acknowledged', count: counts.ACKNOWLEDGED },
      { id: 'INVESTIGATING', label: 'Investigating', count: counts.INVESTIGATING },
      { id: 'RESOLVED', label: 'Resolved', count: counts.RESOLVED },
    ];
  }, [incidents]);

  const filteredIncidents = useMemo(() => {
    const needle = searchTerm.trim().toLowerCase();
    return incidents.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false;
      if (needle) {
        const titleMatch = item.title?.toLowerCase().includes(needle);
        const svcMatch = item.serviceName?.toLowerCase().includes(needle);
        if (!titleMatch && !svcMatch) return false;
      }
      return true;
    });
  }, [incidents, statusFilter, severityFilter, searchTerm]);

  const canClaim = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  return (
    <div ref={rootRef} className="overflow-x-clip">
      {/* Hero Telemetry Header Band (.bg-dot-grid matching Landing Page) */}
      <section className="bg-dot-grid border-b border-[#27272a]">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="gsap-hero-item inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="emerald" label="DEDUPLICATED STREAM LIVE" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  {kpis.totalEvents} EVENTS -&gt; {incidents.length} CLUSTERS
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Incidents Command Center
                </h1>
                <p className="gsap-hero-item mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Real-time BullMQ ingestion correlated with local 384d ONNX vectors and guarded
                  under PostgreSQL advisory locks.
                </p>
              </div>

              <div className="gsap-hero-item flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('#cmd-kpis')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  KPI Deck
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#cmd-burst-chart')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Burst Velocity
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#cmd-feed')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Incident Feed
                </button>
                <button
                  type="button"
                  onClick={() => setPipelineOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 font-mono-tabular text-[11px] font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 cursor-pointer"
                >
                  {pipelineOpen ? 'Hide Pipeline' : 'Show Live Pipeline'}
                  {pipelineOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div className="gsap-hero-item lg:col-span-5">
              <ObsidianMediaFrame
                media={dashboardMedia}
                chromeLabel={
                  dashboardMedia.hasVideo
                    ? 'telemetry // dashboard-telemetry.mp4'
                    : 'command // burst-collapse-topology'
                }
                badgeValue={kpis.criticalOutages > 0 ? 'CRITICAL' : 'RESOLVED'}
                alt="Matte obsidian incident collapse topology"
                footerStats={[
                  { label: 'RAW BURSTS', value: kpis.totalEvents, accent: 'text-zinc-200' },
                  {
                    label: 'SUPPRESSED',
                    value: `${kpis.suppressionRate}%`,
                    accent: 'text-emerald-400',
                  },
                  {
                    label: 'AVG TRIAGE',
                    value: `${kpis.meanTriageSec}s`,
                    accent: 'text-indigo-400',
                  },
                ]}
              />
            </div>
          </div>

          {/* Collapsible Live Telemetry Pipeline Banner */}
          <AnimatePresence initial={false}>
            {pipelineOpen && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="mt-5 overflow-hidden"
              >
                <TelemetryPipelineObject />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* 4-Column Animated KPI Strip */}
        <NumberFlowGroup>
          <section
            id="cmd-kpis"
            className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                <span>Active Incidents</span>
                <Activity className="h-3.5 w-3.5 text-amber-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-zinc-100">
                <NumberFlow value={kpis.activeIncidents} />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">Unresolved operational incidents</p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                <span>Critical Severity</span>
                <AlertOctagon className="h-3.5 w-3.5 text-rose-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-rose-400">
                <NumberFlow value={kpis.criticalOutages} />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">Active CRITICAL outages</p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                <span>Noise Suppressed</span>
                <Layers className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-emerald-400">
                <NumberFlow value={kpis.suppressionRate} suffix="%" />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">
                {kpis.totalEvents} alerts collapsed automatically
              </p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                <span>Mean Triage Latency</span>
                <Clock className="h-3.5 w-3.5 text-indigo-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-indigo-400">
                <NumberFlow
                  value={kpis.meanTriageSec}
                  format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                  suffix="s"
                />
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">Avg AI ReAct diagnosis duration</p>
            </SpotlightCard>
          </section>
        </NumberFlowGroup>

        {/* Alert Burst vs Correlated Incidents Sparkline */}
        <section
          id="cmd-burst-chart"
          className="gsap-scrub-section mb-5 rounded-lg border border-[#27272a] bg-[#111113] p-4"
        >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-200">
            Alert Burst vs. Correlated Incidents
          </span>
          <div className="flex items-center gap-4 font-mono-tabular text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-zinc-400" />
              Raw Alerts
            </span>
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              Correlated Incidents
            </span>
          </div>
        </div>
        <div className="h-[110px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={sparklineData} margin={{ top: 6, right: 6, left: -24, bottom: 0 }}>
              <defs>
                <linearGradient id="rawAlertsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#a1a1aa" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#a1a1aa" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="corrIncidentsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              <XAxis
                dataKey="label"
                stroke="#71717a"
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                allowDecimals={false}
                stroke="#71717a"
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<SparklineTooltip />} />
              <Area
                type="monotone"
                dataKey="alerts"
                stroke="#a1a1aa"
                strokeWidth={1.5}
                fill="url(#rawAlertsFill)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="incidents"
                stroke="#10b981"
                strokeWidth={1.75}
                fill="url(#corrIncidentsFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

        {/* Filter Toolbar */}
        <section
          id="cmd-feed"
          className="gsap-scrub-section mb-4 flex flex-col gap-3 rounded-lg border border-[#27272a] bg-[#111113] p-3 lg:flex-row lg:items-center lg:justify-between"
        >
        <AnimatedTabs
          tabs={statusTabs}
          activeTab={statusFilter}
          onChange={setStatusFilter}
          layoutId="incidents-status-tabs"
        />

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-md border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
            <Filter className="h-3.5 w-3.5 text-zinc-500" />
            <select
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              className="bg-transparent font-mono-tabular text-xs font-medium text-zinc-200 focus:outline-none cursor-pointer"
            >
              <option value="ALL" className="bg-[#111113]">
                All Severities
              </option>
              <option value="CRITICAL" className="bg-[#111113]">
                CRITICAL
              </option>
              <option value="WARNING" className="bg-[#111113]">
                WARNING
              </option>
              <option value="INFO" className="bg-[#111113]">
                INFO
              </option>
            </select>
          </div>

          <div className="relative flex-1 sm:min-w-[230px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search service or title..."
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#fafafa] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {error && (
        <div className="mb-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* Auto-Animating Incident Feed */}
      {loading ? (
        <div className="rounded-lg border border-[#27272a] bg-[#111113] p-10 text-center font-mono-tabular text-xs text-zinc-400">
          Loading live incidents...
        </div>
      ) : filteredIncidents.length === 0 ? (
        <div className="rounded-lg border border-[#27272a] bg-[#111113] p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-emerald-400" />
          <h2 className="mt-3 text-sm font-semibold text-zinc-200">
            {incidents.length === 0
              ? 'All systems nominal — zero incidents logged'
              : 'No incidents match active filters'}
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            {incidents.length === 0
              ? 'Issue an API key in Settings or launch a fault in Chaos Lab to watch alerts stream here live.'
              : 'Adjust status tabs, severity selector, or search query.'}
          </p>
        </div>
      ) : (
        <div ref={feedRef} className="space-y-2.5">
          {filteredIncidents.map((inc) => {
            const highlightKind = highlighted[inc.id];
            const rowClasses =
              highlightKind === 'created'
                ? 'border-emerald-500/70 bg-[#18181b]'
                : highlightKind === 'updated'
                  ? 'border-amber-500/70 bg-[#18181b]'
                  : 'border-[#27272a] bg-[#111113] hover:border-[#3f3f46]';

            const diag = inc.aiDiagnosis ?? inc.ai_diagnosis;
            const confidencePct =
              diag?.confidence !== undefined ? normalizeConfidence(diag.confidence) : null;

            return (
              <article
                key={inc.id}
                className={`rounded-lg border p-4 transition-colors duration-200 ${rowClasses}`}
              >
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge value={inc.severity} />
                      <StatusBadge value={inc.status} />

                      <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-300">
                        {inc.serviceName || 'service'}
                      </span>

                      <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-emerald-400">
                        ×{inc.alertCount || 1} alerts
                      </span>

                      {confidencePct !== null && (
                        <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-medium text-indigo-300">
                          AI {confidencePct}%
                        </span>
                      )}

                      <span className="font-mono-tabular text-[11px] text-zinc-500">
                        {formatRelativeTime(inc.updatedAt || inc.createdAt)}
                      </span>
                    </div>

                    <h3 className="truncate text-sm font-medium text-zinc-100">{inc.title}</h3>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                      {inc.assignedToName ? (
                        <span className="inline-flex items-center gap-1.5 text-zinc-300">
                          <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                          Claimed by {inc.assignedToName}
                        </span>
                      ) : (
                        <span className="text-zinc-500">Unassigned</span>
                      )}
                      <span className="font-mono-tabular text-[11px] text-zinc-500">
                        v{inc.version || 1}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {canClaim && inc.status === 'OPEN' && (
                      <button
                        type="button"
                        disabled={claimingId === inc.id}
                        onClick={() => handleClaim(inc.id)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {claimingId === inc.id ? 'Claiming...' : 'Claim'}
                      </button>
                    )}

                    <Link
                      to={`/incidents/${inc.id}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3f3f46] hover:text-white"
                    >
                      War Room
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
}
