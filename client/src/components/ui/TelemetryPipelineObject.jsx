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

        // Staggered GPU SVG signal packets gliding from x=0 to x=30 inside viewBox(0..40)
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

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-lg border border-[#27272a] bg-[#111113] ${
        compact ? 'p-3.5' : 'p-5 sm:p-6'
      }`}
    >
      {/* Header row with live active stage telemetry readout */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-[#27272a] bg-[#09090b] text-emerald-400">
            <DatabaseZap className="h-3.5 w-3.5" />
          </span>
          <span
            className={`font-semibold tracking-tight text-zinc-100 ${
              compact ? 'text-xs' : 'text-sm'
            }`}
          >
            Distributed Telemetry &amp; Agentic Triage Pipeline
          </span>
          <span className="hidden items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium text-emerald-300 sm:inline-flex">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            FLOW ACTIVE
          </span>
        </div>

        <div className="flex min-w-0 items-center gap-2 font-mono-tabular text-[11px] text-zinc-400">
          <span className={`shrink-0 ${activeStage.accentClass}`}>[{activeStage.step}]</span>
          <span className="truncate max-w-md">{activeStage.detail}</span>
        </div>
      </div>

      {/* Main full-width horizontal flow rail + generous interactive stage nodes */}
      <div className="relative">
        {/* Matte obsidian backbone line + subtle traveling sweep bar behind desktop rail */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-1/2 hidden h-[2px] -translate-y-1/2 overflow-hidden bg-[#27272a]/70 md:block"
        >
          <div className="pipeline-master-beam h-full w-1/5 bg-emerald-400/50" />
        </div>

        <div className="relative z-10 flex flex-col gap-2.5 md:flex-row md:items-stretch md:gap-0">
          {PIPELINE_NODES.map((node, index) => {
            const isHovered = hoveredId === node.id;
            const isWaveFocused = !hoveredId && activeWaveIdx === index;
            const highlighted = isHovered || isWaveFocused;
            const Icon = node.Icon;
            const connectorColor = CONNECTOR_COLORS[index] || '#10b981';

            return (
              <div
                key={node.id}
                className="flex min-w-0 flex-1 flex-col md:flex-row md:items-center"
              >
                {/* Interactive Stage Card */}
                <motion.div
                  role="button"
                  tabIndex={0}
                  onMouseEnter={() => setHoveredId(node.id)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                  onFocus={() => setHoveredId(node.id)}
                  onBlur={() => setHoveredId((prev) => (prev === node.id ? null : prev))}
                  whileHover={{ y: -3 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                  className={`group relative flex-1 cursor-pointer overflow-hidden rounded-lg border bg-[#09090b] outline-none transition-colors ${
                    compact ? 'min-h-[86px] px-2.5 py-2.5' : 'min-h-[120px] p-4'
                  } ${
                    highlighted
                      ? `${node.borderHover} bg-[#18181b]`
                      : 'border-[#27272a] hover:border-[#3f3f46]'
                  }`}
                >
                  {/* Top progress signal bar illuminating when active */}
                  <div
                    className={`absolute inset-x-0 top-0 h-[2px] transition-opacity duration-300 ${
                      node.barBg
                    } ${highlighted ? 'opacity-100' : 'opacity-20'}`}
                  />

                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono-tabular text-[10px] font-semibold text-zinc-500">
                      STAGE {node.step}
                    </span>
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#111113] transition-colors ${
                        highlighted ? node.accentClass : 'text-zinc-400'
                      }`}
                    >
                      <Icon className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
                    </span>
                  </div>

                  <div
                    className={`mt-2 truncate font-semibold tracking-tight text-zinc-100 ${
                      compact ? 'text-[11px]' : 'text-[13px]'
                    }`}
                  >
                    {node.title}
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular">
                    <span
                      className={`truncate font-medium ${node.accentClass} ${
                        compact ? 'text-[10px]' : 'text-[11px]'
                      }`}
                    >
                      {node.subtitle}
                    </span>
                    {!compact && (
                      <span className="hidden rounded border border-[#27272a] bg-[#111113] px-1.5 py-0.5 text-[9px] text-zinc-400 xl:inline-block">
                        {node.metric}
                      </span>
                    )}
                  </div>
                </motion.div>

                {/* Animated Flow Connector Between Stages */}
                {index < PIPELINE_NODES.length - 1 && (
                  <>
                    {/* Desktop Horizontal Flowing SVG Conduit */}
                    <div
                      aria-hidden="true"
                      className={`relative hidden shrink-0 items-center justify-center md:flex ${
                        compact ? 'w-4' : 'w-8 xl:w-10'
                      }`}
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

                    {/* Mobile Vertical Connector */}
                    <div
                      aria-hidden="true"
                      className="mx-auto flex h-3.5 w-px items-center justify-center bg-[#27272a] md:hidden"
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${node.dotBg}`} />
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
