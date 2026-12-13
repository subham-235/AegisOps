import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { AuthShowcaseShell } from '../components/AuthShowcaseShell.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { useAuth } from '../context/AuthContext.jsx';

export function LoginPage() {
  const { isAuthenticated, login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login({ email, password });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to sign in');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShowcaseShell mode="login">
      <SpotlightCard className="w-full p-6">
        <div className="mb-5 grid grid-cols-2 rounded-md border border-[#27272a] bg-[#09090b] p-0.5 text-center text-xs font-medium">
          <span className="rounded bg-[#18181b] px-3 py-1.5 text-zinc-100 border border-[#27272a]">
            Sign In
          </span>
          <Link
            to="/register"
            className="rounded px-3 py-1.5 text-zinc-400 transition-colors hover:text-zinc-200"
          >
            Create Workspace
          </Link>
        </div>

        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">
            Sign in to AegisOps
          </h2>
          <p className="mt-0.5 text-xs text-zinc-400">
            Access your organization&apos;s incidents, runbooks &amp; War Rooms
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="mb-1.5 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Work Email
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alice@acme.io"
              className="w-full rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 focus:border-[#fafafa] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block font-mono-tabular text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Password
            </label>
            <input
              type="password"
              required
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
                Signing in...
              </>
            ) : (
              <>
                Sign In
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </motion.button>
        </form>

        <div className="mt-5 border-t border-[#27272a] pt-4">
          <div className="flex items-center justify-between font-mono-tabular text-[10px] text-zinc-500">
            <span>RBAC ACCESS ENFORCED</span>
            <span className="text-emerald-400">JWT + REFRESH</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
            Have a team invite link? Switch to{' '}
            <Link to="/register" className="text-emerald-400 hover:text-emerald-300">
              Create Workspace
            </Link>{' '}
            and paste your invite code.
          </p>
        </div>
      </SpotlightCard>
    </AuthShowcaseShell>
  );
}
