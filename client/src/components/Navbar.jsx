import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BookOpen,
  Flame,
  KeyRound,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';

const ROLE_BADGE_CLASSES = {
  ADMIN: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  RESPONDER: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  VIEWER: 'bg-slate-700/60 text-slate-300 border-slate-600/60',
};

export function Navbar() {
  const { user, organization, logout } = useAuth();
  const { connectionStatus } = useSocket();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const navLinkClass = ({ isActive }) =>
    `inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
      isActive
        ? 'bg-slate-800 text-slate-100 border border-slate-700'
        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
        {/* Left: Brand + Org + Live Connection Status */}
        <div className="flex flex-wrap items-center gap-4">
          <Link to="/" className="flex items-center gap-2.5 text-slate-100">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <ShieldAlert className="h-4.5 w-4.5" />
            </span>
            <span className="text-base font-semibold tracking-tight">AegisOps</span>
          </Link>

          {organization && (
            <span className="rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300">
              {organization.name}
            </span>
          )}

          {/* Live WebSocket Status Pill */}
          {connectionStatus === 'connected' ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              LIVE • Real-Time Connected
            </span>
          ) : connectionStatus === 'reconnecting' ? (
            <span className="inline-flex items-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300">
              <span className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
              Reconnecting...
            </span>
          ) : (
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-400">
              <span className="h-2 w-2 rounded-full bg-slate-500" />
              Offline
            </span>
          )}
        </div>

        {/* Center: Navigation Tabs */}
        <nav className="flex flex-wrap items-center gap-1.5">
          <NavLink to="/" end className={navLinkClass}>
            <Activity className="h-4 w-4" />
            Incidents
          </NavLink>

          <NavLink to="/settings" className={navLinkClass}>
            <KeyRound className="h-4 w-4" />
            Services & Keys
          </NavLink>

          <NavLink to="/runbooks" className={navLinkClass}>
            <BookOpen className="h-4 w-4" />
            Runbooks
          </NavLink>

          <NavLink to="/chaos" className={navLinkClass}>
            <Flame className="h-4 w-4 text-amber-400" />
            Chaos Simulator
          </NavLink>
        </nav>

        {/* Right: User Info + Role Pill + Logout */}
        <div className="flex items-center gap-3">
          {user && (
            <div className="flex items-center gap-2">
              <span className="text-sm text-slate-300 hidden sm:inline">
                {user.name}
              </span>
              <span
                className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tracking-wide ${
                  ROLE_BADGE_CLASSES[user.role] || ROLE_BADGE_CLASSES.VIEWER
                }`}
              >
                {user.role}
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </div>
    </header>
  );
}
