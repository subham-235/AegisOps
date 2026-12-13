const STATUS_STYLES = {
  CRITICAL: {
    pill: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
  },
  OPEN: {
    pill: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
  },
  HIGH: {
    pill: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  WARNING: {
    pill: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  INVESTIGATING: {
    pill: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  ACKNOWLEDGED: {
    pill: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  MEDIUM: {
    pill: 'border-sky-500/35 bg-sky-500/10 text-sky-300',
    dot: 'bg-sky-400',
  },
  RESOLVED: {
    pill: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  ACTIVE: {
    pill: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  SUSPENDED: {
    pill: 'border-rose-500/35 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
  },
  LOW: {
    pill: 'border-zinc-700 bg-zinc-800/70 text-zinc-300',
    dot: 'bg-zinc-400',
  },
  INFO: {
    pill: 'border-zinc-700 bg-zinc-800/70 text-zinc-300',
    dot: 'bg-zinc-400',
  },
};

export function StatusBadge({ value = 'OPEN' }) {
  const normalized = String(value || 'OPEN').trim().toUpperCase();
  const styles = STATUS_STYLES[normalized] || STATUS_STYLES.LOW;

  return (
    <span
      className={`inline-flex h-5 items-center gap-1.5 rounded border px-1.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider ${styles.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${styles.dot}`} />
      {normalized}
    </span>
  );
}
