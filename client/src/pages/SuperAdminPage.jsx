import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import NumberFlow, { NumberFlowGroup } from '@number-flow/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { toast } from 'sonner';
import {
  Activity,
  Building2,
  Cpu,
  Database,
  KeyRound,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { AnimatedTabs } from '../components/ui/AnimatedTabs.jsx';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

const GOVERNANCE_TABS = [
  { id: 'tenants', label: 'Workspaces & Tenants' },
  { id: 'keys', label: 'Global API Keys' },
];

const QUEUE_DESCRIPTIONS = {
  'ingest-alerts': 'Primary 202 ingestion -> vector dedup pipeline',
  'ai-triage': 'LangChain ChatGroq ReAct root-cause worker',
  'notify-email': 'Deduplicated ADMIN/RESPONDER SMTP alerts',
};

export function SuperAdminPage() {
  const { rootRef, scrollToSection } = useGsapScrollChoreography();
  const [tenantsBodyRef] = useAutoAnimate({ duration: 180 });
  const [keysBodyRef] = useAutoAnimate({ duration: 180 });

  const clusterMedia = resolveMediaSlot({
    videoStem: 'auth-showcase',
    imageStem: 'distributed-cluster',
    fallbackImage: '/landing-media/distributed-cluster.jpg',
  });

  const [overview, setOverview] = useState(null);
  const [latency, setLatency] = useState({ pgMs: null, pgOk: true, redisMs: null, redisOk: true });
  const [queues, setQueues] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('tenants');
  const [tenantSearch, setTenantSearch] = useState('');

  const [suspendingOrgId, setSuspendingOrgId] = useState(null);
  const [revokingKeyId, setRevokingKeyId] = useState(null);
  const [retryingQueueName, setRetryingQueueName] = useState(null);

  const loadControlPlane = useCallback(async ({ silent = false } = {}) => {
    if (!silent) {
      setRefreshing(true);
    }
    try {
      setError('');
      const [overviewRes, tenantsRes, keysRes] = await Promise.all([
        apiRequest('/api/v1/super-admin/overview'),
        apiRequest('/api/v1/super-admin/tenants'),
        apiRequest('/api/v1/super-admin/api-keys'),
      ]);

      setOverview(overviewRes.overview || null);
      setLatency(overviewRes.latency || { pgMs: null, pgOk: false, redisMs: null, redisOk: false });
      setQueues(Array.isArray(overviewRes.queues) ? overviewRes.queues : []);
      setTenants(Array.isArray(tenantsRes.tenants) ? tenantsRes.tenants : []);
      setApiKeys(Array.isArray(keysRes.apiKeys) ? keysRes.apiKeys : []);
    } catch (err) {
      const msg = err.message || 'Failed to load platform control plane telemetry';
      setError(msg);
      if (!silent) {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadControlPlane({ silent: true });
  }, [loadControlPlane]);

  const handleToggleSuspend = async (tenant) => {
    const nextSuspended = !tenant.isSuspended;
    setSuspendingOrgId(tenant.id);
    try {
      const data = await apiRequest(`/api/v1/super-admin/tenants/${tenant.id}/suspend`, {
        method: 'PATCH',
        body: { suspended: nextSuspended },
      });
      const updated = data.organization;
      setTenants((prev) =>
        prev.map((item) =>
          item.id === tenant.id
            ? { ...item, isSuspended: Boolean(updated?.isSuspended ?? nextSuspended) }
            : item
        )
      );
      setApiKeys((prev) =>
        prev.map((k) =>
          k.orgId === tenant.id ? { ...k, orgSuspended: nextSuspended } : k
        )
      );
      toast.success(
        nextSuspended
          ? `Suspended workspace "${tenant.name}" — API ingestion blocked immediately`
          : `Restored workspace "${tenant.name}"`
      );
      loadControlPlane({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Failed to update tenant suspension state');
    } finally {
      setSuspendingOrgId(null);
    }
  };

  const handleEmergencyRevokeKey = async (keyItem) => {
    setRevokingKeyId(keyItem.id);
    try {
      await apiRequest(`/api/v1/super-admin/api-keys/${keyItem.id}`, {
        method: 'DELETE',
      });
      setApiKeys((prev) => prev.filter((item) => item.id !== keyItem.id));
      toast.success(`Revoked ${keyItem.keyPrefix}... for "${keyItem.orgName}"`);
      loadControlPlane({ silent: true });
    } catch (err) {
      toast.error(err.message || 'Failed to revoke API key');
    } finally {
      setRevokingKeyId(null);
    }
  };

  const handleRetryQueueFailed = async (queueName) => {
    setRetryingQueueName(queueName);
    try {
      const data = await apiRequest(
        `/api/v1/super-admin/queues/${encodeURIComponent(queueName)}/retry-failed`,
        { method: 'POST' }
      );
      toast.success(`Re-queued ${data.retriedCount ?? 0} failed job(s) on ${queueName}`);
      await loadControlPlane({ silent: true });
    } catch (err) {
      toast.error(err.message || `Failed to retry jobs on ${queueName}`);
    } finally {
      setRetryingQueueName(null);
    }
  };

  const filteredTenants = useMemo(() => {
    const q = tenantSearch.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) => t.name?.toLowerCase().includes(q) || t.slug?.toLowerCase().includes(q)
    );
  }, [tenants, tenantSearch]);

  const tabsWithCounts = useMemo(
    () =>
      GOVERNANCE_TABS.map((tab) => ({
        ...tab,
        count: tab.id === 'tenants' ? tenants.length : apiKeys.length,
      })),
    [tenants.length, apiKeys.length]
  );

  return (
    <div ref={rootRef} className="overflow-x-clip">
      {/* Matte Obsidian Super Admin Hero Band */}
      <section className="bg-dot-grid border-b border-[#27272a]">
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="gsap-hero-item flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-2 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                  <LivePulseBeacon color="emerald" label="CONTROL PLANE LIVE" />
                </div>
                <span className="inline-flex items-center gap-1.5 rounded border border-rose-500/35 bg-rose-500/10 px-2 py-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                  <ShieldAlert className="h-3 w-3" />
                  ROOT OPERATOR
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Platform Control Plane
                </h1>
                <p className="gsap-hero-item mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Cross-tenant telemetry, BullMQ health &amp; emergency governance
                </p>
              </div>

              <div className="gsap-hero-item flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('#sa-kpis')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Global KPIs
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#sa-queues')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  BullMQ Queues
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#sa-governance')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Governance Console
                </button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={() => loadControlPlane()}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  Refresh
                </motion.button>
              </div>
            </div>

            <div className="gsap-hero-item lg:col-span-5">
              <ObsidianMediaFrame
                media={clusterMedia}
                chromeLabel="root // cross-tenant-governance-mesh"
                badgeSlot={
                  <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-300">
                    {overview?.activeOrgs ?? 0} ACTIVE
                  </span>
                }
                alt="Global distributed telemetry cluster converging across isolated tenants"
                footerStats={[
                  {
                    label: 'OPEN / RESOLVED',
                    value: `${overview?.openIncidents ?? 0} / ${overview?.resolvedIncidents ?? 0}`,
                    accent: 'text-zinc-200',
                  },
                  {
                    label: 'TOTAL USERS',
                    value: overview?.totalUsers ?? 0,
                    accent: 'text-indigo-400',
                  },
                  {
                    label: 'ACTIVE KEYS',
                    value: overview?.activeApiKeys ?? 0,
                    accent: 'text-amber-400',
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

        {/* 4-Column Top KPI Grid */}
        <NumberFlowGroup>
          <section
            id="sa-kpis"
            className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Total Workspaces</span>
                <Building2 className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-zinc-100">
                <NumberFlow value={overview?.totalOrgs ?? 0} />
              </div>
              <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                <strong className="text-emerald-400">{overview?.activeOrgs ?? 0}</strong> active
                &middot;{' '}
                <strong className="text-rose-400">{overview?.suspendedOrgs ?? 0}</strong> suspended
              </p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
                <span>24h Alerts Ingested</span>
                <Activity className="h-3.5 w-3.5 text-amber-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-amber-400">
                <NumberFlow value={overview?.alertsLast24h ?? 0} />
              </div>
              <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                <strong className="text-zinc-200">{overview?.totalAlerts ?? 0}</strong> total
                platform alerts
              </p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Infra Ping Latency</span>
                <Database className="h-3.5 w-3.5 text-indigo-400" />
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-2 font-mono-tabular text-lg font-semibold">
                <span className={latency.pgOk ? 'text-emerald-400' : 'text-rose-400'}>
                  PG {latency.pgMs !== null ? `${latency.pgMs}ms` : 'ERR'}
                </span>
                <span className="text-zinc-600">/</span>
                <span className={latency.redisOk ? 'text-indigo-400' : 'text-rose-400'}>
                  Redis {latency.redisMs !== null ? `${latency.redisMs}ms` : 'ERR'}
                </span>
              </div>
              <p className="mt-1.5 font-mono-tabular text-[11px] text-zinc-500">
                Live round-trip probe health
              </p>
            </SpotlightCard>

            <SpotlightCard className="gsap-batch-card p-4">
              <div className="flex items-center justify-between font-mono-tabular text-[11px] uppercase tracking-wider text-zinc-400">
                <span>Active Queue Backlog</span>
                <Cpu className="h-3.5 w-3.5 text-rose-400" />
              </div>
              <div className="mt-2 font-mono-tabular text-2xl font-semibold text-zinc-100">
                <NumberFlow value={overview?.activeQueueBacklog ?? 0} />
              </div>
              <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                Waiting + active jobs across 3 queues
              </p>
            </SpotlightCard>
          </section>
        </NumberFlowGroup>

        {/* 3-Column BullMQ Worker Queue Telemetry */}
        <section id="sa-queues" className="mb-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
              BullMQ Worker Queue Telemetry
            </h2>
            <span className="font-mono-tabular text-[11px] text-zinc-500">
              prefix: aegisops:bull
            </span>
          </div>

          <NumberFlowGroup>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {queues.map((q) => {
                const isRetrying = retryingQueueName === q.name;
                return (
                  <SpotlightCard key={q.name} className="gsap-batch-card flex flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <code className="font-mono-tabular text-xs font-semibold text-zinc-100">
                          {q.name}
                        </code>
                        <StatusBadge value={q.healthy ? 'ACTIVE' : 'SUSPENDED'} />
                      </div>
                      <p className="mt-1 text-[11px] text-zinc-400">
                        {QUEUE_DESCRIPTIONS[q.name] || 'BullMQ worker queue'}
                      </p>

                      <div className="mt-3 grid grid-cols-4 gap-2 text-center font-mono-tabular">
                        <div className="rounded border border-[#27272a] bg-[#09090b] p-2">
                          <span className="block text-[9px] uppercase text-zinc-500">WAIT</span>
                          <span className="text-xs font-semibold text-zinc-200">
                            <NumberFlow value={q.waiting} />
                          </span>
                        </div>
                        <div className="rounded border border-[#27272a] bg-[#09090b] p-2">
                          <span className="block text-[9px] uppercase text-zinc-500">ACTIVE</span>
                          <span className="text-xs font-semibold text-amber-400">
                            <NumberFlow value={q.active} />
                          </span>
                        </div>
                        <div className="rounded border border-[#27272a] bg-[#09090b] p-2">
                          <span className="block text-[9px] uppercase text-zinc-500">DONE</span>
                          <span className="text-xs font-semibold text-emerald-400">
                            <NumberFlow value={q.completed} />
                          </span>
                        </div>
                        <div className="rounded border border-[#27272a] bg-[#09090b] p-2">
                          <span className="block text-[9px] uppercase text-zinc-500">FAIL</span>
                          <span
                            className={`text-xs font-semibold ${
                              q.failed > 0 ? 'text-rose-400' : 'text-zinc-400'
                            }`}
                          >
                            <NumberFlow value={q.failed} />
                          </span>
                        </div>
                      </div>
                    </div>

                    {q.failed > 0 && (
                      <div className="mt-3 border-t border-[#27272a] pt-3">
                        <button
                          type="button"
                          disabled={isRetrying}
                          onClick={() => handleRetryQueueFailed(q.name)}
                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
                        >
                          {isRetrying ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="h-3.5 w-3.5" />
                          )}
                          Retry Failed ({q.failed})
                        </button>
                      </div>
                    )}
                  </SpotlightCard>
                );
              })}
            </div>
          </NumberFlowGroup>
        </section>

        {/* Tabbed Governance Console */}
        <section
          id="sa-governance"
          className="gsap-scrub-section rounded-lg border border-[#27272a] bg-[#111113] p-5"
        >
          <div className="mb-4 flex flex-col gap-3 border-b border-[#27272a] pb-4 lg:flex-row lg:items-center lg:justify-between">
            <AnimatedTabs
              tabs={tabsWithCounts}
              activeTab={activeTab}
              onChange={setActiveTab}
              layoutId="super-admin-governance-tabs"
            />

            {activeTab === 'tenants' && (
              <div className="relative sm:min-w-[260px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                <input
                  type="text"
                  value={tenantSearch}
                  onChange={(e) => setTenantSearch(e.target.value)}
                  placeholder="Filter workspace by name or slug..."
                  className="w-full rounded-md border border-[#27272a] bg-[#09090b] py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#fafafa] focus:outline-none"
                />
              </div>
            )}
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 font-mono-tabular text-xs text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              Loading cross-tenant governance matrix...
            </div>
          ) : activeTab === 'tenants' ? (
            <div className="overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] bg-[#111113] font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5">Workspace</th>
                    <th className="px-4 py-2.5">Members</th>
                    <th className="px-4 py-2.5">Active Keys</th>
                    <th className="px-4 py-2.5">Open Incidents</th>
                    <th className="px-4 py-2.5">24h Alerts</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Governance</th>
                  </tr>
                </thead>
                <tbody ref={tenantsBodyRef} className="divide-y divide-[#27272a]">
                  {filteredTenants.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-4 py-8 text-center font-mono-tabular text-xs text-zinc-500"
                      >
                        No organizations match your search filter.
                      </td>
                    </tr>
                  ) : (
                    filteredTenants.map((tenant) => {
                      const busy = suspendingOrgId === tenant.id;
                      return (
                        <tr key={tenant.id} className="hover:bg-[#18181b]/50">
                          <td className="px-4 py-3">
                            <div className="font-medium text-zinc-100">{tenant.name}</div>
                            <div className="font-mono-tabular text-[10px] text-zinc-500">
                              {tenant.slug}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-zinc-300">
                            {tenant.userCount}
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-zinc-300">
                            {tenant.activeKeyCount}
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-amber-300">
                            {tenant.openIncidentCount}
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-zinc-200">
                            {tenant.alerts24h}
                            <span className="ml-1 text-[10px] text-zinc-500">
                              / {tenant.totalAlerts}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge value={tenant.isSuspended ? 'SUSPENDED' : 'ACTIVE'} />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleToggleSuspend(tenant)}
                              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 cursor-pointer ${
                                tenant.isSuspended
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                              }`}
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : tenant.isSuspended ? (
                                <PlayCircle className="h-3.5 w-3.5" />
                              ) : (
                                <PauseCircle className="h-3.5 w-3.5" />
                              )}
                              {tenant.isSuspended ? 'Restore' : 'Suspend'}
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b]">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#27272a] bg-[#111113] font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5">Organization</th>
                    <th className="px-4 py-2.5">Key Label &amp; Prefix</th>
                    <th className="px-4 py-2.5">Created</th>
                    <th className="px-4 py-2.5">Last Used</th>
                    <th className="px-4 py-2.5 text-right">Emergency Action</th>
                  </tr>
                </thead>
                <tbody ref={keysBodyRef} className="divide-y divide-[#27272a]">
                  {apiKeys.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-8 text-center font-mono-tabular text-xs text-zinc-500"
                      >
                        No active ingestion API keys across tenants.
                      </td>
                    </tr>
                  ) : (
                    apiKeys.map((keyItem) => {
                      const busy = revokingKeyId === keyItem.id;
                      return (
                        <tr key={keyItem.id} className="hover:bg-[#18181b]/50">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-zinc-100">{keyItem.orgName}</span>
                              {keyItem.orgSuspended && <StatusBadge value="SUSPENDED" />}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5 font-medium text-zinc-200">
                              <KeyRound className="h-3.5 w-3.5 text-amber-400" />
                              <span>{keyItem.name}</span>
                            </div>
                            <div className="mt-0.5 font-mono-tabular text-[11px] text-zinc-400">
                              {keyItem.keyPrefix}••••••••••••••••
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-zinc-400">
                            {new Date(keyItem.createdAt).toLocaleDateString()}
                          </td>
                          <td className="px-4 py-3 font-mono-tabular text-zinc-400">
                            {keyItem.lastUsedAt
                              ? new Date(keyItem.lastUsedAt).toLocaleString()
                              : 'Never'}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleEmergencyRevokeKey(keyItem)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50 cursor-pointer"
                            >
                              {busy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Trash2 className="h-3.5 w-3.5" />
                              )}
                              Emergency Revoke
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
