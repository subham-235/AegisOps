import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { Group, Panel, Separator } from 'react-resizable-panels';
import confetti from 'canvas-confetti';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  GripVertical,
  Loader2,
  RefreshCw,
  RotateCcw,
  SearchCode,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from '../components/ui/ObsidianMediaFrame.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import { AiAgentPanel } from '../components/warroom/AiAgentPanel.jsx';
import { AlertStackInspector } from '../components/warroom/AlertStackInspector.jsx';
import { ErrorVelocityChart } from '../components/warroom/ErrorVelocityChart.jsx';
import { PostmortemModal } from '../components/warroom/PostmortemModal.jsx';
import { WarRoomChat } from '../components/warroom/WarRoomChat.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';

const TRANSITION_BUTTONS = {
  OPEN: [
    {
      nextStatus: 'ACKNOWLEDGED',
      label: 'Acknowledge',
      style: 'border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20',
      Icon: CheckCircle2,
    },
    {
      nextStatus: 'INVESTIGATING',
      label: 'Investigate',
      style: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20',
      Icon: SearchCode,
    },
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'bg-emerald-500 text-zinc-950 border-emerald-500 hover:bg-emerald-400',
      Icon: ShieldCheck,
    },
  ],
  ACKNOWLEDGED: [
    {
      nextStatus: 'INVESTIGATING',
      label: 'Investigate',
      style: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20',
      Icon: SearchCode,
    },
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'bg-emerald-500 text-zinc-950 border-emerald-500 hover:bg-emerald-400',
      Icon: ShieldCheck,
    },
  ],
  INVESTIGATING: [
    {
      nextStatus: 'RESOLVED',
      label: 'Resolve Incident',
      style: 'bg-emerald-500 text-zinc-950 border-emerald-500 hover:bg-emerald-400',
      Icon: ShieldCheck,
    },
    {
      nextStatus: 'ACKNOWLEDGED',
      label: 'Acknowledge',
      style: 'border-[#27272a] bg-[#18181b] text-zinc-300 hover:bg-[#27272a]',
      Icon: CheckCircle2,
    },
  ],
  RESOLVED: [
    {
      nextStatus: 'OPEN',
      label: 'Reopen Incident',
      style: 'border-rose-500/40 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20',
      Icon: RotateCcw,
    },
  ],
};

function getCurrentMinuteFloorIso() {
  const now = new Date();
  now.setSeconds(0, 0);
  return now.toISOString();
}

function triggerResolutionConfetti() {
  try {
    confetti({
      particleCount: 48,
      spread: 60,
      origin: { y: 0.72 },
      colors: ['#10b981', '#34d399', '#818cf8'],
      disableForReducedMotion: true,
    });
  } catch {
    // Ignore confetti failures in headless browsers
  }
}

