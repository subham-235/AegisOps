import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  SearchCode,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { Navbar } from '../components/Navbar.jsx';
import { AiAgentPanel } from '../components/warroom/AiAgentPanel.jsx';
import { AlertStackInspector } from '../components/warroom/AlertStackInspector.jsx';
import { ErrorVelocityChart } from '../components/warroom/ErrorVelocityChart.jsx';
import { PostmortemModal } from '../components/warroom/PostmortemModal.jsx';
import { WarRoomChat } from '../components/warroom/WarRoomChat.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';

const SEVERITY_BADGE = {
  CRITICAL: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  WARNING: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
  INFO: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
};

const STATUS_BADGE = {
  OPEN: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  ACKNOWLEDGED: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  INVESTIGATING: 'border-indigo-500/35 bg-indigo-500/10 text-indigo-300',
  RESOLVED: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
};

const TRANSITION_BUTTONS = {
  OPEN: [
    {
      nextStatus: 'INVESTIGATING',
      label: 'Start Investigation',
      style: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25',
      Icon: SearchCode,
    },
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
      Icon: ShieldCheck,
    },
  ],
  ACKNOWLEDGED: [
    {
      nextStatus: 'INVESTIGATING',
      label: 'Start Investigation',
      style: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25',
      Icon: SearchCode,
    },
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
      Icon: ShieldCheck,
    },
  ],
  INVESTIGATING: [
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25',
      Icon: ShieldCheck,
    },
    {
      nextStatus: 'ACKNOWLEDGED',
      label: 'Move to Acknowledged',
      style: 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800',
      Icon: CheckCircle2,
    },
  ],
  RESOLVED: [
    {
      nextStatus: 'OPEN',
      label: 'Reopen Incident',
      style: 'border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
      Icon: RotateCcw,
    },
  ],
};

function getCurrentMinuteFloorIso() {
  const now = new Date();
  now.setSeconds(0, 0);
  return now.toISOString();
}

