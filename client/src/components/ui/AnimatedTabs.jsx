import { motion } from 'motion/react';

export function AnimatedTabs({ tabs = [], activeTab, onChange, layoutId = 'active-pill' }) {
  return (
    <div
      role="tablist"
      className="inline-flex flex-wrap items-center rounded-md border border-[#27272a] bg-[#09090b] p-0.5"
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange?.(tab.id)}
            className={`relative inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              isActive ? 'text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                transition={{ type: 'spring', stiffness: 450, damping: 34 }}
                className="absolute inset-0 rounded border border-[#27272a] bg-[#18181b]"
              />
            )}
            <span className="relative z-10">{tab.label}</span>
            {tab.count !== undefined && tab.count !== null && (
              <span
                className={`relative z-10 rounded px-1 py-0.2 font-mono-tabular text-[10px] ${
                  isActive ? 'bg-[#27272a] text-zinc-100' : 'text-zinc-500'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
