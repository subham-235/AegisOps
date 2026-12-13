import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Command } from 'cmdk';
import { toast } from 'sonner';
import {
  Activity,
  BookOpen,
  Copy,
  Flame,
  KeyRound,
  LogOut,
  Search,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { apiRequest } from '../../utils/api.js';

const SEVERITY_TEXT = {
  CRITICAL: 'text-rose-400',
  WARNING: 'text-amber-400',
  HIGH: 'text-amber-400',
  MEDIUM: 'text-sky-400',
  INFO: 'text-zinc-400',
  LOW: 'text-zinc-400',
};

export function openCommandPalette() {
  window.dispatchEvent(new CustomEvent('aegis:open-command-palette'));
}

export function CommandPalette({
  open: controlledOpen,
  setOpen: controlledSetOpen,
  onOpenChange,
  incidents: controlledIncidents = [],
}) {
  const { isAuthenticated, user, logout } = useAuth();
  const navigate = useNavigate();

  const [internalOpen, setInternalOpen] = useState(false);
  const [fetchedIncidents, setFetchedIncidents] = useState([]);
  const [loadingIncidents, setLoadingIncidents] = useState(false);

  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? Boolean(controlledOpen) : internalOpen;

  const setOpenState = (next) => {
    const resolved = typeof next === 'function' ? next(isOpen) : Boolean(next);
    if (!isControlled) {
      setInternalOpen(resolved);
    }
    controlledSetOpen?.(resolved);
    onOpenChange?.(resolved);
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!isAuthenticated) return;
        e.preventDefault();
        setOpenState((prev) => !prev);
      }
    };
    const onOpenEvent = () => {
      if (isAuthenticated) setOpenState(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('aegis:open-command-palette', onOpenEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('aegis:open-command-palette', onOpenEvent);
    };
  });

  useEffect(() => {
    if (!isOpen || !isAuthenticated || controlledIncidents.length > 0) return undefined;
    let cancelled = false;
    setLoadingIncidents(true);
    apiRequest('/api/v1/incidents?limit=15')
      .then((data) => {
        if (!cancelled) setFetchedIncidents(data?.incidents || []);
      })
      .catch(() => {
        if (!cancelled) setFetchedIncidents([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingIncidents(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAuthenticated, controlledIncidents.length]);

  if (!isAuthenticated) {
    return null;
  }

  const incidentItems =
    controlledIncidents.length > 0 ? controlledIncidents : fetchedIncidents;

  const runAction = (fn) => {
    setOpenState(false);
    fn();
  };

  const handleCopySdkInstall = async () => {
    try {
      await navigator.clipboard.writeText('npm install aegisops-sdk');
      toast.success('Copied: npm install aegisops-sdk');
    } catch {
      toast.error('Clipboard access unavailable');
    }
  };

  return (
    <Command.Dialog
      open={isOpen}
      onOpenChange={setOpenState}
      label="AegisOps Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[14vh]"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpenState(false);
      }}
    >
      <div className="w-full max-w-xl rounded-lg border border-[#27272a] bg-[#111113] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[#27272a] px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-zinc-500" />
          <Command.Input
            autoFocus
            placeholder="Navigate routes, inspect incidents, or run quick actions..."
            className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          <kbd className="rounded border border-[#27272a] bg-[#18181b] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
            ESC
          </kbd>
        </div>

        <Command.List className="max-h-80 overflow-y-auto p-2">
          <Command.Empty className="py-8 text-center font-mono-tabular text-xs text-zinc-500">
            {loadingIncidents
              ? 'Loading active incidents...'
              : 'No matching routes, actions, or incidents.'}
          </Command.Empty>

          <Command.Group heading="Navigation">
            <Command.Item
              value="incidents command center dashboard live"
              onSelect={() => runAction(() => navigate('/'))}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-300"
            >
              <span className="flex items-center gap-2.5">
                <Activity className="h-3.5 w-3.5 text-zinc-400" />
                Incidents Command Center
              </span>
              <span className="font-mono-tabular text-[10px] text-zinc-500">/</span>
            </Command.Item>

            <Command.Item
              value="runbooks hybrid rag studio vector search"
              onSelect={() => runAction(() => navigate('/runbooks'))}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-300"
            >
              <span className="flex items-center gap-2.5">
                <BookOpen className="h-3.5 w-3.5 text-indigo-400" />
                Runbooks &amp; Hybrid RAG Studio
              </span>
              <span className="font-mono-tabular text-[10px] text-zinc-500">/runbooks</span>
            </Command.Item>

            <Command.Item
              value="chaos engineering simulator dlq telemetry"
              onSelect={() => runAction(() => navigate('/chaos'))}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-300"
            >
              <span className="flex items-center gap-2.5">
                <Flame className="h-3.5 w-3.5 text-amber-400" />
                Chaos Engineering Simulator
              </span>
              <span className="font-mono-tabular text-[10px] text-zinc-500">/chaos</span>
            </Command.Item>

            <Command.Item
              value="workspace rbac sdk settings api keys invites"
              onSelect={() => runAction(() => navigate('/settings'))}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-300"
            >
              <span className="flex items-center gap-2.5">
                <KeyRound className="h-3.5 w-3.5 text-zinc-400" />
                Workspace, RBAC &amp; SDK Settings
              </span>
              <span className="font-mono-tabular text-[10px] text-zinc-500">/settings</span>
            </Command.Item>

            {user?.isSuperAdmin && (
              <Command.Item
                value="platform control plane super admin root tenants queues"
                onSelect={() => runAction(() => navigate('/super-admin'))}
                className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-200"
              >
                <span className="flex items-center gap-2.5">
                  <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                  Platform Control Plane
                </span>
                <span className="font-mono-tabular text-[10px] text-rose-400">/super-admin</span>
              </Command.Item>
            )}
          </Command.Group>

          <Command.Group heading="Quick Actions">
            <Command.Item
              value="copy npm install aegisops-sdk quickstart"
              onSelect={() => runAction(handleCopySdkInstall)}
              className="flex cursor-pointer items-center justify-between px-3 py-2 text-xs text-zinc-200"
            >
              <span className="flex items-center gap-2.5">
                <Copy className="h-3.5 w-3.5 text-emerald-400" />
                Copy SDK install command
              </span>
              <code className="font-mono-tabular text-[10px] text-emerald-400">
                npm install aegisops-sdk
              </code>
            </Command.Item>

            <Command.Item
              value="sign out logout"
              onSelect={() =>
                runAction(async () => {
                  await logout();
                  navigate('/login');
                })
              }
              className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-xs text-rose-400"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Command.Item>
          </Command.Group>

          {incidentItems.length > 0 && (
            <Command.Group heading="Active Incidents">
              {incidentItems.map((inc) => (
                <Command.Item
                  key={inc.id}
                  value={`${inc.title} ${inc.serviceName || ''} ${inc.severity || ''} ${inc.status || ''}`}
                  onSelect={() => runAction(() => navigate(`/incidents/${inc.id}`))}
                  className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs text-zinc-200"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Terminal className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                    <span
                      className={`shrink-0 font-mono-tabular text-[10px] font-semibold uppercase ${
                        SEVERITY_TEXT[inc.severity] || 'text-zinc-400'
                      }`}
                    >
                      {inc.severity}
                    </span>
                    <span className="truncate">{inc.title}</span>
                  </span>
                  <span className="shrink-0 rounded border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
                    {inc.serviceName}
                  </span>
                </Command.Item>
              ))}
            </Command.Group>
          )}
        </Command.List>
      </div>
    </Command.Dialog>
  );
}
