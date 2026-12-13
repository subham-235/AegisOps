import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import {
  Activity,
  BookOpen,
  Flame,
  KeyRound,
  LogOut,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { openCommandPalette } from './CommandPalette.jsx';

const ROLE_BADGE_CLASSES = {
  ADMIN: 'border-[#f43f5e]/35 bg-[#f43f5e]/10 text-[#f43f5e]',
  RESPONDER: 'border-[#f59e0b]/35 bg-[#f59e0b]/10 text-[#f59e0b]',
  VIEWER: 'border-[#27272a] bg-[#18181b] text-zinc-400',
};

const NAV_ITEMS = [
  { to: '/', label: 'Incidents', Icon: Activity, end: true },
  { to: '/settings', label: 'Services & Keys', Icon: KeyRound },
  { to: '/runbooks', label: 'Runbooks', Icon: BookOpen },
  { to: '/chaos', label: 'Chaos', Icon: Flame },
];

export function Navbar() {
  const { user, organization, logout } = useAuth();
  const { connectionStatus } = useSocket();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[#27272a] bg-[#09090b]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        {/* Left: Brand + Org + Live Telemetry Socket Pill */}
        <div className="flex flex-wrap items-center gap-3">
          <Link to="/" className="flex items-center gap-2 text-zinc-100">
            <ShieldAlert className="h-4 w-4 text-[#10b981]" />
            <span className="text-sm font-semibold tracking-tight">AegisOps</span>
          </Link>

          {organization && (
            <span className="rounded-md border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
              {organization.name}
            </span>
          )}

          {connectionStatus === 'connected' ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#10b981]/30 bg-[#10b981]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#10b981]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
              LIVE
            </span>
          ) : connectionStatus === 'reconnecting' ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#f59e0b]/30 bg-[#f59e0b]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-[#f59e0b]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f59e0b]" />
              SYNCING
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono text-[11px] font-medium text-zinc-500">
              <span className="h-1.5 w-1.5 rounded-full bg-zinc-600" />
              OFFLINE
            </span>
          )}
        </div>

        {/* Center: Primary Navigation with Shared Layout Pill */}
        <nav className="flex flex-wrap items-center gap-1">
          {NAV_ITEMS.map(({ to, label, Icon, end }) => {
            const active = end
              ? location.pathname === '/'
              : location.pathname.startsWith(to);

            return (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={`relative inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="aegis-nav-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                    className="absolute inset-0 rounded-md border border-[#27272a] bg-[#18181b]"
                  />
                )}
                <Icon
                  className={`relative z-10 h-3.5 w-3.5 ${
                    to === '/chaos' ? 'text-[#f59e0b]' : ''
                  }`}
                />
                <span className="relative z-10">{label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Right: Quick Command Trigger + User Role + Logout */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCommandPalette}
            className="hidden items-center gap-2 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 text-xs text-zinc-400 transition-colors hover:border-[#3f3f46] hover:text-zinc-200 md:inline-flex cursor-pointer"
          >
            <Search className="h-3 w-3" />
            <span>Jump</span>
            <kbd className="rounded border border-[#27272a] bg-[#09090b] px-1 py-0.2 font-mono text-[10px] text-zinc-500">
              Ctrl K
            </kbd>
          </button>

          {user && (
            <div className="flex items-center gap-2 pl-1">
              <span className="hidden text-xs text-zinc-300 sm:inline">{user.name}</span>
              <span
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider ${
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
            className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-[#18181b] hover:text-zinc-100 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
