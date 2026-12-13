import { LiveSceneOverlay } from './LiveSceneOverlay.jsx';
import { StatusBadge } from './StatusBadge.jsx';

function detectLiveVariant(imageSrc = '') {
  const src = String(imageSrc).toLowerCase();
  if (src.includes('distributed-cluster')) return 'cluster-streams';
  if (src.includes('chaos-fault-storm')) return 'chaos-storm';
  if (src.includes('rag-vector-lattice')) return 'rag-lattice';
  if (src.includes('hero-warroom')) return 'hero-warroom';
  if (src.includes('auth-tenant-vault')) return 'auth-vault';
  return null;
}

/**
 * Matte obsidian visual/video container synced with GSAP scroll parallax.
 * Automatically renders silent looping <video> when provided, or the bespoke static image.
 */
export function ObsidianMediaFrame({
  media,
  alt,
  chromeLabel,
  badgeValue,
  badgeSlot,
  liveEffect = 'auto',
  aspectClass = 'aspect-video',
  className = '',
  footerStats = null,
}) {
  const resolvedVariant =
    !media?.videoSrc && liveEffect !== 'none'
      ? liveEffect === 'auto'
        ? detectLiveVariant(media?.imageSrc)
        : liveEffect
      : null;
  return (
    <div className={`overflow-hidden rounded-lg border border-[#27272a] bg-[#111113] ${className}`}>
      <div className="flex items-center justify-between gap-2 border-b border-[#27272a] bg-[#18181b] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-rose-400" />
          <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" />
          <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
          <span className="ml-1 truncate font-mono-tabular text-[11px] text-zinc-400">
            {chromeLabel || media?.assetName}
          </span>
        </div>
        {badgeSlot || (badgeValue ? <StatusBadge value={badgeValue} /> : null)}
      </div>

      <div className={`relative w-full overflow-hidden bg-[#09090b] ${aspectClass}`}>
        <div className="gsap-parallax-frame relative h-full w-full">
          {media?.videoSrc ? (
            <video
              src={media.videoSrc}
              autoPlay
              loop
              muted
              playsInline
              className="h-full w-full object-cover"
            />
          ) : (
            <>
              <img src={media?.imageSrc} alt={alt} className="h-full w-full object-cover" />
              {resolvedVariant && <LiveSceneOverlay variant={resolvedVariant} />}
            </>
          )}
        </div>
      </div>

      {Array.isArray(footerStats) && footerStats.length > 0 && (
        <div
          className="grid divide-x divide-[#27272a] border-t border-[#27272a] bg-[#111113] px-2 py-2 text-center"
          style={{ gridTemplateColumns: `repeat(${footerStats.length}, minmax(0, 1fr))` }}
        >
          {footerStats.map((stat) => (
            <div key={stat.label} className="px-1.5">
              <div className="font-mono-tabular text-[10px] text-zinc-500">{stat.label}</div>
              <div
                className={`font-mono-tabular text-[11px] font-semibold ${
                  stat.accent || 'text-zinc-200'
                }`}
              >
                {stat.value}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
