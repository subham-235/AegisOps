import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowRight, Loader2, Ticket, X } from 'lucide-react';
import { AuthShowcaseShell } from '../components/AuthShowcaseShell.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export function RegisterPage() {
  const { isAuthenticated, register } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryInvite = (searchParams.get('invite') || '').trim();

  const [inviteCode, setInviteCode] = useState(queryInvite);
  const [orgName, setOrgName] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (queryInvite) {
      setInviteCode(queryInvite);
    }
  }, [queryInvite]);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const trimmedInvite = inviteCode.trim();
  const hasInvite = Boolean(trimmedInvite);

  const handleClearInvite = () => {
    setInviteCode('');
    if (searchParams.has('invite')) {
      searchParams.delete('invite');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await register({
        name,
        email,
        password,
        orgName,
        inviteCode: trimmedInvite,
      });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to complete registration');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShowcaseShell mode="register">
      <SpotlightCard className="w-full p-6">
        <div className="mb-5 grid grid-cols-2 rounded-md border border-[#27272a] bg-[#09090b] p-0.5 text-center text-xs font-medium">
          <Link
            to="/login"
            className="rounded px-3 py-1.5 text-zinc-400 transition-colors hover:text-zinc-200"
          >
            Sign In
          </Link>
          <span className="rounded border border-[#27272a] bg-[#18181b] px-3 py-1.5 text-zinc-100">
            Create Workspace
          </span>
        </div>

        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">
            {hasInvite ? 'Join company workspace' : 'Create organization'}
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            {hasInvite
              ? 'Collaborate inside shared War Rooms and incident feeds'
              : 'Provision a multi-tenant SRE incident workspace'}
          </p>
        </div>

        {hasInvite && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300">
            <span className="inline-flex items-center gap-2">
              <Ticket className="h-3.5 w-3.5 shrink-0" />
              Joining existing company via invite
            </span>
            <button
              type="button"
              onClick={handleClearInvite}
              title="Clear invite code to create a new company instead"
              className="rounded p-0.5 text-emerald-300/80 hover:bg-emerald-500/15 hover:text-emerald-200 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Company Invite Code (Optional)
            </label>
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Paste invite code or leave blank"
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 font-mono-tabular text-xs text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
            />
          </div>

          {!hasInvite && (
            <div>
              <label className="mb-1 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
                Organization Name
              </label>
              <input
                type="text"
                required={!hasInvite}
                minLength={2}
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Acme Cloud"
                className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              {hasInvite ? 'Full Name' : 'Full Name (Admin)'}
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={hasInvite ? 'Bob Patel' : 'Alice Rivera'}
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Work Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={hasInvite ? 'bob@acme.io' : 'alice@acme.io'}
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Password (min 8 chars)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
            />
          </div>

          <motion.button
            type="submit"
            disabled={submitting}
            whileTap={{ scale: 0.98 }}
            className="mt-1 flex w-full items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {hasInvite ? 'Joining workspace...' : 'Creating workspace...'}
              </>
            ) : (
              <>
                {hasInvite ? 'Join Company Workspace' : 'Create Workspace'}
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </motion.button>
        </form>

        <div className="mt-5 border-t border-[#27272a] pt-4">
          <div className="grid grid-cols-3 gap-1.5 text-center font-mono-tabular text-[10px]">
            <div className="rounded border border-[#27272a] bg-[#09090b] py-1 text-rose-300">
              ADMIN
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] py-1 text-amber-300">
              RESPONDER
            </div>
            <div className="rounded border border-[#27272a] bg-[#09090b] py-1 text-zinc-400">
              VIEWER
            </div>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">
            New workspaces provision an <strong className="text-zinc-200">ADMIN</strong> seat
            with API key issuance and Chaos Lab access.
          </p>
        </div>
      </SpotlightCard>
    </AuthShowcaseShell>
  );
}
