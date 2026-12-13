import { motion } from 'motion/react';

const BAR_INDEXES = [0, 1, 2, 3, 4];

export function AiThinkingWave({ label = '@aegis analyzing runbooks & telemetry...' }) {
  return (
    <div className="inline-flex items-center gap-2.5 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5">
      <span className="flex h-3.5 items-center gap-[2px]" aria-hidden="true">
        {BAR_INDEXES.map((idx) => (
          <motion.span
            key={idx}
            animate={{ height: ['4px', '14px', '5px'] }}
            transition={{
              duration: 0.9,
              repeat: Infinity,
              ease: 'easeInOut',
              delay: idx * 0.12,
            }}
            className="w-[2px] rounded-full bg-indigo-400"
            style={{ height: '4px' }}
          />
        ))}
      </span>
      <span className="font-mono-tabular text-[11px] font-medium text-indigo-300">{label}</span>
    </div>
  );
}
