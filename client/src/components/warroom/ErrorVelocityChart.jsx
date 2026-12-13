import { useMemo } from 'react';
import NumberFlow from '@number-flow/react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { TrendingUp } from 'lucide-react';

function formatLocalMinute(isoOrUtc) {
  if (!isoOrUtc) return '';
  const date = new Date(isoOrUtc);
  if (Number.isNaN(date.getTime())) return String(isoOrUtc);
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function CustomTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  return (
    <div className="rounded-md border border-[#27272a] bg-[#09090b] px-3 py-2 text-xs">
      <p className="font-mono text-[11px] tabular-nums text-zinc-400">{point.localLabel}</p>
      <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-[#f43f5e]">
        {point.count} {point.count === 1 ? 'alert' : 'alerts'} / min
      </p>
    </div>
  );
}

export function ErrorVelocityChart({ buckets = [] }) {
  const chartData = useMemo(
    () =>
      buckets.map((b) => ({
        ...b,
        localLabel: formatLocalMinute(b.timestamp) || b.label,
      })),
    [buckets]
  );

  const stats = useMemo(() => {
    let total = 0;
    let peak = 0;
    for (const b of buckets) {
      const val = Number(b.count) || 0;
      total += val;
      if (val > peak) peak = val;
    }
    return { total, peak };
  }, [buckets]);

  return (
    <section className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-[#f43f5e]" />
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              Error Velocity (30m Window)
            </h2>
            <p className="font-mono text-[11px] text-zinc-500">
              1-minute PostgreSQL buckets incremented live
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1 font-mono text-[11px] tabular-nums text-zinc-400">
            30m Total:{' '}
            <strong className="text-[#f43f5e]">
              <NumberFlow value={stats.total} />
            </strong>
          </span>
          <span className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1 font-mono text-[11px] tabular-nums text-zinc-400">
            Peak:{' '}
            <strong className="text-[#f59e0b]">
              <NumberFlow value={stats.peak} suffix="/min" />
            </strong>
          </span>
        </div>
      </div>

      <div className="h-52 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-md border border-dashed border-[#27272a] font-mono text-xs text-zinc-500">
            Loading 30-minute velocity timeline...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="velocityGradientObsidian" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.42} />
                  <stop offset="65%" stopColor="#f59e0b" stopOpacity={0.14} />
                  <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
              <XAxis
                dataKey="localLabel"
                stroke="#71717a"
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                allowDecimals={false}
                stroke="#71717a"
                tick={{ fill: '#71717a', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                type="monotone"
                dataKey="count"
                stroke="#f43f5e"
                strokeWidth={1.75}
                fillOpacity={1}
                fill="url(#velocityGradientObsidian)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
