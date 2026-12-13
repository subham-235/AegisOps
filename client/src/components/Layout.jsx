import { cloneElement, useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate, useOutlet } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Drawer } from 'vaul';
import {
  Activity,
  BookOpen,
  Compass,
  Flame,
  LogOut,
  Menu,
  Search,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { apiRequest } from '../utils/api.js';
import { CommandPalette } from './ui/CommandPalette.jsx';
import { LivePulseBeacon } from './ui/LivePulseBeacon.jsx';

gsap.registerPlugin(useGSAP, ScrollTrigger);

const NAV_ITEMS = [
  { to: '/', label: 'Incidents', Icon: Activity, end: true },
  { to: '/runbooks', label: 'Runbooks & RAG', Icon: BookOpen },
  { to: '/chaos', label: 'Chaos Lab', Icon: Flame },
  { to: '/settings', label: 'Settings', Icon: Settings },
];

const ROLE_BADGE_CLASSES = {
  ADMIN: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
  RESPONDER: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
  VIEWER: 'border-[#27272a] bg-[#18181b] text-zinc-400',
};

function resolveBreadcrumb(pathname) {
  if (pathname === '/') return 'Incidents Command Center';
  if (pathname.startsWith('/incidents/')) {
    const shortId = pathname.split('/')[2]?.slice(0, 8) || '';
    return shortId ? `Incidents / War Room (${shortId})` : 'Incidents / War Room';
  }
  if (pathname.startsWith('/runbooks')) return 'Runbooks & Hybrid RAG Studio';
  if (pathname.startsWith('/chaos')) return 'Chaos Engineering Lab';
  if (pathname.startsWith('/settings')) return 'Workspace, RBAC & SDK Settings';
  if (pathname.startsWith('/super-admin')) return 'Platform Control Plane';
  return 'AegisOps Console';
}

export function Layout() {
  const { user, organization, isAuthenticated, logout } = useAuth();
  const { connectionStatus, subscribe } = useSocket();
  const location = useLocation();
  const navigate = useNavigate();
  const outlet = useOutlet();

  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [incidents, setIncidents] = useState([]);
  const shellRef = useRef(null);
  const headerProgressRef = useRef(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        if (!headerProgressRef.current) return;
        gsap.fromTo(
          headerProgressRef.current,
          { scaleX: 0 },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: document.documentElement,
              start: 'top top',
              end: 'bottom bottom',
              scrub: true,
            },
          }
        );
      });
    },
    { scope: shellRef, dependencies: [location.pathname] }
  );

  const loadCommandIncidents = useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const data = await apiRequest('/api/v1/incidents?limit=15');
      setIncidents(data?.incidents || []);
    } catch {
      // Keep Command Palette responsive even if background refresh fails
    }
  }, [isAuthenticated]);

  useEffect(() => {
    loadCommandIncidents();
  }, [loadCommandIncidents]);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    return subscribe('incident:event', (payload) => {
      if (!payload?.incidentId) return;
      setIncidents((prev) => {
        const idx = prev.findIndex((i) => i.id === payload.incidentId);
        if (idx === -1) {
          return [
            {
              id: payload.incidentId,
              title: payload.title || 'New incident detected',
              serviceName: payload.serviceName || 'service',
              severity: payload.severity || 'WARNING',
              status: payload.status || 'OPEN',
            },
            ...prev,
          ].slice(0, 15);
        }
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          ...(payload.title ? { title: payload.title } : {}),
          ...(payload.serviceName ? { serviceName: payload.serviceName } : {}),
          ...(payload.severity ? { severity: payload.severity } : {}),
          ...(payload.status ? { status: payload.status } : {}),
        };
        return next;
      });
    });
  }, [isAuthenticated, subscribe]);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  const handleLogout = async () => {
    setMobileNavOpen(false);
    await logout();
    navigate('/login');
  };

  const beaconProps =
    connectionStatus === 'connected'
      ? { color: 'emerald', label: 'STREAM LIVE' }
      : connectionStatus === 'reconnecting'
        ? { color: 'amber', label: 'SYNCING' }
        : { color: 'rose', label: 'OFFLINE' };

  const breadcrumb = resolveBreadcrumb(location.pathname);

  const renderSidebarContent = ({ isMobile = false } = {}) => (
    <div className="flex h-full flex-col">
      {/* Top Brand & Organization */}
      <div className="border-b border-[#27272a] px-4 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <Link to="/" className="flex items-center gap-2.5 text-zinc-100">
            <span className="flex h-6 w-6 items-center justify-center rounded border border-[#27272a] bg-[#111113]">
              <ShieldAlert className="h-3.5 w-3.5 text-emerald-400" />
            </span>
            <span className="text-sm font-semibold tracking-tight">AegisOps</span>
          </Link>
          {isMobile && (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="rounded-md border border-[#27272a] bg-[#111113] p-1 text-zinc-400 hover:text-zinc-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {organization && (
          <div className="mt-2.5 flex items-center justify-between rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1.5">
            <span className="truncate font-mono-tabular text-[11px] font-medium text-zinc-300">
              {organization.name}
            </span>
            <span className="ml-2 shrink-0 rounded bg-[#18181b] px-1.5 py-0.5 font-mono-tabular text-[9px] uppercase text-zinc-500">
              ORG
            </span>
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1 p-2.5">
        <p className="px-2.5 pb-1 pt-1 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          Operations
        </p>
        {NAV_ITEMS.map(({ to, label, Icon, end }) => {
          const active = end
            ? location.pathname === '/' || location.pathname.startsWith('/incidents/')
            : location.pathname.startsWith(to);

          return (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={`relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                active ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {active && (
                <motion.div
                  layoutId={isMobile ? 'mobile-sidebar-indicator' : 'sidebar-active-indicator'}
                  transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                  className="absolute inset-0 rounded-md border border-[#27272a] bg-[#18181b]"
                />
              )}
              <Icon
                className={`relative z-10 h-3.5 w-3.5 ${
                  to === '/chaos' && active
                    ? 'text-amber-400'
                    : to === '/runbooks' && active
                      ? 'text-indigo-400'
                      : ''
                }`}
              />
              <span className="relative z-10">{label}</span>
            </NavLink>
          );
        })}
        {user?.isSuperAdmin && (
          <NavLink
            to="/super-admin"
            className={`relative flex items-center justify-between gap-2 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
              location.pathname.startsWith('/super-admin')
                ? 'text-zinc-100'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {location.pathname.startsWith('/super-admin') && (
              <motion.div
                layoutId={isMobile ? 'mobile-sidebar-indicator' : 'sidebar-active-indicator'}
                transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                className="absolute inset-0 rounded-md border border-[#27272a] bg-[#18181b]"
              />
            )}
            <span className="relative z-10 flex items-center gap-2.5">
              <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
              <span>Platform Ops</span>
            </span>
            <span className="relative z-10 rounded border border-rose-500/35 bg-rose-500/10 px-1 py-0.5 font-mono-tabular text-[9px] font-semibold text-rose-300">
              ROOT
            </span>
          </NavLink>
        )}
        <Link
          to="/overview"
          className="mt-1 flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium text-zinc-400 transition-colors hover:bg-[#111113] hover:text-zinc-200"
        >
          <Compass className="h-3.5 w-3.5 text-emerald-400" />
          <span>Product Overview</span>
        </Link>
      </nav>

      {/* Bottom Live Status & Session Footer */}
      <div className="space-y-3 border-t border-[#27272a] p-3">
        <div className="rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-2">
          <LivePulseBeacon color={beaconProps.color} label={beaconProps.label} />
        </div>

        {user && (
          <div className="space-y-2 rounded-md border border-[#27272a] bg-[#111113] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-xs font-medium text-zinc-200">{user.name}</span>
              <span
                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono-tabular text-[9px] font-semibold uppercase tracking-wider ${
                  ROLE_BADGE_CLASSES[user.role] || ROLE_BADGE_CLASSES.VIEWER
                }`}
              >
                {user.role}
              </span>
            </div>
            <p className="truncate font-mono-tabular text-[11px] text-zinc-500">{user.email}</p>

            <button
              type="button"
              onClick={handleLogout}
              className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-md border border-[#27272a] bg-[#18181b] px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-white cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div ref={shellRef} className="flex min-h-screen bg-[#09090b] text-zinc-100">
      <CommandPalette
        open={cmdOpen}
        setOpen={setCmdOpen}
        onOpenChange={setCmdOpen}
        incidents={incidents}
      />

      {/* Desktop Left Rail (220px fixed) */}
      <aside className="sticky top-0 hidden h-screen w-[220px] shrink-0 flex-col border-r border-[#27272a] bg-[#09090b] lg:flex">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Vaul Slide-Up Navigation Drawer */}
      <Drawer.Root open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <Drawer.Portal>
          <Drawer.Overlay className="fixed inset-0 z-50 bg-black/75 lg:hidden" />
          <Drawer.Content className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-lg border-t border-[#27272a] bg-[#09090b] text-zinc-100 focus:outline-none lg:hidden">
            <Drawer.Handle className="mx-auto my-2.5 h-1 w-10 rounded-full bg-[#27272a]" />
            <Drawer.Title className="sr-only">AegisOps Navigation</Drawer.Title>
            <Drawer.Description className="sr-only">
              Navigate across incidents, runbooks, chaos lab, and settings
            </Drawer.Description>
            <div className="overflow-y-auto">{renderSidebarContent({ isMobile: true })}</div>
          </Drawer.Content>
        </Drawer.Portal>
      </Drawer.Root>

      {/* Right Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky 48px Top Bar + Global GSAP Scroll Progress Rail */}
        <header className="sticky top-0 z-30 shrink-0 border-b border-[#27272a] bg-[#09090b]">
          <div className="flex h-12 items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#27272a] bg-[#111113] text-zinc-300 hover:bg-[#18181b] lg:hidden cursor-pointer"
              >
                <Menu className="h-4 w-4" />
              </button>

              <div className="flex min-w-0 items-center gap-2 font-mono-tabular text-xs">
                <span className="hidden text-zinc-500 sm:inline">AegisOps</span>
                <span className="hidden text-zinc-600 sm:inline">/</span>
                <span className="truncate font-medium text-zinc-200">{breadcrumb}</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <div className="sm:hidden">
                <LivePulseBeacon color={beaconProps.color} />
              </div>

              <Link
                to="/overview"
                className="hidden items-center gap-1.5 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 sm:inline-flex"
              >
                <Compass className="h-3 w-3 text-emerald-400" />
                Overview
              </Link>

              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                className="inline-flex items-center gap-2 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
              >
                <Search className="h-3.5 w-3.5 text-zinc-400" />
                <span className="hidden sm:inline">Quick Jump</span>
                <kbd className="rounded border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
                  ⌘K
                </kbd>
              </button>
            </div>
          </div>

          <div
            ref={headerProgressRef}
            className="h-[2px] w-full origin-left bg-emerald-500"
            style={{ transform: 'scaleX(0)' }}
            aria-hidden="true"
          />
        </header>

        {/* Animated Route Content */}
        <main className="flex-1">
          <AnimatePresence mode="wait">
            {outlet && (
              <motion.div
                key={location.pathname}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
              >
                {cloneElement(outlet, { key: location.pathname })}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
