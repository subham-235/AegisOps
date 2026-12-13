import { useMemo } from 'react';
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
    <div className="rounded-lg border border-slate-700 bg-slate-950/95 px-3 py-2 text-xs shadow-xl">
      <p className="font-mono text-slate-400">{point.localLabel}</p>
      <p className="mt-0.5 font-semibold text-rose-300">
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
    <section className="rounded-xl border border-slate-800 bg-slate-900/90 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <TrendingUp className="h-4.5 w-4.5 text-rose-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Error Velocity (Last 30 Minutes)
            </h2>
            <p className="text-xs text-slate-400">
              1-minute alert buckets updated live via WebSockets
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-slate-300">
            30m Total: <strong className="text-rose-300">{stats.total}</strong>
          </span>
          <span className="rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-slate-300">
            Peak: <strong className="text-amber-300">{stats.peak}/min</strong>
          </span>
        </div>
      </div>

      <div className="h-56 w-full">
        {chartData.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-slate-800 text-xs text-slate-500">
            Loading 30-minute velocity timeline...
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
              <defs>
                <linearGradient id="velocityGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.55} />
                  <stop offset="55%" stopColor="#f59e0b" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
              <XAxis
                dataKey="localLabel"
                stroke="#64748b"
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                allowDecimals={false}
                stroke="#64748b"
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                type="monotone"
                dataKey="count"
                stroke="#fb7185"
                strokeWidth={2}
                fillOpacity={1}
                fill="url(#velocityGradient)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
