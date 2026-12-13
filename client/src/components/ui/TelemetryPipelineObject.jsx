import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { motion } from 'motion/react';
import { Cpu, DatabaseZap, Layers, Network, Radio, Terminal } from 'lucide-react';

gsap.registerPlugin(useGSAP);

const PIPELINE_NODES = [
  {
    id: 'sdk',
    step: '01',
    title: 'aegisops-sdk',
    subtitle: '202 Async',
    metric: '< 15ms',
    accent: '#fafafa',
    accentClass: 'text-zinc-100',
    borderHover: 'border-zinc-300/75',
    barBg: 'bg-zinc-200',
    dotBg: 'bg-zinc-100',
    Icon: Terminal,
    detail: 'Deterministic SHA-256 idempotency + exponential backoff with jitter',
  },
  {
    id: 'gateway',
    step: '02',
    title: 'NGINX :8080',
    subtitle: 'Load Balanced',
    metric: 'api-1 / api-2',
    accent: '#a1a1aa',
    accentClass: 'text-zinc-300',
    borderHover: 'border-zinc-400/75',
    barBg: 'bg-zinc-400',
    dotBg: 'bg-zinc-300',
    Icon: Network,
    detail: 'Stateless Express replica routing + Redis ZSET burst rate limiting',
  },
  {
    id: 'queue',
    step: '03',
    title: 'BullMQ + Redis',
    subtitle: 'Dedup Lock',
    metric: 'priority 1-3',
    accent: '#f59e0b',
    accentClass: 'text-amber-400',
    borderHover: 'border-amber-400/75',
    barBg: 'bg-amber-400',
    dotBg: 'bg-amber-400',
    Icon: Layers,
    detail: 'Non-blocking worker queues + pg_advisory_xact_lock deduplication',
  },
  {
    id: 'rag',
    step: '04',
    title: 'pgvector + Groq',
    subtitle: 'Hybrid RRF',
    metric: '384d + Llama 3.3',
    accent: '#818cf8',
    accentClass: 'text-indigo-400',
    borderHover: 'border-indigo-400/75',
    barBg: 'bg-indigo-400',
    dotBg: 'bg-indigo-400',
    Icon: Cpu,
    detail: 'Local ONNX 384d embeddings + TSVECTOR Reciprocal Rank Fusion (k = 60)',
  },
  {
    id: 'warroom',
    step: '05',
    title: 'War Room',
    subtitle: 'Socket.io HITL',
    metric: 'FOR UPDATE',
    accent: '#10b981',
    accentClass: 'text-emerald-400',
    borderHover: 'border-emerald-400/75',
    barBg: 'bg-emerald-400',
    dotBg: 'bg-emerald-400',
    Icon: Radio,
    detail: 'Real-time incident room, @aegis RAG Copilot & guarded HITL actions',
  },
];

const CONNECTOR_COLORS = ['#a1a1aa', '#f59e0b', '#818cf8', '#10b981'];

