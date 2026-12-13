import { motion } from 'motion/react';

const COLOR_STYLES = {
  emerald: {
    dot: 'bg-emerald-400',
    ring: 'bg-emerald-400',
    text: 'text-emerald-400',
  },
  rose: {
    dot: 'bg-rose-400',
    ring: 'bg-rose-400',
    text: 'text-rose-400',
  },
  amber: {
    dot: 'bg-amber-400',
    ring: 'bg-amber-400',
    text: 'text-amber-400',
  },
  indigo: {
    dot: 'bg-indigo-400',
    ring: 'bg-indigo-400',
    text: 'text-indigo-400',
  },
};

export function LivePulseBeacon({ color = 'emerald', label }) {
  const palette = COLOR_STYLES[color] || COLOR_STYLES.emerald;

  return (
    <span className="inline-flex items-center gap-2">
      <span className="relative flex h-2.5 w-2.5 items-center justify-center">
        <motion.span
          aria-hidden="true"
          animate={{ scale: [1, 2.3], opacity: [0.8, 0] }}
          transition={{ duration: 1.8, repeat: Infinity, ease: 'easeOut' }}
          className={`absolute inline-flex h-full w-full rounded-full ${palette.ring}`}
        />
        <span className={`relative inline-flex h-2 w-2 rounded-full ${palette.dot}`} />
      </span>
      {label && (
        <span
          className={`font-mono-tabular text-[11px] font-medium uppercase tracking-wider ${palette.text}`}
        >
          {label}
        </span>
      )}
    </span>
  );
}