export function WarRoomPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { subscribe, emitTyping } = useSocket();

  const [incident, setIncident] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [messages, setMessages] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  const [copilotStatus, setCopilotStatus] = useState(null);
  const [agentActions, setAgentActions] = useState([]);
  const [velocityBuckets, setVelocityBuckets] = useState([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [conflictBanner, setConflictBanner] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionBusyId, setActionBusyId] = useState(null);
  const [sendingMsg, setSendingMsg] = useState(false);
  const [agentSteps, setAgentSteps] = useState([]);
  const [investigating, setInvestigating] = useState(false);
  const [generatingPostmortem, setGeneratingPostmortem] = useState(false);
  const [postmortemOpen, setPostmortemOpen] = useState(false);

  const canOperate = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  const loadWarRoom = useCallback(async () => {
    try {
      setError('');
      const [detailData, velocityData] = await Promise.all([
        apiRequest(`/api/v1/incidents/${id}`),
        apiRequest(`/api/v1/incidents/${id}/velocity`),
      ]);
      setIncident(detailData.incident);
      setAlerts(detailData.alerts || []);
      setMessages(detailData.warRoomMessages || []);
      setAgentActions(detailData.agentActions || []);
      setVelocityBuckets(velocityData.buckets || []);
    } catch (err) {
      setError(err.message || 'Failed to load incident War Room');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setAgentSteps([]);
    setInvestigating(false);
    setCopilotStatus(null);
    loadWarRoom();
  }, [loadWarRoom]);

  // Increment the active 1-minute bucket when a real incoming alert arrives live.
  const incrementCurrentVelocityBucket = useCallback((alertIsoTimestamp) => {
    const targetDate = alertIsoTimestamp ? new Date(alertIsoTimestamp) : new Date();
    targetDate.setSeconds(0, 0);
    const targetEpochMs = targetDate.getTime();
    const targetIso = targetDate.toISOString();

    setVelocityBuckets((prev) => {
      if (prev.length === 0) return prev;
      const existingIdx = prev.findIndex(
        (b) => new Date(b.timestamp).getTime() === targetEpochMs
      );
      if (existingIdx !== -1) {
        return prev.map((b, idx) =>
          idx === existingIdx ? { ...b, count: (Number(b.count) || 0) + 1 } : b
        );
      }

      // If the clock crossed into a new minute since load, slide the 30m window forward.
      const lastTs = new Date(prev[prev.length - 1].timestamp).getTime();
      if (targetEpochMs > lastTs) {
        const label = targetDate.toISOString().slice(11, 16);
        return [...prev.slice(1), { timestamp: targetIso, label, count: 1 }];
      }
      return prev;
    });
  }, []);

  // Subscribe to real-time incident updates (new alerts, claims, status changes).
  useEffect(() => {
    return subscribe('incident:event', (payload) => {
      if (!payload || payload.incidentId !== id) return;

      let alertCountIncreased = false;
      setIncident((prev) => {
        if (!prev) return prev;
        if (
          payload.alertCount !== undefined &&
          Number(payload.alertCount) > Number(prev.alertCount || 0)
        ) {
          alertCountIncreased = true;
        }
        return {
          ...prev,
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
          ...(payload.aiDiagnosis !== undefined
            ? { aiDiagnosis: payload.aiDiagnosis }
            : {}),
          ...(payload.postmortemMd !== undefined
            ? { postmortemMd: payload.postmortemMd }
            : {}),
          ...(payload.resolvedAt !== undefined ? { resolvedAt: payload.resolvedAt } : {}),
          updatedAt: payload.updatedAt || payload.timestamp || prev.updatedAt,
        };
      });

      if (payload.updatedAction) {
        const updated = payload.updatedAction;
        setAgentActions((prev) => {
          const exists = prev.some((a) => a.id === updated.id);
          return exists
            ? prev.map((a) => (a.id === updated.id ? updated : a))
            : [updated, ...prev];
        });
      }

      if (payload.latestAlert) {
        setAlerts((prev) => {
          if (prev.some((a) => a.id === payload.latestAlert.id)) return prev;
          return [payload.latestAlert, ...prev].slice(0, 25);
        });
        incrementCurrentVelocityBucket(
          payload.latestAlert.createdAt || getCurrentMinuteFloorIso()
        );
      } else if (alertCountIncreased) {
        incrementCurrentVelocityBucket(payload.timestamp || getCurrentMinuteFloorIso());
      }
    });
  }, [id, subscribe, incrementCurrentVelocityBucket]);

  // Subscribe to live War Room chat + SYSTEM + AI_AGENT messages (deduplicated by ID).
  useEffect(() => {
    return subscribe('incident:message', (payload) => {
      if (!payload || payload.incidentId !== id || !payload.message) return;
      const incoming = payload.message;
      setMessages((prev) => {
        if (prev.some((m) => m.id === incoming.id)) return prev;
        return [...prev, incoming];
      });
      if (incoming.userId) {
        setTypingUsers((prev) => prev.filter((u) => u.userId !== incoming.userId));
      }
    });
  }, [id, subscribe]);

  // Subscribe to live teammate typing indicators and auto-expire stale entries.
  useEffect(() => {
    const unsub = subscribe('incident:typing', (payload) => {
      if (!payload || payload.incidentId !== id) return;
      if (payload.userId && payload.userId === user?.id) return;

      const expiresAt = Date.now() + 3_500;
      setTypingUsers((prev) => {
        const filtered = prev.filter((u) => u.userId !== payload.userId);
        return [
          ...filtered,
          {
            userId: payload.userId || payload.userName,
            userName: payload.userName || 'Teammate',
            expiresAt,
          },
        ];
      });
    });

    const reaper = setInterval(() => {
      const now = Date.now();
      setTypingUsers((prev) => prev.filter((u) => u.expiresAt > now));
    }, 1_000);

    return () => {
      unsub?.();
      clearInterval(reaper);
    };
  }, [id, subscribe, user?.id]);

  // Subscribe to @aegis War Room RAG Copilot thinking/completion events.
  useEffect(() => {
    let clearTimer;
    const unsub = subscribe('AI_COPILOT_STATUS', (payload) => {
      if (!payload || payload.incidentId !== id) return;
      clearTimeout(clearTimer);
      if (payload.status === 'done') {
        setCopilotStatus(null);
        return;
      }
      setCopilotStatus({
        status: payload.status || 'thinking',
        label: payload.label || 'Aegis AI is searching Hybrid RAG runbooks...',
      });
      if (payload.status === 'error') {
        clearTimer = setTimeout(() => setCopilotStatus(null), 6_000);
      }
    });
    return () => {
      unsub?.();
      clearTimeout(clearTimer);
    };
  }, [id, subscribe]);

  // Subscribe to live ReAct tool-calling stream & final diagnosis completion events.
  useEffect(() => {
    return subscribe('AI_AGENT_STEP', (payload) => {
      if (!payload || payload.incidentId !== id) return;
      setInvestigating(payload.status !== 'error');
      setAgentSteps((prev) => [...prev, payload].slice(-30));
    });
  }, [id, subscribe]);

  useEffect(() => {
    return subscribe('AI_DIAGNOSIS_READY', (payload) => {
      if (!payload || payload.incidentId !== id) return;
      setInvestigating(false);
      setIncident((prev) =>
        prev
          ? {
              ...prev,
              ...(payload.aiDiagnosis !== undefined
                ? { aiDiagnosis: payload.aiDiagnosis }
                : {}),
              ...(payload.status ? { status: payload.status } : {}),
              ...(payload.version !== undefined ? { version: payload.version } : {}),
            }
          : prev
      );
    });
  }, [id, subscribe]);

  // Subscribe to HITL remediation action proposals & Closed-Loop postmortem completion.
  useEffect(() => {
    return subscribe('AGENT_ACTION_PROPOSED', (payload) => {
      if (!payload || payload.incidentId !== id || !payload.action) return;
      setAgentActions((prev) => {
        if (prev.some((a) => a.id === payload.action.id)) return prev;
        return [payload.action, ...prev];
      });
    });
  }, [id, subscribe]);

  useEffect(() => {
    return subscribe('POSTMORTEM_READY', (payload) => {
      if (!payload || payload.incidentId !== id) return;
      setGeneratingPostmortem(false);
      setIncident((prev) =>
        prev
          ? {
              ...prev,
              ...(payload.postmortemMd !== undefined
                ? { postmortemMd: payload.postmortemMd }
                : {}),
              ...(payload.version !== undefined ? { version: payload.version } : {}),
            }
          : prev
      );
    });
  }, [id, subscribe]);

  const handleClaim = async () => {
    setActionBusy(true);
    setConflictBanner('');
    setError('');
    try {
      const data = await apiRequest(`/api/v1/incidents/${id}/claim`, {
        method: 'POST',
      });
      setIncident((prev) => ({ ...prev, ...data.incident }));
    } catch (err) {
      if (err.status === 409) {
        setConflictBanner(err.message);
        await loadWarRoom();
      } else {
        setError(err.message || 'Failed to claim incident');
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleStatusChange = async (nextStatus) => {
    if (!incident) return;
    setActionBusy(true);
    setConflictBanner('');
    setError('');
    try {
      const data = await apiRequest(`/api/v1/incidents/${id}/status`, {
        method: 'PATCH',
        body: {
          status: nextStatus,
          expectedVersion: incident.version,
        },
      });
      setIncident((prev) => ({ ...prev, ...data.incident }));
    } catch (err) {
      if (err.status === 409) {
        setConflictBanner(
          err.message || 'Incident was updated by another responder. State refreshed.'
        );
        await loadWarRoom();
      } else {
        setError(err.message || 'Failed to update incident status');
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendMessage = async (content, options = {}) => {
    setSendingMsg(true);
    setError('');
    try {
      const data = await apiRequest(`/api/v1/incidents/${id}/messages`, {
        method: 'POST',
        body: { content, askAi: Boolean(options?.askAi) },
      });
      if (data?.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
      }
    } catch (err) {
      setError(err.message || 'Failed to send message');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleRunInvestigation = async () => {
    if (!incident) return;
    setInvestigating(true);
    setAgentSteps([]);
    setError('');
    try {
      await apiRequest(`/api/v1/incidents/${id}/investigate`, {
        method: 'POST',
      });
    } catch (err) {
      setInvestigating(false);
      setError(err.message || 'Failed to queue AI investigation');
    }
  };

  const handleActionDecision = async (actionId, decision) => {
    setActionBusyId(actionId);
    setConflictBanner('');
    setError('');
    try {
      const data = await apiRequest(
        `/api/v1/incidents/${id}/actions/${actionId}/${decision}`,
        { method: 'POST' }
      );
      if (data?.action) {
        setAgentActions((prev) =>
          prev.map((a) => (a.id === actionId ? data.action : a))
        );
      }
      if (data?.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === data.message.id)) return prev;
          return [...prev, data.message];
        });
      }
    } catch (err) {
      if (err.status === 409) {
        setConflictBanner(err.message || 'Action has already been processed.');
        await loadWarRoom();
      } else {
        setError(err.message || `Failed to ${decision} action`);
      }
    } finally {
      setActionBusyId(null);
    }
  };

  const handleGeneratePostmortem = async () => {
    if (!incident) return;
    setGeneratingPostmortem(true);
    setError('');
    try {
      await apiRequest(`/api/v1/incidents/${id}/postmortem`, {
        method: 'POST',
      });
    } catch (err) {
      setGeneratingPostmortem(false);
      setError(err.message || 'Failed to queue postmortem generation');
    }
  };

  const transitionOptions = incident ? TRANSITION_BUTTONS[incident.status] || [] : [];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navbar />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-400 transition hover:text-slate-200"
          >
            <ArrowLeft className="h-4 w-4" />
            All Incidents
          </Link>

          <button
            type="button"
            onClick={loadWarRoom}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-16 text-sm text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
            Loading incident War Room...
          </div>
        ) : !incident ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-300">
            {error || 'Incident not found'}
          </div>
        ) : (
          <div className="space-y-6">
            {conflictBanner && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>{conflictBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setConflictBanner('')}
                  className="text-xs font-semibold underline hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                {error}
              </div>
            )}

            {/* Top Command Header */}
            <header className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                        SEVERITY_BADGE[incident.severity] || SEVERITY_BADGE.WARNING
                      }`}
                    >
                      {incident.severity}
                    </span>

                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                        STATUS_BADGE[incident.status] || STATUS_BADGE.OPEN
                      }`}
                    >
                      {incident.status}
                    </span>

                    <span className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-slate-300">
                      {incident.serviceName}
                    </span>

                    <span className="rounded-md border border-slate-800 bg-slate-950 px-2.5 py-0.5 font-mono text-xs text-emerald-300">
                      {incident.alertCount}{' '}
                      {incident.alertCount === 1 ? 'alert' : 'alerts grouped'}
                    </span>

                    <span
                      title="Optimistic Concurrency Control version"
                      className="rounded-md border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-400"
                    >
                      v{incident.version}
                    </span>
                  </div>

                  <h1 className="text-xl font-semibold text-slate-100">
                    {incident.title}
                  </h1>

                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                    {incident.assignedToName ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-300">
                        <UserCheck className="h-3.5 w-3.5" />
                        Claimed by {incident.assignedToName}
                      </span>
                    ) : (
                      <span>Unassigned</span>
                    )}
                    <span>
                      Opened {new Date(incident.createdAt).toLocaleString()}
                    </span>
                    {incident.resolvedAt && (
                      <span className="text-emerald-400">
                        Resolved {new Date(incident.resolvedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                </div>

                {/* Role-gated State Machine & Postmortem Action Controls */}
                <div className="flex flex-wrap items-center gap-2.5">
                  {(incident.postmortemMd ?? incident.postmortem_md) && (
                    <button
                      type="button"
                      onClick={() => setPostmortemOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/45 bg-sky-500/15 px-3.5 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/25 cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      View Postmortem
                    </button>
                  )}

                  {canOperate &&
                    incident.status === 'RESOLVED' &&
                    !(incident.postmortemMd ?? incident.postmortem_md) && (
                      <button
                        type="button"
                        disabled={generatingPostmortem}
                        onClick={handleGeneratePostmortem}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/45 bg-purple-500/20 px-3.5 py-2 text-xs font-semibold text-purple-200 transition hover:bg-purple-500/30 disabled:opacity-50 cursor-pointer"
                      >
                        {generatingPostmortem ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        {generatingPostmortem ? 'Generating Postmortem...' : 'Generate Postmortem'}
                      </button>
                    )}

                  {canOperate && incident.status === 'OPEN' && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={handleClaim}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30 disabled:opacity-50 cursor-pointer"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Claim Incident
                    </button>
                  )}

                  {canOperate &&
                    transitionOptions.map(({ nextStatus, label, style, Icon }) => (
                      <button
                        key={nextStatus}
                        type="button"
                        disabled={actionBusy}
                        onClick={() => handleStatusChange(nextStatus)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition disabled:opacity-50 cursor-pointer ${style}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {label}
                      </button>
                    ))}
                </div>
              </div>
            </header>

            {/* Two-Column Command Center Body */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-6 lg:col-span-8">
                <ErrorVelocityChart buckets={velocityBuckets} />
                <AiAgentPanel
                  incident={incident}
                  liveSteps={agentSteps}
                  investigating={investigating}
                  canOperate={canOperate}
                  onRunInvestigation={handleRunInvestigation}
                  agentActions={agentActions}
                  actionBusyId={actionBusyId}
                  onApproveAction={(actionId) => handleActionDecision(actionId, 'approve')}
                  onRejectAction={(actionId) => handleActionDecision(actionId, 'reject')}
                />
                <AlertStackInspector alerts={alerts} />
              </div>

              <div className="lg:col-span-4 lg:sticky lg:top-20 lg:self-start">
                <WarRoomChat
                  messages={messages}
                  currentUser={user}
                  typingUsers={typingUsers}
                  copilotStatus={copilotStatus}
                  onSendMessage={handleSendMessage}
                  onTyping={() => emitTyping(id, user?.name || user?.email)}
                  sending={sendingMsg}
                />
              </div>
            </div>
          </div>
        )}
      </main>

      <PostmortemModal
        open={postmortemOpen}
        onClose={() => setPostmortemOpen(false)}
        postmortemMd={incident?.postmortemMd ?? incident?.postmortem_md}
        incidentTitle={incident?.title}
        incidentId={incident?.id}
      />
    </div>
  );
}