function useIsDesktop() {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : true
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function WarRoomPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { subscribe, emitTyping } = useSocket();
  const isDesktop = useIsDesktop();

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
  const [copiedId, setCopiedId] = useState(false);
  const [topologyOpen, setTopologyOpen] = useState(false);

  const canOperate = user?.role === 'ADMIN' || user?.role === 'RESPONDER';

  const { rootRef, scrollToSection } = useGsapScrollChoreography({
    enabled: !loading && Boolean(incident),
    deps: [id, loading, Boolean(incident), topologyOpen],
  });

  const warRoomMedia = resolveMediaSlot({
    videoStem: 'warroom-walkthrough',
    imageStem: 'warroom-copilot-bridge',
    fallbackImage: '/landing-media/warroom-copilot-bridge.jpg',
  });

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

      const lastTs = new Date(prev[prev.length - 1].timestamp).getTime();
      if (targetEpochMs > lastTs) {
        const label = targetDate.toISOString().slice(11, 16);
        return [...prev.slice(1), { timestamp: targetIso, label, count: 1 }];
      }
      return prev;
    });
  }, []);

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
          ...(payload.aiDiagnosis !== undefined ? { aiDiagnosis: payload.aiDiagnosis } : {}),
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
        label: payload.label || '@aegis analyzing runbooks & telemetry...',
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
      toast.success('AI root-cause diagnosis ready');
    });
  }, [id, subscribe]);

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
      toast.success('Closed-loop postmortem indexed into Hybrid RAG');
    });
  }, [id, subscribe]);

  const handleCopyId = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(true);
      toast.success('Copied incident UUID');
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleClaim = async () => {
    setActionBusy(true);
    setConflictBanner('');
    setError('');
    try {
      const data = await apiRequest(`/api/v1/incidents/${id}/claim`, {
        method: 'POST',
      });
      setIncident((prev) => ({ ...prev, ...data.incident }));
      toast.success('Incident claimed');
    } catch (err) {
      if (err.status === 409) {
        setConflictBanner(err.message);
        toast.error(err.message);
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
      if (nextStatus === 'RESOLVED') {
        triggerResolutionConfetti();
        toast.success('Incident resolved — generating closed-loop postmortem');
      } else {
        toast.success(`Incident moved to ${nextStatus}`);
      }
    } catch (err) {
      if (err.status === 409) {
        setConflictBanner(
          err.message || 'Incident was updated by another responder. State refreshed.'
        );
        toast.error('Version conflict detected — refreshed latest state');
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
      toast.info('Queued autonomous AI investigation');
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
      if (decision === 'approve') {
        triggerResolutionConfetti();
        toast.success('Remediation approved & executed');
      } else {
        toast.info('Remediation proposal rejected');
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
      toast.info('Queued AI postmortem synthesis');
    } catch (err) {
      setGeneratingPostmortem(false);
      setError(err.message || 'Failed to queue postmortem generation');
    }
  };

  const transitionOptions = incident ? TRANSITION_BUTTONS[incident.status] || [] : [];

  const leftWorkspace = (
    <div className="space-y-4">
      <div id="warroom-agent" className="gsap-hero-item">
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
      </div>
      <div id="warroom-velocity" className="gsap-scrub-section">
        <ErrorVelocityChart buckets={velocityBuckets} />
      </div>
      <div id="warroom-alerts" className="gsap-scrub-section">
        <AlertStackInspector alerts={alerts} />
      </div>
    </div>
  );

  const rightChat = (
    <WarRoomChat
      messages={messages}
      currentUser={user}
      typingUsers={typingUsers}
      copilotStatus={copilotStatus}
      onSendMessage={handleSendMessage}
      onTyping={() => emitTyping(id, user?.name || user?.email)}
      sending={sendingMsg}
    />
  );

  return (
    <div ref={rootRef} className="overflow-x-clip">
      <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 font-mono-tabular text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Incidents
          </Link>

          <div className="flex flex-wrap items-center gap-2">
            {incident && (
              <>
                <button
                  type="button"
                  onClick={() => scrollToSection('#warroom-agent')}
                  className="hidden rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 sm:inline-block cursor-pointer"
                >
                  AI Triage
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#warroom-velocity')}
                  className="hidden rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 sm:inline-block cursor-pointer"
                >
                  Velocity
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#warroom-alerts')}
                  className="hidden rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 sm:inline-block cursor-pointer"
                >
                  Alert Stack
                </button>
                <button
                  type="button"
                  onClick={() => setTopologyOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 font-mono-tabular text-[11px] font-medium text-indigo-300 transition-colors hover:bg-indigo-500/20 cursor-pointer"
                >
                  {topologyOpen ? 'Hide Visual Guide' : 'Show War Room Diagram'}
                  {topologyOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={loadWarRoom}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-[#18181b] hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync
            </button>
          </div>
        </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-[#27272a] bg-[#111113] p-14 font-mono-tabular text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
          Loading incident War Room...
        </div>
      ) : !incident ? (
        <div className="rounded-lg border border-rose-500/35 bg-rose-500/10 p-5 text-xs text-rose-300">
          {error || 'Incident not found'}
        </div>
      ) : (
        <div className="space-y-4">
          {conflictBanner && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/45 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{conflictBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setConflictBanner('')}
                className="font-semibold underline hover:text-white cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          {/* Command Header (.bg-dot-grid matte obsidian frame) */}
          <header className="gsap-hero-item bg-dot-grid rounded-lg border border-[#27272a] bg-[#111113] p-4 sm:p-5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <LivePulseBeacon
                color={
                  incident.status === 'RESOLVED'
                    ? 'emerald'
                    : incident.severity === 'CRITICAL'
                      ? 'rose'
                      : 'amber'
                }
                label={`WAR ROOM ACTIVE // ${incident.serviceName}`}
              />
              <span className="font-mono-tabular text-[10px] text-zinc-500">
                FOR UPDATE + SOCKET.IO SYNC
              </span>
            </div>
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyId}
                    title="Copy incident UUID"
                    className="inline-flex items-center gap-1 rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-400 transition-colors hover:border-[#3f3f46] hover:text-zinc-200 cursor-pointer"
                  >
                    inc-{id.slice(0, 8)}
                    {copiedId ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>

                  <StatusBadge value={incident.severity} />
                  <StatusBadge value={incident.status} />

                  <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-zinc-300">
                    {incident.serviceName}
                  </span>

                  <span className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[11px] text-emerald-400">
                    ×{incident.alertCount} alerts
                  </span>

                  <span
                    title="Optimistic Concurrency Control version"
                    className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-400"
                  >
                    v{incident.version}
                  </span>
                </div>

                <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                  {incident.title}
                </h1>

                <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-400">
                  {incident.assignedToName ? (
                    <span className="inline-flex items-center gap-1.5 text-emerald-400">
                      <UserCheck className="h-3.5 w-3.5" />
                      Claimed by {incident.assignedToName}
                    </span>
                  ) : (
                    <span>Unassigned</span>
                  )}
                  <span className="font-mono-tabular text-[11px]">
                    Opened {new Date(incident.createdAt).toLocaleString()}
                  </span>
                  {incident.resolvedAt && (
                    <span className="font-mono-tabular text-[11px] text-emerald-400">
                      Resolved {new Date(incident.resolvedAt).toLocaleString()}
                    </span>
                  )}
                </div>
              </div>

              {/* State Machine & Postmortem Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {(incident.postmortemMd ?? incident.postmortem_md) && (
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    onClick={() => setPostmortemOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    View Postmortem
                  </motion.button>
                )}

                {canOperate &&
                  incident.status === 'RESOLVED' &&
                  !(incident.postmortemMd ?? incident.postmortem_md) && (
                    <motion.button
                      type="button"
                      disabled={generatingPostmortem}
                      whileTap={{ scale: 0.97 }}
                      onClick={handleGeneratePostmortem}
                      className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-300 transition-colors hover:bg-indigo-500/25 disabled:opacity-50 cursor-pointer"
                    >
                      {generatingPostmortem ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      {generatingPostmortem ? 'Generating...' : 'Generate Postmortem'}
                    </motion.button>
                  )}

                {canOperate && incident.status === 'OPEN' && !incident.assignedTo && (
                  <motion.button
                    type="button"
                    disabled={actionBusy}
                    whileTap={{ scale: 0.97 }}
                    onClick={handleClaim}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-[#3f3f46] disabled:opacity-50 cursor-pointer"
                  >
                    <UserCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Claim
                  </motion.button>
                )}

                {canOperate &&
                  transitionOptions.map(({ nextStatus, label, style, Icon }) => (
                    <motion.button
                      key={nextStatus}
                      type="button"
                      disabled={actionBusy}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => handleStatusChange(nextStatus)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${style}`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {label}
                    </motion.button>
                  ))}
              </div>
            </div>
          </header>

          {topologyOpen && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-6">
                <ObsidianMediaFrame
                  media={warRoomMedia}
                  chromeLabel={
                    warRoomMedia.hasVideo
                      ? 'warroom // warroom-walkthrough.mp4'
                      : 'architecture // react-copilot-hitl-bridge'
                  }
                  badgeSlot={
                    <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-indigo-300">
                      HITL + RAG
                    </span>
                  }
                  alt="War Room ReAct agent and Human-in-the-Loop approval bridge"
                />
              </div>
              <div className="flex flex-col justify-between rounded-lg border border-[#27272a] bg-[#111113] p-5 lg:col-span-6">
                <div>
                  <span className="font-mono-tabular text-[10px] font-semibold uppercase tracking-widest text-indigo-400">
                    COMMAND TOPOLOGY
                  </span>
                  <h2 className="mt-1.5 text-sm font-semibold text-zinc-100">
                    Autonomous ReAct Investigation &amp; Row-Locked Remediation
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                    The LangChain Groq loop inspects Hybrid RAG runbooks, deployment history, and
                    Redis velocity bursts, then queues remediation proposals behind PostgreSQL{' '}
                    <code className="text-zinc-200">SELECT ... FOR UPDATE</code> approval gates.
                  </p>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 font-mono-tabular text-[11px]">
                  <div className="rounded border border-[#27272a] bg-[#09090b] p-2.5">
                    <span className="block text-[10px] text-zinc-500">LOCK GUARD</span>
                    <span className="text-emerald-400">v{incident.version} OCC</span>
                  </div>
                  <div className="rounded border border-[#27272a] bg-[#09090b] p-2.5">
                    <span className="block text-[10px] text-zinc-500">ALERTS CLUSTERED</span>
                    <span className="text-zinc-200">{incident.alertCount}</span>
                  </div>
                  <div className="rounded border border-[#27272a] bg-[#09090b] p-2.5">
                    <span className="block text-[10px] text-zinc-500">PROPOSED ACTIONS</span>
                    <span className="text-amber-400">{agentActions.length}</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Resizable Split-Pane Cockpit (60% Left / 40% Right) */}
          {isDesktop ? (
            <Group orientation="horizontal" className="items-start">
              <Panel defaultSize="60%" minSize="40%" className="min-w-0 pr-2">
                {leftWorkspace}
              </Panel>

              <Separator
                aria-label="Resize War Room panels"
                className="group mx-0.5 flex w-2 shrink-0 cursor-col-resize items-center justify-center self-stretch outline-none"
              >
                <div className="flex h-12 w-1.5 items-center justify-center rounded-full bg-[#27272a] transition-colors group-hover:bg-[#3f3f46]">
                  <GripVertical className="h-3 w-3 text-zinc-500 group-hover:text-zinc-300" />
                </div>
              </Separator>

              <Panel defaultSize="40%" minSize="28%" className="min-w-0 pl-2">
                <div className="gsap-hero-item sticky top-16">{rightChat}</div>
              </Panel>
            </Group>
          ) : (
            <div className="space-y-4">
              {leftWorkspace}
              {rightChat}
            </div>
          )}
        </div>
      )}

      <PostmortemModal
        open={postmortemOpen}
        onClose={() => setPostmortemOpen(false)}
        postmortemMd={incident?.postmortemMd ?? incident?.postmortem_md}
        incidentTitle={incident?.title}
        incidentId={incident?.id}
      />
      </div>
    </div>
  );
}
