import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  Filter,
  Layers,
  Search,
  ShieldCheck,
  UserCheck,
  Zap,
} from 'lucide-react';
import { Navbar } from '../components/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';

const STATUS_FILTERS = ['ALL', 'OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED'];

const SEVERITY_STYLES = {
  CRITICAL: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  INFO: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
};

const STATUS_STYLES = {
  OPEN: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  ACKNOWLEDGED: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  INVESTIGATING: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
  RESOLVED: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
};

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

export function DashboardPage() {
  const { user } = useAuth();
  const { subscribe } = useSocket();

  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [claimingId, setClaimingId] = useState(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [, setClockTick] = useState(0);

  // Maps incidentId -> 'created' | 'updated' for brief real-time glow animations.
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

  // Periodic tick every 30s so relative timestamps stay accurate without reloads.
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

  // Subscribe to live `incident:event` broadcasts pushed from Redis Pub/Sub -> Socket.io.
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
        prev.map((item) =>
          item.id === incidentId
            ? { ...item, ...claimed }
            : item
        )
      );
      triggerHighlight(incidentId, 'updated');
    } catch (err) {
      setError(err.message || 'Unable to claim incident');
      // Refresh list on 409 conflict so stale state synchronizes
      if (err.status === 409) {
        loadIncidents();
      }
    } finally {
      setClaimingId(null);
    }
  };

  // Real-time KPI calculations
  const kpis = useMemo(() => {
    const activeIncidents = incidents.filter((i) => i.status !== 'RESOLVED').length;
    const criticalOutages = incidents.filter(
      (i) => i.severity === 'CRITICAL' && i.status !== 'RESOLVED'
    ).length;
    const totalEvents = incidents.reduce(
      (sum, i) => sum + (Number(i.alertCount) || 1),
      0
    );
    const totalIncidents = incidents.length;
    const suppressionRate =
      totalEvents > 0
        ? Math.max(0, Math.round(((totalEvents - totalIncidents) / totalEvents) * 100))
        : 0;

    return { activeIncidents, criticalOutages, totalEvents, suppressionRate };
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
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        {/* Top Page Heading */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
              Live Incident Feed
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              Real-time deduplicated outages streamed via BullMQ → Redis Pub/Sub → Socket.io
            </p>
          </div>

          <Link
            to="/settings"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
          >
            Configure API Keys & Services
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {/* 4 Real-Time KPI Cards */}
        <section className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
              <span>Active Incidents</span>
              <Activity className="h-4 w-4 text-amber-400" />
            </div>
            <p className="mt-3 text-3xl font-semibold text-slate-100">{kpis.activeIncidents}</p>
            <p className="mt-1 text-xs text-slate-500">OPEN, ACKNOWLEDGED & INVESTIGATING</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
              <span>Critical Outages</span>
              <AlertOctagon className="h-4 w-4 text-rose-400" />
            </div>
            <p className="mt-3 text-3xl font-semibold text-rose-400">{kpis.criticalOutages}</p>
            <p className="mt-1 text-xs text-slate-500">Unresolved CRITICAL severity</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
              <span>Total Events Ingested</span>
              <Zap className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-3 text-3xl font-semibold text-slate-100">{kpis.totalEvents}</p>
            <p className="mt-1 text-xs text-slate-500">Sum of grouped crash alerts</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
            <div className="flex items-center justify-between text-xs font-medium uppercase tracking-wider text-slate-400">
              <span>Noise Suppression Rate</span>
              <Layers className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-3 text-3xl font-semibold text-emerald-400">
              {kpis.suppressionRate}%
            </p>
            <p className="mt-1 text-xs text-slate-500">Alert spam collapsed automatically</p>
          </div>
        </section>

        {/* Filter & Search Toolbar */}
        <section className="mb-6 flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === st
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-950 text-slate-400 border border-slate-800 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5">
              <Filter className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={severityFilter}
                onChange={(e) => setSeverityFilter(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-200 focus:outline-none cursor-pointer"
              >
                <option value="ALL" className="bg-slate-900">
                  All Severities
                </option>
                <option value="CRITICAL" className="bg-slate-900">
                  CRITICAL
                </option>
                <option value="WARNING" className="bg-slate-900">
                  WARNING
                </option>
                <option value="INFO" className="bg-slate-900">
                  INFO
                </option>
              </select>
            </div>

            <div className="relative flex-1 sm:min-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search title or service..."
                className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {/* Incident Feed List */}
        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-12 text-center text-sm text-slate-400">
            Loading live incidents...
          </div>
        ) : filteredIncidents.length === 0 ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-12 text-center">
            <ShieldCheck className="mx-auto h-10 w-10 text-emerald-400/80" />
            <h2 className="mt-3 text-base font-medium text-slate-200">
              {incidents.length === 0
                ? 'All systems nominal — no incidents yet'
                : 'No incidents match the active filters'}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {incidents.length === 0
                ? 'Generate an API key in Services & Keys and send a test crash payload to /api/v1/ingest to watch it appear here live.'
                : 'Try clearing the status filter, severity dropdown, or search box.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredIncidents.map((inc) => {
              const highlightKind = highlighted[inc.id];
              const highlightClass =
                highlightKind === 'created'
                  ? 'ring-2 ring-emerald-500/80 border-emerald-500/60 shadow-lg shadow-emerald-500/10'
                  : highlightKind === 'updated'
                  ? 'ring-2 ring-amber-400/80 border-amber-400/60 shadow-lg shadow-amber-500/10'
                  : 'border-slate-800 hover:border-slate-700';

              return (
                <article
                  key={inc.id}
                  className={`rounded-xl border bg-slate-900/90 p-5 transition-all duration-300 ${highlightClass}`}
                >
                  <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                            SEVERITY_STYLES[inc.severity] || SEVERITY_STYLES.WARNING
                          }`}
                        >
                          {inc.severity}
                        </span>

                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                            STATUS_STYLES[inc.status] || STATUS_STYLES.OPEN
                          }`}
                        >
                          {inc.status}
                        </span>

                        <span className="rounded-md border border-slate-700/80 bg-slate-950 px-2 py-0.5 font-mono text-xs text-slate-300">
                          {inc.serviceName || 'service'}
                        </span>

                        <span className="rounded-md border border-slate-800 bg-slate-950/60 px-2 py-0.5 font-mono text-xs text-emerald-300">
                          {inc.alertCount} {inc.alertCount === 1 ? 'event' : 'events grouped'}
                        </span>

                        <span className="text-xs text-slate-500">
                          • {formatRelativeTime(inc.updatedAt || inc.createdAt)}
                        </span>
                      </div>

                      <h3 className="truncate text-base font-medium text-slate-100">
                        {inc.title}
                      </h3>

                      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                        {inc.assignedToName ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-300">
                            <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                            Claimed by {inc.assignedToName}
                          </span>
                        ) : (
                          <span className="text-slate-500">Unassigned</span>
                        )}
                        <span className="font-mono text-[11px] text-slate-500">
                          v{inc.version || 1}
                        </span>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2.5">
                      {canClaim && inc.status === 'OPEN' && (
                        <button
                          type="button"
                          disabled={claimingId === inc.id}
                          onClick={() => handleClaim(inc.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25 disabled:opacity-50 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {claimingId === inc.id ? 'Claiming...' : 'Claim'}
                        </button>
                      )}

                      <Link
                        to={`/incidents/${inc.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/60 hover:text-emerald-300"
                      >
                        Open War Room
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
