import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { useAutoAnimate } from '@formkit/auto-animate/react';
import { Drawer } from 'vaul';
import { toast } from 'sonner';
import {
  Bell,
  Check,
  Code2,
  Copy,
  KeyRound,
  Plus,
  Rocket,
  Server,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

const ROLE_BADGE_STYLES = {
  ADMIN: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  RESPONDER: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  VIEWER: 'border-[#27272a] bg-[#18181b] text-zinc-400',
};

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const canManageServices = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  const { rootRef, scrollToSection } = useGsapScrollChoreography();
  const clusterMedia = resolveMediaSlot({
    videoStem: 'auth-showcase',
    imageStem: 'distributed-cluster',
    fallbackImage: '/landing-media/distributed-cluster.jpg',
  });

  const [membersRef] = useAutoAnimate({ duration: 180 });
  const [keysRef] = useAutoAnimate({ duration: 180 });

  const [services, setServices] = useState([]);
  const [apiKeys, setApiKeys] = useState([]);
  const [orgDetails, setOrgDetails] = useState(null);
  const [members, setMembers] = useState([]);
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Team invite creation
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('RESPONDER');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState('');
  const [copiedInviteId, setCopiedInviteId] = useState(null);
  const [updatingRoleId, setUpdatingRoleId] = useState(null);
  const [emailNotificationsEnabled, setEmailNotificationsEnabled] = useState(
    user?.emailNotificationsEnabled ?? true
  );
  const [savingNotifPref, setSavingNotifPref] = useState(false);

  // Service creation form
  const [svcName, setSvcName] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [creatingSvc, setCreatingSvc] = useState(false);

  // Deployment logging form
  const [deployServiceId, setDeployServiceId] = useState('');
  const [versionTag, setVersionTag] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [loggingDeploy, setLoggingDeploy] = useState(false);

  // API key creation + one-time drawer
  const [keyName, setKeyName] = useState('');
  const [creatingKey, setCreatingKey] = useState(false);
  const [newKeyModal, setNewKeyModal] = useState(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [copiedSdkSnippet, setCopiedSdkSnippet] = useState(false);

  const loadData = useCallback(async () => {
    try {
      setError('');
      const [svcData, keyData, orgData] = await Promise.all([
        apiRequest('/api/v1/services'),
        apiRequest('/api/v1/api-keys'),
        apiRequest('/api/v1/org/members'),
      ]);
      const loadedServices = svcData.services || [];
      setServices(loadedServices);
      setApiKeys(keyData.apiKeys || []);
      setOrgDetails(orgData.organization || null);
      setMembers(orgData.members || []);
      setInvites(orgData.invites || []);
      if (orgData.currentUserNotificationsEnabled !== undefined) {
        setEmailNotificationsEnabled(Boolean(orgData.currentUserNotificationsEnabled));
      }
      if (loadedServices.length > 0 && !deployServiceId) {
        setDeployServiceId(loadedServices[0].id);
      }
    } catch (err) {
      setError(err.message || 'Failed to load workspace settings');
    } finally {
      setLoading(false);
    }
  }, [deployServiceId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateService = async (e) => {
    e.preventDefault();
    setError('');
    setCreatingSvc(true);
    try {
      const data = await apiRequest('/api/v1/services', {
        method: 'POST',
        body: { name: svcName, description: svcDesc },
      });
      setSvcName('');
      setSvcDesc('');
      if (data.service?.id) {
        setDeployServiceId(data.service.id);
      }
      toast.success(`Registered service "${data.service?.name}"`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to create service');
    } finally {
      setCreatingSvc(false);
    }
  };

  const handleLogDeployment = async (e) => {
    e.preventDefault();
    if (!deployServiceId) return;
    setError('');
    setLoggingDeploy(true);
    try {
      await apiRequest(`/api/v1/services/${deployServiceId}/deployments`, {
        method: 'POST',
        body: { versionTag, commitMessage },
      });
      toast.success(`Logged deployment ${versionTag}`);
      setVersionTag('');
      setCommitMessage('');
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to record deployment');
    } finally {
      setLoggingDeploy(false);
    }
  };

  const handleCreateApiKey = async (e) => {
    e.preventDefault();
    setError('');
    setCreatingKey(true);
    try {
      const data = await apiRequest('/api/v1/api-keys', {
        method: 'POST',
        body: { name: keyName },
      });
      setKeyName('');
      setCopiedKey(false);
      setCopiedSnippet(false);
      setNewKeyModal(data.apiKey);
      toast.success('Scoped ingestion API key issued');
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to create API key');
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (id) => {
    setError('');
    try {
      await apiRequest(`/api/v1/api-keys/${id}`, { method: 'DELETE' });
      toast.success('API key revoked');
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to revoke API key');
    }
  };

  const handleCreateInvite = async (e) => {
    e.preventDefault();
    setError('');
    setInviteSuccess('');
    setCreatingInvite(true);
    try {
      const data = await apiRequest('/api/v1/org/invites', {
        method: 'POST',
        body: { email: inviteEmail, role: inviteRole },
      });
      setInviteEmail('');
      const fullLink = `${window.location.origin}/register?invite=${data.invite?.inviteCode}`;
      setInviteSuccess(`Invite created for ${data.invite?.email}: ${fullLink}`);
      toast.success(`Invite generated for ${data.invite?.email}`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to create team invite');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRoleChange = async (memberId, nextRole) => {
    setError('');
    setUpdatingRoleId(memberId);
    try {
      await apiRequest(`/api/v1/org/members/${memberId}/role`, {
        method: 'PATCH',
        body: { role: nextRole },
      });
      toast.success(`Role updated to ${nextRole}`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to update member role');
    } finally {
      setUpdatingRoleId(null);
    }
  };

  const handleCopyInviteLink = async (invite) => {
    const link = `${window.location.origin}/register?invite=${invite.inviteCode}`;
    await navigator.clipboard.writeText(link);
    setCopiedInviteId(invite.id);
    toast.success('Invite link copied');
    setTimeout(() => setCopiedInviteId((prev) => (prev === invite.id ? null : prev)), 2000);
  };

  const handleToggleEmailNotifications = async () => {
    const nextValue = !emailNotificationsEnabled;
    setError('');
    setSavingNotifPref(true);
    try {
      const data = await apiRequest('/api/v1/org/me/notifications', {
        method: 'PATCH',
        body: { enabled: nextValue },
      });
      const enabled = Boolean(data.emailNotificationsEnabled);
      setEmailNotificationsEnabled(enabled);
      toast.success(
        enabled
          ? 'Email Paging Alerts enabled for your account'
          : 'Email Paging Alerts muted for your account'
      );
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to update email notification preference');
    } finally {
      setSavingNotifPref(false);
    }
  };

  const copyText = async (text, setter, toastLabel = 'Copied to clipboard') => {
    await navigator.clipboard.writeText(text);
    setter(true);
    toast.success(toastLabel);
    setTimeout(() => setter(false), 2000);
  };

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8080';
  const sdkApiKeyPlaceholder = newKeyModal?.rawKey || 'aegis_live_...';

  const ingestSnippet = newKeyModal
    ? `await fetch('${originUrl}/api/v1/ingest', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-api-key': '${newKeyModal.rawKey}' },
  body: JSON.stringify({ service: 'payment-service', severity: 'CRITICAL', message: err.message, stack: err.stack })
});`
    : '';

  const sdkQuickstartSnippet = `// npm install aegisops-sdk
import express from 'express';
import { initAegisOps, expressErrorHandler } from 'aegisops-sdk';

initAegisOps({
  apiKey: '${sdkApiKeyPlaceholder}',
  baseUrl: '${originUrl}',
  service: 'checkout-service',
});

const app = express();
// Register your routes above the AegisOps error handler:
app.use(expressErrorHandler());`;

  const activeKeyCount = apiKeys.filter((k) => k.isActive).length;

  return (
    <div ref={rootRef} className="overflow-x-clip">
      {/* Hero Settings & Governance Banner (.bg-dot-grid) */}
      <section className="bg-dot-grid border-b border-[#27272a]">
        <div className="mx-auto max-w-6xl px-4 py-7 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <div className="gsap-hero-item inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="emerald" label="WORKSPACE GOVERNANCE & SDK" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  {orgDetails?.name || 'ORGANIZATION'} // RBAC
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Workspace, RBAC &amp; SDK Settings
                </h1>
                <p className="gsap-hero-item mt-1.5 max-w-xl text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Manage team invites and role permissions, deduplicated email paging toggles,
                  SHA-256 ingestion keys (<code className="text-emerald-400">aegis_live_...</code>
                  ), and monitored microservices.
                </p>
              </div>

              <div className="gsap-hero-item flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => scrollToSection('#settings-team')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Team &amp; RBAC ({members.length})
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#settings-notifications')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Email Paging
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#settings-apikeys')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  API Keys &amp; SDK ({activeKeyCount})
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#settings-services')}
                  className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  Services ({services.length})
                </button>
              </div>
            </div>

            <div className="gsap-hero-item lg:col-span-5">
              <ObsidianMediaFrame
                media={clusterMedia}
                chromeLabel={
                  clusterMedia.hasVideo
                    ? 'governance // auth-showcase.mp4'
                    : 'infra // distributed-cluster-topology'
                }
                badgeSlot={
                  <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-300">
                    {user?.role || 'MEMBER'}
                  </span>
                }
                alt="Distributed microservice cluster and workspace governance conduits"
                footerStats={[
                  { label: 'MEMBERS', value: members.length, accent: 'text-indigo-400' },
                  { label: 'ACTIVE KEYS', value: activeKeyCount, accent: 'text-amber-400' },
                  { label: 'SERVICES', value: services.length, accent: 'text-emerald-400' },
                ]}
              />
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {error && (
          <div className="mb-5 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Section 1: Team & RBAC Access */}
        <section id="settings-team" className="gsap-scrub-section border-b border-[#27272a] py-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-indigo-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">Team &amp; RBAC Access</h2>
              <p className="text-xs text-zinc-400">
                Employees under{' '}
                <strong className="text-zinc-200">{orgDetails?.name || 'your company'}</strong>{' '}
                collaborate across shared incidents, runbooks &amp; War Rooms.
              </p>
            </div>
          </div>
          <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[11px] text-indigo-300">
            {members.length} member{members.length === 1 ? '' : 's'}
          </span>
        </div>

        {isAdmin && (
          <form
            onSubmit={handleCreateInvite}
            className="mb-4 rounded-lg border border-[#27272a] bg-[#111113] p-4"
          >
            <p className="mb-2.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Invite Teammate to {orgDetails?.name || 'Organization'}
            </p>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="colleague@company.com"
                className="flex-1 rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                className="rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-100 focus:border-[#fafafa] focus:outline-none"
              >
                <option value="RESPONDER">RESPONDER (Claim, Chat &amp; HITL)</option>
                <option value="VIEWER">VIEWER (Read-Only + Chat)</option>
                <option value="ADMIN">ADMIN (Full Management)</option>
              </select>
              <motion.button
                type="submit"
                disabled={creatingInvite}
                whileTap={{ scale: 0.98 }}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-indigo-400 disabled:opacity-50 cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {creatingInvite ? 'Generating...' : 'Invite Member'}
              </motion.button>
            </div>
            {inviteSuccess && (
              <p className="mt-2.5 break-all font-mono-tabular text-[11px] text-emerald-400">
                {inviteSuccess}
              </p>
            )}
          </form>
        )}

        <div className="overflow-x-auto rounded-lg border border-[#27272a] bg-[#111113]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#27272a] bg-[#09090b] font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-400">
              <tr>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Email</th>
                <th className="px-4 py-2.5">Role</th>
                <th className="px-4 py-2.5">Joined</th>
              </tr>
            </thead>
            <tbody ref={membersRef} className="divide-y divide-[#27272a]">
              {members.map((member) => {
                const isSelf = member.id === user?.id;
                return (
                  <tr key={member.id} className="hover:bg-[#18181b]/50">
                    <td className="px-4 py-2.5 font-medium text-zinc-100">
                      {member.name}
                      {isSelf && (
                        <span className="ml-2 rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.2 font-mono-tabular text-[10px] text-indigo-300">
                          You
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-zinc-300">
                      {member.email}
                    </td>
                    <td className="px-4 py-2.5">
                      {isAdmin ? (
                        <select
                          aria-label={`Role for ${member.name}`}
                          value={member.role}
                          disabled={updatingRoleId === member.id}
                          onChange={(e) => handleRoleChange(member.id, e.target.value)}
                          className="rounded border border-[#27272a] bg-[#09090b] px-2 py-1 font-mono-tabular text-[11px] font-semibold text-zinc-100 focus:border-[#fafafa] focus:outline-none"
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="RESPONDER">RESPONDER</option>
                          <option value="VIEWER">VIEWER</option>
                        </select>
                      ) : (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                            ROLE_BADGE_STYLES[member.role] || ROLE_BADGE_STYLES.VIEWER
                          }`}
                        >
                          {member.role}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[11px] text-zinc-400">
                      {new Date(member.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {invites.length > 0 && (
          <div className="mt-4 space-y-2">
            <p className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Pending Active Invites ({invites.length})
            </p>
            {invites.map((inv) => {
              const link = `${originUrl}/register?invite=${inv.inviteCode}`;
              const isCopied = copiedInviteId === inv.id;
              return (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-zinc-200">{inv.email}</span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                          ROLE_BADGE_STYLES[inv.role] || ROLE_BADGE_STYLES.RESPONDER
                        }`}
                      >
                        {inv.role}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-zinc-500">
                        expires {new Date(inv.expiresAt).toLocaleDateString()}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono-tabular text-[11px] text-emerald-400">
                      {link}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCopyInviteLink(inv)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-[#27272a] cursor-pointer"
                  >
                    {isCopied ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {isCopied ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: Incident Email Paging (Spring Toggle) */}
      <section id="settings-notifications" className="gsap-scrub-section border-b border-[#27272a] py-6">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#27272a] bg-[#111113] px-5 py-4">
          <div className="flex items-start gap-3">
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">Incident Email Paging</h2>
                {user?.role === 'VIEWER' && (
                  <span className="rounded border border-[#27272a] bg-[#18181b] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
                    Excluded for VIEWER role
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                Deduplicated <code className="font-mono-tabular text-zinc-200">nodemailer</code>{' '}
                alerts protected by Redis NX locks for{' '}
                <strong className="text-zinc-200">ADMIN</strong> and{' '}
                <strong className="text-zinc-200">RESPONDER</strong> accounts.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={emailNotificationsEnabled}
            aria-label="Toggle Incident Email Paging"
            disabled={savingNotifPref}
            onClick={handleToggleEmailNotifications}
            className={`relative flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors cursor-pointer disabled:opacity-50 ${
              emailNotificationsEnabled
                ? 'justify-end border-emerald-400 bg-emerald-500'
                : 'justify-start border-[#27272a] bg-[#18181b]'
            }`}
          >
            <motion.span
              layout
              transition={{ type: 'spring', stiffness: 520, damping: 32 }}
              className="h-4 w-4 rounded-full bg-white"
            />
          </button>
        </div>
      </section>

      {/* Section 3: API Keys & aegisops-sdk Quickstart */}
      <section id="settings-apikeys" className="gsap-scrub-section border-b border-[#27272a] py-6">
        <div className="mb-4 flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              API Keys &amp; <code className="font-mono-tabular">aegisops-sdk</code> Quickstart
            </h2>
            <p className="text-xs text-zinc-400">
              Issue SHA-256 hashed ingestion keys (`aegis_live_...`) and connect Express or Node
              services in 5 lines.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Key Generator + Table (6 cols) */}
          <div className="space-y-4 rounded-lg border border-[#27272a] bg-[#111113] p-4 lg:col-span-6">
            {isAdmin ? (
              <form onSubmit={handleCreateApiKey} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="prod-checkout-sdk"
                  className="flex-1 rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                />
                <motion.button
                  type="submit"
                  disabled={creatingKey}
                  whileTap={{ scale: 0.98 }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-amber-500 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingKey ? 'Generating...' : 'Generate Key'}
                </motion.button>
              </form>
            ) : (
              <p className="rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-400">
                Only <strong className="text-zinc-200">ADMIN</strong> accounts can generate or
                revoke API keys.
              </p>
            )}

            {loading ? (
              <p className="font-mono-tabular text-xs text-zinc-400">Loading keys...</p>
            ) : apiKeys.length === 0 ? (
              <p className="text-xs text-zinc-400">No ingestion API keys issued yet.</p>
            ) : (
              <div ref={keysRef} className="space-y-2">
                {apiKeys.map((key) => (
                  <div
                    key={key.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-[#27272a] bg-[#09090b] p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-medium text-zinc-100">
                          {key.name}
                        </span>
                        <StatusBadge value={key.isActive ? 'RESOLVED' : 'LOW'} />
                      </div>
                      <p className="mt-1 font-mono-tabular text-[11px] text-zinc-400">
                        {key.keyPrefix}•••••••••••••••• · {key.isActive ? 'Active' : 'Revoked'}
                      </p>
                    </div>

                    {isAdmin && key.isActive && (
                      <button
                        type="button"
                        onClick={() => handleRevokeKey(key.id)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* SDK Quickstart Card (6 cols) */}
          <div className="flex flex-col justify-between rounded-lg border border-[#27272a] bg-[#111113] p-4 lg:col-span-6">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <Code2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <div>
                  <h3 className="text-xs font-semibold text-zinc-100">
                    Connect Your Microservice (
                    <code className="font-mono-tabular text-emerald-400">aegisops-sdk</code>)
                  </h3>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Zero-dependency Node.js ESM SDK with automatic 5xx capture &amp; SHA-256
                    idempotency.
                  </p>
                </div>
              </div>

              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() =>
                  copyText(sdkQuickstartSnippet, setCopiedSdkSnippet, 'Copied aegisops-sdk snippet')
                }
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 cursor-pointer"
              >
                {copiedSdkSnippet ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedSdkSnippet ? 'Copied' : 'Copy'}
              </motion.button>
            </div>

            <pre className="overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b] p-3.5 font-mono-tabular text-[11px] leading-relaxed text-zinc-300">
              {sdkQuickstartSnippet}
            </pre>
          </div>
        </div>
      </section>

      {/* Section 4: Monitored Services & Deployments */}
      <section id="settings-services" className="gsap-scrub-section py-6">
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-lg border border-[#27272a] bg-[#111113] p-5">
            <div className="mb-4 flex items-center gap-2">
              <Server className="h-4 w-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-zinc-100">Monitored Services</h2>
            </div>

            {canManageServices && (
              <form
                onSubmit={handleCreateService}
                className="mb-4 space-y-2.5 rounded-md border border-[#27272a] bg-[#09090b] p-3.5"
              >
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={svcName}
                    onChange={(e) => setSvcName(e.target.value)}
                    placeholder="payment-service"
                    className="rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={svcDesc}
                    onChange={(e) => setSvcDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={creatingSvc}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingSvc ? 'Creating...' : 'Create Service'}
                </button>
              </form>
            )}

            {loading ? (
              <p className="font-mono-tabular text-xs text-zinc-400">Loading services...</p>
            ) : services.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Services auto-register on first ingested alert or can be created above.
              </p>
            ) : (
              <div className="space-y-2">
                {services.map((svc) => (
                  <div
                    key={svc.id}
                    className="flex flex-col justify-between gap-2 rounded-md border border-[#27272a] bg-[#09090b] p-3 sm:flex-row sm:items-center"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-tabular text-xs font-semibold text-zinc-100">
                          {svc.name}
                        </span>
                        {svc.latestDeployment && (
                          <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] text-indigo-300">
                            {svc.latestDeployment.versionTag}
                          </span>
                        )}
                      </div>
                      {svc.description && (
                        <p className="mt-0.5 text-xs text-zinc-400">{svc.description}</p>
                      )}
                    </div>
                    <span className="font-mono-tabular text-[11px] text-zinc-400">
                      {svc.openIncidentCount} open
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canManageServices && (
            <div className="h-fit rounded-lg border border-[#27272a] bg-[#111113] p-5">
              <div className="mb-4 flex items-center gap-2">
                <Rocket className="h-4 w-4 text-indigo-400" />
                <h2 className="text-sm font-semibold text-zinc-100">Log Deployment Event</h2>
              </div>

              <form onSubmit={handleLogDeployment} className="space-y-3">
                <select
                  value={deployServiceId}
                  onChange={(e) => setDeployServiceId(e.target.value)}
                  disabled={services.length === 0}
                  className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-100 focus:border-[#fafafa] focus:outline-none"
                >
                  {services.length === 0 ? (
                    <option value="">Create a service first</option>
                  ) : (
                    services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {svc.name}
                      </option>
                    ))
                  )}
                </select>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    required
                    value={versionTag}
                    onChange={(e) => setVersionTag(e.target.value)}
                    placeholder="v2.14.0"
                    className="rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={commitMessage}
                    onChange={(e) => setCommitMessage(e.target.value)}
                    placeholder="Commit summary (optional)"
                    className="rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loggingDeploy || services.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-300 transition-colors hover:bg-indigo-500/25 disabled:opacity-50 cursor-pointer"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  {loggingDeploy ? 'Recording...' : 'Record Deployment'}
                </button>
              </form>
            </div>
          )}
        </div>
      </section>

      {/* One-Time API Key Secret Drawer (Vaul) */}
      <Drawer.Root
        direction="right"
        open={Boolean(newKeyModal)}
        onOpenChange={(isOpen) => {
          if (!isOpen) setNewKeyModal(null);
        }}
      >
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-black/75" />
          <Drawer.Content className="fixed inset-y-0 right-0 z-50 flex w-full max-w-lg flex-col border-l border-[#27272a] bg-[#111113] text-zinc-100 focus:outline-none">
            {newKeyModal && (
              <>
                <div className="flex items-start justify-between gap-4 border-b border-[#27272a] bg-[#09090b] px-5 py-4">
                  <div>
                    <Drawer.Title className="text-sm font-semibold text-zinc-100">
                      API Key Issued: {newKeyModal.name}
                    </Drawer.Title>
                    <Drawer.Description className="mt-1 text-xs text-amber-300">
                      Save this secret now—it is SHA-256 hashed and cannot be viewed again.
                    </Drawer.Description>
                  </div>
                  <button
                    type="button"
                    onClick={() => setNewKeyModal(null)}
                    aria-label="Close API key drawer"
                    className="rounded-md border border-[#27272a] bg-[#18181b] p-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
                  <div className="flex items-center justify-between gap-2 rounded-md border border-[#27272a] bg-[#09090b] p-3">
                    <code className="truncate font-mono-tabular text-xs text-emerald-400">
                      {newKeyModal.rawKey}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyText(newKeyModal.rawKey, setCopiedKey, 'API key copied')}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-[#27272a] cursor-pointer"
                    >
                      {copiedKey ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey ? 'Copied' : 'Copy Key'}
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        Direct Fetch Ingestion Snippet
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(ingestSnippet, setCopiedSnippet, 'Fetch snippet copied')
                        }
                        className="inline-flex items-center gap-1 font-mono-tabular text-[11px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        {copiedSnippet ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedSnippet ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b] p-3 font-mono-tabular text-[11px] leading-relaxed text-zinc-300">
                      {ingestSnippet}
                    </pre>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                        aegisops-sdk Express Integration
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          copyText(sdkQuickstartSnippet, setCopiedSdkSnippet, 'SDK snippet copied')
                        }
                        className="inline-flex items-center gap-1 font-mono-tabular text-[11px] text-emerald-400 hover:text-emerald-300 cursor-pointer"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Copy SDK
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border border-[#27272a] bg-[#09090b] p-3 font-mono-tabular text-[11px] leading-relaxed text-zinc-300">
                      {sdkQuickstartSnippet}
                    </pre>
                  </div>
                </div>

                <div className="flex justify-end border-t border-[#27272a] bg-[#09090b] px-5 py-3.5">
                  <button
                    type="button"
                    onClick={() => setNewKeyModal(null)}
                    className="rounded-md bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer"
                  >
                    I have saved this key
                  </button>
                </div>
              </>
            )}
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>
      </div>
    </div>
  );
}