export function TelemetryPipelineObject({ compact = false }) {
  const containerRef = useRef(null);
  const [hoveredId, setHoveredId] = useState(null);
  const [activeWaveIdx, setActiveWaveIdx] = useState(0);

  const hoveredNode = PIPELINE_NODES.find((node) => node.id === hoveredId) || null;
  const activeStage = hoveredNode || PIPELINE_NODES[activeWaveIdx] || PIPELINE_NODES[0];

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // Continuous flowing dashed conduits across every connector
        gsap.to('.pipeline-flow-dash', {
          strokeDashoffset: -24,
          duration: 0.75,
          repeat: -1,
          ease: 'none',
        });

        // Staggered GPU SVG signal packets gliding horizontally from x=0 to x=31 inside viewBox(0..40)
        gsap.utils.toArray('.pipeline-flow-packet', containerRef.current).forEach((pkt, idx) => {
          gsap.fromTo(
            pkt,
            { x: 0, opacity: 0 },
            {
              repeat: -1,
              delay: idx * 0.24,
              ease: 'none',
              keyframes: [
                { opacity: 0, x: 0, duration: 0.1 },
                { opacity: 1, x: 16, duration: 0.55 },
                { opacity: 0, x: 31, duration: 0.35 },
              ],
            }
          );
        });

        // Staggered vertical SVG signal packets gliding downward from y=0 to y=14 inside viewBox(0..18)
        gsap.utils.toArray('.pipeline-flow-packet-v', containerRef.current).forEach((pkt, idx) => {
          gsap.fromTo(
            pkt,
            { y: 0, opacity: 0 },
            {
              repeat: -1,
              delay: idx * 0.24,
              ease: 'none',
              keyframes: [
                { opacity: 0, y: 0, duration: 0.1 },
                { opacity: 1, y: 7, duration: 0.55 },
                { opacity: 0, y: 14, duration: 0.35 },
              ],
            }
          );
        });

        // Continuous wave highlight progressing through Stages 01 -> 05
        const tracker = { idx: 0 };
        gsap.to(tracker, {
          idx: PIPELINE_NODES.length,
          duration: 5.5,
          repeat: -1,
          ease: 'none',
          onUpdate: () => {
            const nextIdx = Math.min(PIPELINE_NODES.length - 1, Math.floor(tracker.idx));
            setActiveWaveIdx((prev) => (prev === nextIdx ? prev : nextIdx));
          },
        });

        // Smooth ambient pulse traveling along the horizontal backbone line
        gsap.fromTo(
          '.pipeline-master-beam',
          { xPercent: -40, opacity: 0 },
          {
            keyframes: [
              { opacity: 0, xPercent: -40, duration: 0.2 },
              { opacity: 0.85, xPercent: 180, duration: 1.6 },
              { opacity: 0, xPercent: 420, duration: 1.4 },
            ],
            repeat: -1,
            ease: 'power1.inOut',
          }
        );
      });
    },
    { scope: containerRef }
  );

  const useSteppedOnly = compact;

  return (
    <div
      ref={containerRef}
      className={`@container relative overflow-hidden rounded-lg border border-[#27272a] bg-[#111113] ${
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
      }`}
    >
      {/* Header row with live active stage telemetry readout */}
      <div className="mb-4 flex flex-col gap-2.5 @4xl:flex-row @4xl:items-center @4xl:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#09090b] text-emerald-400">
            <DatabaseZap className="h-3.5 w-3.5" />
          </span>
          <span
            className={`font-semibold tracking-tight text-zinc-100 ${
              compact ? 'text-xs' : 'text-sm'
            }`}
          >
            Distributed Telemetry &amp; Agentic Triage Pipeline
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-emerald-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            FLOW ACTIVE
          </span>
        </div>

        <div className="flex min-w-0 items-start gap-2 rounded-md border border-[#27272a]/80 bg-[#09090b]/80 px-2.5 py-1.5 font-mono-tabular text-[11px] text-zinc-400 @4xl:items-center @4xl:border-0 @4xl:bg-transparent @4xl:p-0">
          <span className={`shrink-0 font-semibold ${activeStage.accentClass}`}>
            [{activeStage.step}]
          </span>
          <span className="leading-snug text-zinc-300 @4xl:max-w-md @4xl:truncate">
            {activeStage.detail}
          </span>
        </div>
      </div>

      {/* Wide Horizontal 5-Stage Conduit (>= 896px container width, e.g. Incidents Command Center) */}
      {!useSteppedOnly && (
        <div className="relative hidden @4xl:block">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-4 top-1/2 h-[2px] -translate-y-1/2 overflow-hidden bg-[#27272a]/70"
          >
            <div className="pipeline-master-beam h-full w-1/5 bg-emerald-400/50" />
          </div>

          <div className="relative z-10 flex items-stretch">
            {PIPELINE_NODES.map((node, index) => {
              const isHovered = hoveredId === node.id;
              const isWaveFocused = !hoveredId && activeWaveIdx === index;
              const highlighted = isHovered || isWaveFocused;
              const Icon = node.Icon;
              const connectorColor = CONNECTOR_COLORS[index] || '#10b981';

              return (
                <div key={node.id} className="flex min-w-0 flex-1 items-center">
                  <motion.div
                    role="button"
                    tabIndex={0}
                    onMouseEnter={() => setHoveredId(node.id)}
                    onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                    onFocus={() => setHoveredId(node.id)}
                    onBlur={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                    whileHover={{ y: -3 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                    className={`group relative flex h-full min-h-[128px] flex-1 cursor-pointer flex-col justify-between overflow-hidden rounded-lg border bg-[#09090b] p-3.5 @5xl:p-4 outline-none transition-colors ${
                      highlighted
                        ? `${node.borderHover} bg-[#18181b]`
                        : 'border-[#27272a] hover:border-[#3f3f46]'
                    }`}
                  >
                    <div
                      className={`absolute inset-x-0 top-0 h-[2px] transition-opacity duration-300 ${
                        node.barBg
                      } ${highlighted ? 'opacity-100' : 'opacity-20'}`}
                    />

                    <div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono-tabular text-[10px] font-semibold text-zinc-500">
                          STAGE {node.step}
                        </span>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#111113] transition-colors ${
                            highlighted ? node.accentClass : 'text-zinc-400'
                          }`}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                      </div>

                      <div className="mt-2.5 whitespace-nowrap text-[12.5px] font-semibold tracking-tight text-zinc-100 @5xl:text-[13px]">
                        {node.title}
                      </div>
                    </div>

                    <div className="mt-2 flex flex-col items-start gap-1.5 font-mono-tabular">
                      <span className={`whitespace-nowrap text-[11px] font-medium ${node.accentClass}`}>
                        {node.subtitle}
                      </span>
                      <span className="inline-flex whitespace-nowrap rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5 text-[9.5px] text-zinc-400">
                        {node.metric}
                      </span>
                    </div>
                  </motion.div>

                  {index < PIPELINE_NODES.length - 1 && (
                    <div
                      aria-hidden="true"
                      className="relative flex w-6 shrink-0 items-center justify-center @5xl:w-8"
                    >
                      <svg viewBox="0 0 40 20" className="h-5 w-full overflow-visible">
                        <line
                          x1="0"
                          y1="10"
                          x2="34"
                          y2="10"
                          stroke="#27272a"
                          strokeWidth="2"
                        />
                        <line
                          className="pipeline-flow-dash"
                          x1="0"
                          y1="10"
                          x2="34"
                          y2="10"
                          stroke={connectorColor}
                          strokeOpacity="0.8"
                          strokeDasharray="6 6"
                          strokeWidth="2"
                        />
                        <polyline
                          points="30,6 36,10 30,14"
                          fill="none"
                          stroke={connectorColor}
                          strokeWidth="1.75"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <circle
                          className="pipeline-flow-packet"
                          cx="2"
                          cy="10"
                          r="3.2"
                          fill={node.accent}
                        />
                      </svg>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Split-Column / Auth / Compact Stepped Signal Conduit (< 896px container width or compact) */}
      <div className={useSteppedOnly ? 'flex flex-col' : 'flex flex-col @4xl:hidden'}>
        {PIPELINE_NODES.map((node, index) => {
          const isHovered = hoveredId === node.id;
          const isWaveFocused = !hoveredId && activeWaveIdx === index;
          const highlighted = isHovered || isWaveFocused;
          const Icon = node.Icon;
          const connectorColor = CONNECTOR_COLORS[index] || '#10b981';

          return (
            <div key={node.id} className="flex flex-col">
              <motion.div
                role="button"
                tabIndex={0}
                onMouseEnter={() => setHoveredId(node.id)}
                onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                onFocus={() => setHoveredId(node.id)}
                onBlur={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                whileHover={{ x: 3 }}
                transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                className={`group relative flex cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-lg border bg-[#09090b] outline-none transition-colors ${
                  compact ? 'px-2.5 py-2' : 'px-3.5 py-2.5'
                } ${
                  highlighted
                    ? `${node.borderHover} bg-[#18181b]`
                    : 'border-[#27272a] hover:border-[#3f3f46]'
                }`}
              >
                {/* Left vertical active signal rail */}
                <div
                  className={`absolute inset-y-0 left-0 w-[2.5px] transition-opacity duration-300 ${
                    node.barBg
                  } ${highlighted ? 'opacity-100' : 'opacity-25'}`}
                />

                <div className="flex min-w-0 items-center gap-2.5 pl-1">
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#111113] transition-colors ${
                      highlighted ? node.accentClass : 'text-zinc-400'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </span>

                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="shrink-0 font-mono-tabular text-[10px] font-semibold text-zinc-500">
                      STAGE {node.step}
                    </span>
                    <span className="whitespace-nowrap text-xs font-semibold tracking-tight text-zinc-100">
                      {node.title}
                    </span>
                    <span
                      className={`whitespace-nowrap font-mono-tabular text-[11px] font-medium ${node.accentClass}`}
                    >
                      {node.subtitle}
                    </span>
                  </div>
                </div>

                <span className="shrink-0 whitespace-nowrap rounded border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-300">
                  {node.metric}
                </span>
              </motion.div>

              {/* Animated Vertical Flowing Conduit between stages */}
              {index < PIPELINE_NODES.length - 1 && (
                <div
                  aria-hidden="true"
                  className={`flex items-center ${compact ? 'h-3.5 pl-[21px]' : 'h-4 pl-[25px]'}`}
                >
                  <svg viewBox="0 0 16 18" className="h-full w-4 overflow-visible">
                    <line
                      x1="8"
                      y1="0"
                      x2="8"
                      y2="15"
                      stroke="#27272a"
                      strokeWidth="1.75"
                    />
                    <line
                      className="pipeline-flow-dash"
                      x1="8"
                      y1="0"
                      x2="8"
                      y2="15"
                      stroke={connectorColor}
                      strokeOpacity="0.85"
                      strokeDasharray="4 4"
                      strokeWidth="1.75"
                    />
                    <polyline
                      points="5,11 8,15 11,11"
                      fill="none"
                      stroke={connectorColor}
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle
                      className="pipeline-flow-packet-v"
                      cx="8"
                      cy="1"
                      r="2.4"
                      fill={node.accent}
                    />
                  </svg>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
