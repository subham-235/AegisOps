import { useCallback, useEffect, useState } from 'react';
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
import { Navbar } from '../components/Navbar.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { apiRequest } from '../utils/api.js';

const ROLE_BADGE_STYLES = {
  ADMIN: 'border-rose-500/35 bg-rose-500/15 text-rose-300',
  RESPONDER: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
  VIEWER: 'border-slate-700 bg-slate-800 text-slate-300',
};

export function SettingsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const canManageServices = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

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
  const [notifFeedback, setNotifFeedback] = useState('');

  // Service creation form
  const [svcName, setSvcName] = useState('');
  const [svcDesc, setSvcDesc] = useState('');
  const [creatingSvc, setCreatingSvc] = useState(false);

  // Deployment logging form
  const [deployServiceId, setDeployServiceId] = useState('');
  const [versionTag, setVersionTag] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [loggingDeploy, setLoggingDeploy] = useState(false);
  const [deploySuccess, setDeploySuccess] = useState('');

  // API key creation + one-time modal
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
    setDeploySuccess('');
    setLoggingDeploy(true);
    try {
      await apiRequest(`/api/v1/services/${deployServiceId}/deployments`, {
        method: 'POST',
        body: { versionTag, commitMessage },
      });
      setVersionTag('');
      setCommitMessage('');
      setDeploySuccess('Deployment recorded successfully.');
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
    setTimeout(() => setCopiedInviteId((prev) => (prev === invite.id ? null : prev)), 2000);
  };

  const handleToggleEmailNotifications = async () => {
    const nextValue = !emailNotificationsEnabled;
    setError('');
    setNotifFeedback('');
    setSavingNotifPref(true);
    try {
      const data = await apiRequest('/api/v1/org/me/notifications', {
        method: 'PATCH',
        body: { enabled: nextValue },
      });
      setEmailNotificationsEnabled(Boolean(data.emailNotificationsEnabled));
      setNotifFeedback(
        data.emailNotificationsEnabled
          ? 'Email Paging Alerts enabled for your account.'
          : 'Email Paging Alerts muted for your account.'
      );
      await loadData();
    } catch (err) {
      setError(err.message || 'Failed to update email notification preference');
    } finally {
      setSavingNotifPref(false);
    }
  };

  const copyText = async (text, setter) => {
    await navigator.clipboard.writeText(text);
    setter(true);
    setTimeout(() => setter(false), 2000);
  };

  const ingestSnippet = newKeyModal
    ? `await fetch('http://localhost:5000/api/v1/ingest', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-api-key': '${newKeyModal.rawKey}' },
  body: JSON.stringify({ service: 'payment-service', severity: 'CRITICAL', message: err.message, stack: err.stack })
});`
    : '';

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:8080';
  const sdkApiKeyPlaceholder = newKeyModal?.rawKey || 'aegis_live_...';
  const sdkQuickstartSnippet = `import express from 'express';
import { initAegisOps, expressErrorHandler } from 'aegisops-sdk';

initAegisOps({
  apiKey: '${sdkApiKeyPlaceholder}',
  baseUrl: '${originUrl}',
  service: 'checkout-service',
});

const app = express();
// Register your application routes before the AegisOps error handler:
app.use(expressErrorHandler());`;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
        <div className="mb-8">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-100">
            Services, Deployments & Ingestion API Keys
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Register monitored microservices, track releases, and issue scoped{' '}
            <code className="text-emerald-400">aegis_live_...</code> keys.
          </p>
        </div>

        {error && (
          <div className="mb-6 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {/* Team Members & Company Invites */}
        <section className="mb-8 rounded-xl border border-slate-800 bg-slate-900/90 p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="h-5 w-5 text-indigo-400" />
              <div>
                <h2 className="text-lg font-semibold text-slate-100">
                  Team Members &amp; Company Invites
                </h2>
                <p className="text-xs text-slate-400">
                  All employees under{' '}
                  <strong className="text-slate-200">{orgDetails?.name || 'your company'}</strong>{' '}
                  share live incidents, runbooks, services, and War Room chats.
                </p>
              </div>
            </div>
            <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 font-mono text-xs text-indigo-300">
              {members.length} employee{members.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* Email Paging Alerts User Preference Toggle */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-slate-950/70 px-4 py-3.5">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <Bell className="h-4 w-4" />
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium text-slate-100">Email Paging Alerts</p>
                  {user?.role === 'VIEWER' && (
                    <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
                      Excluded for VIEWER role
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-slate-400">
                  <strong className="text-slate-200">ADMIN</strong> and{' '}
                  <strong className="text-slate-200">RESPONDER</strong> roles receive deduplicated
                  emails when new incidents open (and when CRITICAL incidents finish AI diagnosis).
                </p>
                {notifFeedback && (
                  <p className="mt-1 text-[11px] text-emerald-300">{notifFeedback}</p>
                )}
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={emailNotificationsEnabled}
              aria-label="Toggle Email Paging Alerts"
              disabled={savingNotifPref}
              onClick={handleToggleEmailNotifications}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition cursor-pointer disabled:opacity-50 ${
                emailNotificationsEnabled
                  ? 'border-emerald-400/50 bg-emerald-500'
                  : 'border-slate-700 bg-slate-800'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition ${
                  emailNotificationsEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {isAdmin && (
            <form
              onSubmit={handleCreateInvite}
              className="mb-6 rounded-lg border border-slate-800 bg-slate-950/70 p-4"
            >
              <p className="mb-3 text-xs font-medium uppercase tracking-wider text-slate-400">
                Invite Employee to {orgDetails?.name || 'Organization'}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="colleague@company.com"
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3.5 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="RESPONDER">RESPONDER (Claim, Chat &amp; HITL)</option>
                  <option value="VIEWER">VIEWER (Read-Only + Chat)</option>
                  <option value="ADMIN">ADMIN (Full Management)</option>
                </select>
                <button
                  type="submit"
                  disabled={creatingInvite}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-400 disabled:opacity-50 cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {creatingInvite ? 'Generating...' : 'Generate Invite Link'}
                </button>
              </div>
              {inviteSuccess && (
                <p className="mt-2.5 break-all font-mono text-[11px] text-emerald-300">
                  {inviteSuccess}
                </p>
              )}
            </form>
          )}

          {/* Employee Roster Table */}
          <div className="overflow-x-auto rounded-lg border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/90 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Email</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Joined</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-slate-950/40">
                {members.map((member) => {
                  const isSelf = member.id === user?.id;
                  return (
                    <tr key={member.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-100">
                        {member.name}
                        {isSelf && (
                          <span className="ml-2 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                            You
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300">{member.email}</td>
                      <td className="px-4 py-2.5">
                        {isAdmin ? (
                          <select
                            aria-label={`Role for ${member.name}`}
                            value={member.role}
                            disabled={updatingRoleId === member.id}
                            onChange={(e) => handleRoleChange(member.id, e.target.value)}
                            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-200 focus:border-indigo-500 focus:outline-none"
                          >
                            <option value="ADMIN">ADMIN</option>
                            <option value="RESPONDER">RESPONDER</option>
                            <option value="VIEWER">VIEWER</option>
                          </select>
                        ) : (
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              ROLE_BADGE_STYLES[member.role] || ROLE_BADGE_STYLES.VIEWER
                            }`}
                          >
                            {member.role}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                        {new Date(member.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Pending Active Invites */}
          {invites.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-slate-400">
                Pending Active Invites ({invites.length})
              </p>
              <div className="space-y-2">
                {invites.map((inv) => {
                  const link = `${window.location.origin}/register?invite=${inv.inviteCode}`;
                  const isCopied = copiedInviteId === inv.id;
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-200">{inv.email}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                              ROLE_BADGE_STYLES[inv.role] || ROLE_BADGE_STYLES.RESPONDER
                            }`}
                          >
                            {inv.role}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            expires {new Date(inv.expiresAt).toLocaleDateString()}
                          </span>
                        </div>
                        <p className="mt-1 truncate font-mono text-[11px] text-emerald-300/90">
                          {link}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopyInviteLink(inv)}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 cursor-pointer"
                      >
                        {isCopied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {isCopied ? 'Copied Link' : 'Copy Invite Link'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          {/* Left Column: Services & Deployments */}
          <section className="space-y-6">
            <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
              <div className="mb-4 flex items-center gap-2.5">
                <Server className="h-5 w-5 text-emerald-400" />
                <h2 className="text-lg font-semibold text-slate-100">Monitored Services</h2>
              </div>

              {canManageServices && (
                <form onSubmit={handleCreateService} className="mb-6 space-y-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4">
                  <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                    Register Service
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={svcName}
                      onChange={(e) => setSvcName(e.target.value)}
                      placeholder="payment-service"
                      className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={svcDesc}
                      onChange={(e) => setSvcDesc(e.target.value)}
                      placeholder="Short description (optional)"
                      className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingSvc}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {creatingSvc ? 'Creating...' : 'Add Service'}
                  </button>
                </form>
              )}

              {loading ? (
                <p className="text-sm text-slate-400">Loading services...</p>
              ) : services.length === 0 ? (
                <p className="text-sm text-slate-400">
                  No services registered yet (incoming alerts also auto-register services).
                </p>
              ) : (
                <div className="space-y-2.5">
                  {services.map((svc) => (
                    <div
                      key={svc.id}
                      className="flex flex-col justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 sm:flex-row sm:items-center"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-100">
                            {svc.name}
                          </span>
                          {svc.latestDeployment && (
                            <span className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] text-sky-300">
                              {svc.latestDeployment.versionTag}
                            </span>
                          )}
                        </div>
                        {svc.description && (
                          <p className="mt-0.5 text-xs text-slate-400">{svc.description}</p>
                        )}
                      </div>
                      <span className="text-xs text-slate-400">
                        {svc.openIncidentCount} open incidents
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Log Manual Deployment */}
            {canManageServices && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/90 p-6">
                <div className="mb-4 flex items-center gap-2.5">
                  <Rocket className="h-5 w-5 text-sky-400" />
                  <h2 className="text-lg font-semibold text-slate-100">Log Deployment</h2>
                </div>

                {deploySuccess && (
                  <div className="mb-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    {deploySuccess}
                  </div>
                )}

                <form onSubmit={handleLogDeployment} className="space-y-3">
                  <select
                    value={deployServiceId}
                    onChange={(e) => setDeployServiceId(e.target.value)}
                    disabled={services.length === 0}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={versionTag}
                      onChange={(e) => setVersionTag(e.target.value)}
                      placeholder="v2.14.0"
                      className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={commitMessage}
                      onChange={(e) => setCommitMessage(e.target.value)}
                      placeholder="Commit summary (optional)"
                      className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loggingDeploy || services.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-300 transition hover:bg-sky-500/25 disabled:opacity-50 cursor-pointer"
                  >
                    <Rocket className="h-3.5 w-3.5" />
                    {loggingDeploy ? 'Recording...' : 'Record Deployment'}
                  </button>
                </form>
              </div>
            )}
          </section>

          {/* Right Column: Scoped API Keys */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-6 h-fit">
            <div className="mb-4 flex items-center gap-2.5">
              <KeyRound className="h-5 w-5 text-amber-400" />
              <h2 className="text-lg font-semibold text-slate-100">Scoped Ingestion API Keys</h2>
            </div>

            {isAdmin ? (
              <form onSubmit={handleCreateApiKey} className="mb-6 flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-4 sm:flex-row">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="prod-checkout-sdk"
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={creatingKey}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {creatingKey ? 'Generating...' : 'Generate Key'}
                </button>
              </form>
            ) : (
              <p className="mb-4 rounded-lg border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs text-slate-400">
                Only <span className="font-semibold text-slate-200">ADMIN</span> users can generate or revoke API keys.
              </p>
            )}

            {loading ? (
              <p className="text-sm text-slate-400">Loading API keys...</p>
            ) : apiKeys.length === 0 ? (
              <p className="text-sm text-slate-400">No ingestion API keys issued yet.</p>
            ) : (
              <div className="space-y-2.5">
                {apiKeys.map((key) => (
                  <div
                    key={key.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-200">
                          {key.name}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            key.isActive
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-slate-800 text-slate-500'
                          }`}
                        >
                          {key.isActive ? 'Active' : 'Revoked'}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-xs text-slate-400">
                        {key.keyPrefix}••••••••••••••••
                      </p>
                    </div>

                    {isAdmin && key.isActive && (
                      <button
                        type="button"
                        onClick={() => handleRevokeKey(key.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Official Zero-Dependency SDK Quickstart Card */}
            <div className="mt-6 border-t border-slate-800 pt-5">
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4">
                <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                      <Code2 className="h-4 w-4" />
                    </span>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-100">
                        Connect Your Microservice (<code className="font-mono text-emerald-300">aegisops-sdk</code>)
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Zero-dependency Node.js ESM SDK with automatic 5xx Express capture, retries, and idempotency keys.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(sdkQuickstartSnippet, setCopiedSdkSnippet)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25 cursor-pointer"
                  >
                    {copiedSdkSnippet ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedSdkSnippet ? 'Copied Snippet' : 'Copy Snippet'}
                  </button>
                </div>

                <pre className="overflow-x-auto rounded-lg border border-slate-800/90 bg-slate-900/90 p-3.5 font-mono text-[11px] leading-relaxed text-slate-300">
                  {sdkQuickstartSnippet}
                </pre>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* One-Time API Key Secret Modal */}
      {newKeyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl border border-amber-500/40 bg-slate-900 p-6 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">
                  API Key Generated: {newKeyModal.name}
                </h3>
                <p className="mt-1 text-xs text-amber-300">
                  Copy this key now. For security, it is stored as a SHA-256 hash and cannot be shown again.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewKeyModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mb-5 flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
              <code className="truncate font-mono text-xs text-emerald-300">
                {newKeyModal.rawKey}
              </code>
              <button
                type="button"
                onClick={() => copyText(newKeyModal.rawKey, setCopiedKey)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
              >
                {copiedKey ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedKey ? 'Copied' : 'Copy Key'}
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  5-Line Express / Node Ingestion Snippet
                </p>
                <button
                  type="button"
                  onClick={() => copyText(ingestSnippet, setCopiedSnippet)}
                  className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  {copiedSnippet ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSnippet ? 'Copied snippet' : 'Copy snippet'}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-300">
                {ingestSnippet}
              </pre>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setNewKeyModal(null)}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 cursor-pointer"
              >
                I have saved this key
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
