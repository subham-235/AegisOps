import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { ScrollToPlugin } from 'gsap/ScrollToPlugin';
import {
  ArrowRight,
  Check,
  Copy,
  FileText,
  Layers,
  ShieldAlert,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { toast } from 'sonner';
import { landingMedia } from 'virtual:landing-media';
import { useAuth } from '../context/AuthContext.jsx';
import { TelemetryPipelineObject } from '../components/ui/TelemetryPipelineObject.jsx';
import { SpotlightCard } from '../components/ui/SpotlightCard.jsx';
import { LivePulseBeacon } from '../components/ui/LivePulseBeacon.jsx';
import { LiveSceneOverlay } from '../components/ui/LiveSceneOverlay.jsx';
import { AiThinkingWave } from '../components/ui/AiThinkingWave.jsx';
import { StatusBadge } from '../components/ui/StatusBadge.jsx';
import {
  AI_PIPELINE_LAYERS,
  ARCHITECTURE_PILLARS,
  COPILOT_CITATIONS,
  CORE_CAPABILITIES,
  HERO_METRICS,
  RAW_BURST_ALERTS,
  SDK_SNIPPET,
} from './landingData.js';

gsap.registerPlugin(useGSAP, ScrollTrigger, ScrollToPlugin);

function resolveLandingAsset(files, stem, folderPrefix) {
  const match = files.find((name) => name.toLowerCase().startsWith(`${stem.toLowerCase()}.`));
  return match ? `${folderPrefix}/${match}` : null;
}

const HERO_VIDEO = resolveLandingAsset(landingMedia.videos, 'hero-telemetry', '/landing-media/videos');
const WARROOM_VIDEO = resolveLandingAsset(
  landingMedia.videos,
  'warroom-walkthrough',
  '/landing-media/videos'
);
const HERO_IMAGE =
  resolveLandingAsset(landingMedia.images, 'hero-warroom', '/landing-media') ||
  '/landing-media/hero-warroom.jpg';
const RAG_IMAGE =
  resolveLandingAsset(landingMedia.images, 'rag-vector-lattice', '/landing-media') ||
  '/landing-media/rag-vector-lattice.jpg';
const CLUSTER_IMAGE =
  resolveLandingAsset(landingMedia.images, 'distributed-cluster', '/landing-media') ||
  '/landing-media/distributed-cluster.jpg';
const CHAOS_IMAGE =
  resolveLandingAsset(landingMedia.images, 'chaos-fault-storm', '/landing-media') ||
  '/landing-media/chaos-fault-storm.jpg';

const NAV_LINKS = [
  { id: '#collapse', label: 'Deduplication' },
  { id: '#pipeline-section', label: '4-Layer AI' },
  { id: '#capabilities', label: 'Capabilities' },
  { id: '#warroom', label: '@aegis Copilot' },
  { id: '#architecture', label: 'SDK & Scale' },
];

export function LandingPage() {
  const { isAuthenticated, user, organization } = useAuth();
  const rootRef = useRef(null);
  const progressBarRef = useRef(null);
  const pipelinePinRef = useRef(null);
  const pipelineStRef = useRef(null);

  const [activeLayer, setActiveLayer] = useState(0);
  const [copiedSdk, setCopiedSdk] = useState(false);

  const { contextSafe } = useGSAP(
    () => {
      const mm = gsap.matchMedia();

      mm.add(
        {
          isDesktop: '(min-width: 1024px)',
          isMobile: '(max-width: 1023px)',
          reduceMotion: '(prefers-reduced-motion: reduce)',
        },
        (context) => {
          const { reduceMotion, isDesktop } = context.conditions;

          if (reduceMotion) {
            gsap.set(
              '.gsap-hero-item, .gsap-batch-card, .gsap-storm-chip, .gsap-unified-incident, .gsap-parallax-frame, .gsap-sdk-reveal',
              {
                autoAlpha: 1,
                x: 0,
                y: 0,
                scale: 1,
              }
            );
            if (progressBarRef.current) {
              gsap.set(progressBarRef.current, { scaleX: 0 });
            }
            return;
          }

          // Top scroll progress hairline synced to document scroll depth
          if (progressBarRef.current) {
            gsap.fromTo(
              progressBarRef.current,
              { scaleX: 0 },
              {
                scaleX: 1,
                ease: 'none',
                scrollTrigger: {
                  trigger: rootRef.current,
                  start: 'top top',
                  end: 'bottom bottom',
                  scrub: true,
                },
              }
            );
          }

          // Above-the-fold Hero timeline choreography (no arbitrary delays)
          const heroTl = gsap.timeline({
            defaults: { duration: 0.65, ease: 'power3.out' },
          });

          heroTl
            .from('.gsap-hero-badge', { autoAlpha: 0, y: 12 }, 0)
            .from('.gsap-hero-title', { autoAlpha: 0, y: 22 }, '<0.08')
            .from('.gsap-hero-sub', { autoAlpha: 0, y: 16 }, '<0.09')
            .from('.gsap-hero-actions', { autoAlpha: 0, y: 14 }, '<0.08')
            .from('.gsap-hero-metric', { autoAlpha: 0, y: 14, stagger: 0.06 }, '<0.08')
            .from('.gsap-hero-visual', { autoAlpha: 0, y: 24, scale: 0.985 }, '<0.06');

          // Gentle scroll parallax depth on the Hero media frame
          gsap.fromTo(
            '.gsap-hero-visual-inner',
            { yPercent: -2.5, scale: 0.99 },
            {
              yPercent: 4,
              scale: 1.015,
              ease: 'none',
              scrollTrigger: {
                trigger: '#hero-section',
                start: 'top top',
                end: 'bottom top',
                scrub: 0.7,
              },
            }
          );

          // Section 2: Scrubbed alert-storm funnel collapsing into a single cluster
          const collapseTl = gsap.timeline({
            scrollTrigger: {
              trigger: '#collapse',
              start: 'top 76%',
              end: 'bottom 68%',
              scrub: 0.65,
            },
          });

          collapseTl
            .fromTo(
              '.gsap-storm-chip',
              { x: 0, scale: 1, autoAlpha: 1 },
              {
                x: isDesktop ? 28 : 0,
                scale: 0.96,
                autoAlpha: 0.82,
                stagger: 0.06,
                ease: 'none',
              },
              0
            )
            .fromTo(
              '.gsap-funnel-beam',
              { scaleX: 0.25, opacity: 0.35 },
              { scaleX: 1, opacity: 1, ease: 'none' },
              0
            )
            .fromTo(
              '.gsap-unified-incident',
              { y: 18, scale: 0.95, autoAlpha: 0.55 },
              { y: 0, scale: 1, autoAlpha: 1, ease: 'none' },
              0.1
            );

          // Section 3: Desktop Pinned 4-Layer AI Pipeline vs Clean Mobile Scroll
          if (isDesktop && pipelinePinRef.current) {
            const layerTl = gsap.timeline({
              scrollTrigger: {
                trigger: pipelinePinRef.current,
                pin: true,
                pinSpacing: true,
                start: 'top 64px',
                end: '+=1400',
                scrub: 0.55,
                onUpdate: (self) => {
                  const idx = Math.min(
                    AI_PIPELINE_LAYERS.length - 1,
                    Math.floor(self.progress * AI_PIPELINE_LAYERS.length)
                  );
                  setActiveLayer((prev) => (prev === idx ? prev : idx));
                },
              },
            });

            pipelineStRef.current = layerTl.scrollTrigger;

            layerTl.fromTo(
              '.gsap-pipeline-rail',
              { scaleY: 0.12 },
              { scaleY: 1, ease: 'none', duration: 1 },
              0
            );
          } else {
            pipelineStRef.current = null;
            ScrollTrigger.batch('.gsap-pipeline-step', {
              start: 'top 84%',
              once: true,
              onEnter: (batch) =>
                gsap.fromTo(
                  batch,
                  { autoAlpha: 0, y: 20 },
                  { autoAlpha: 1, y: 0, duration: 0.5, stagger: 0.1, ease: 'power3.out' }
                ),
            });
          }

          // Section 4: Batched bento card entrance reveals
          gsap.set('.gsap-batch-card', { autoAlpha: 0, y: 22 });
          ScrollTrigger.batch('.gsap-batch-card', {
            interval: 0.1,
            batchMax: 3,
            start: 'top 90%',
            once: true,
            onEnter: (batch) =>
              gsap.to(batch, {
                autoAlpha: 1,
                y: 0,
                duration: 0.55,
                stagger: 0.08,
                ease: 'power3.out',
                overwrite: true,
              }),
          });

          // Section 5 & 6: Subtle scroll parallax on technical artwork + SDK reveal
          gsap.utils.toArray('.gsap-parallax-frame').forEach((frame) => {
            gsap.fromTo(
              frame,
              { yPercent: -4 },
              {
                yPercent: 4,
                ease: 'none',
                scrollTrigger: {
                  trigger: frame,
                  start: 'top bottom',
                  end: 'bottom top',
                  scrub: 0.7,
                },
              }
            );
          });

          gsap.from('.gsap-sdk-reveal', {
            autoAlpha: 0,
            y: 22,
            stagger: 0.1,
            duration: 0.6,
            ease: 'power3.out',
            scrollTrigger: {
              trigger: '#architecture',
              start: 'top 88%',
              once: true,
            },
          });
        }
      );
    },
    { scope: rootRef }
  );

  const handleScrollTo = contextSafe((targetId) => {
    gsap.to(window, {
      duration: 0.75,
      ease: 'power3.inOut',
      scrollTo: { y: targetId, offsetY: 64 },
    });
  });

  const handleSelectLayer = contextSafe((idx) => {
    setActiveLayer(idx);
    const st = pipelineStRef.current;
    if (st) {
      const targetProgress = (idx + 0.15) / AI_PIPELINE_LAYERS.length;
      const targetScroll = st.start + (st.end - st.start) * Math.min(0.95, targetProgress);
      gsap.to(window, {
        duration: 0.6,
        ease: 'power2.out',
        scrollTo: { y: targetScroll },
      });
    }
  });

  const handleCopySdk = async () => {
    try {
      await navigator.clipboard.writeText(SDK_SNIPPET);
      setCopiedSdk(true);
      toast.success('SDK integration snippet copied');
      setTimeout(() => setCopiedSdk(false), 1800);
    } catch {
      toast.error('Clipboard permission unavailable');
    }
  };

  const currentLayer = AI_PIPELINE_LAYERS[activeLayer] || AI_PIPELINE_LAYERS[0];
  const pipelineVisualByKey = {
    chaos: { src: CHAOS_IMAGE, variant: 'chaos-storm' },
    hero: { src: HERO_IMAGE, variant: 'hero-warroom' },
    rag: { src: RAG_IMAGE, variant: 'rag-lattice' },
    cluster: { src: CLUSTER_IMAGE, variant: 'cluster-streams' },
  };
  const currentPipelineVisual =
    pipelineVisualByKey[currentLayer.mediaKey] || pipelineVisualByKey.rag;

  return (
    <div ref={rootRef} className="min-h-screen overflow-x-clip bg-[#09090b] text-zinc-100">
      {/* Sticky Obsidian Top Chrome + Live GSAP Scroll Progress Rail */}
      <header className="sticky top-0 z-40 border-b border-[#27272a] bg-[#09090b]">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/overview" className="flex items-center gap-2 text-zinc-100">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#27272a] bg-[#18181b] text-emerald-400">
                <ShieldAlert className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm font-semibold tracking-tight">AegisOps</span>
            </Link>
            <span className="hidden rounded border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-400 sm:inline-block">
              SRE COMMAND // v2.0
            </span>
          </div>

          <nav className="hidden items-center gap-5 md:flex" aria-label="Landing sections">
            {NAV_LINKS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => handleScrollTo(item.id)}
                className="text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {isAuthenticated ? (
              <>
                <span className="hidden font-mono-tabular text-[11px] text-zinc-400 lg:inline">
                  {organization?.name || user?.email}
                </span>
                <Link
                  to="/"
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                >
                  Command Center
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3f3f46] hover:bg-[#18181b]"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                >
                  Start Workspace
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </div>
        </div>

        {/* Hardware-accelerated horizontal scroll indicator */}
        <div
          ref={progressBarRef}
          className="h-[2px] w-full origin-left bg-emerald-500"
          style={{ transform: 'scaleX(0)' }}
          aria-hidden="true"
        />
      </header>

      {/* SECTION 1: HERO STAGING */}
      <section
        id="hero-section"
        className="bg-dot-grid relative border-b border-[#27272a] py-14 sm:py-20"
      >
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div className="space-y-6 lg:col-span-6">
              <div className="gsap-hero-item gsap-hero-badge inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="emerald" label="AUTONOMOUS INCIDENT ENGINE" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  PGVECTOR + BULLMQ
                </span>
              </div>

              <h1 className="gsap-hero-item gsap-hero-title text-3xl font-semibold tracking-tight text-zinc-100 sm:text-4xl lg:text-[2.75rem] lg:leading-[1.12]">
                Turn alert storms into verified root causes before on-call drowns.
              </h1>

              <p className="gsap-hero-item gsap-hero-sub max-w-xl text-sm leading-relaxed text-zinc-400 sm:text-base">
                AegisOps ingests microservice crashes in under 15ms, collapses semantically identical
                errors using local 384d ONNX vectors, investigates runbooks via Hybrid RAG + Groq
                Llama 3.3, and guards every remediation behind PostgreSQL row locks.
              </p>

              <div className="gsap-hero-item gsap-hero-actions flex flex-wrap items-center gap-3">
                {isAuthenticated ? (
                  <Link
                    to="/"
                    className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                  >
                    Open Live Incidents
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <Link
                    to="/register"
                    className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                  >
                    Launch Free Org Workspace
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                )}

                <button
                  type="button"
                  onClick={() => handleScrollTo('#pipeline-section')}
                  className="inline-flex items-center gap-2 rounded-md border border-[#27272a] bg-[#111113] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-[#3f3f46] hover:bg-[#18181b] cursor-pointer"
                >
                  Inspect 4-Layer Pipeline
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-2 sm:grid-cols-4">
                {HERO_METRICS.map((metric) => (
                  <div
                    key={metric.label}
                    className="gsap-hero-item gsap-hero-metric rounded-md border border-[#27272a] bg-[#111113] px-3 py-2.5"
                  >
                    <div className="font-mono-tabular text-[10px] uppercase tracking-wider text-zinc-500">
                      {metric.label}
                    </div>
                    <div className={`mt-1 font-mono-tabular text-sm font-semibold ${metric.accent}`}>
                      {metric.value}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Right Hero Media Showcase Frame (auto-switches if hero-telemetry.mp4 is dropped in) */}
            <div className="gsap-hero-item gsap-hero-visual lg:col-span-6">
              <div className="gsap-hero-visual-inner overflow-hidden rounded-lg border border-[#27272a] bg-[#111113]">
                <div className="flex items-center justify-between border-b border-[#27272a] bg-[#18181b] px-3.5 py-2">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    <span className="h-2 w-2 rounded-full bg-amber-400" />
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    <span className="ml-1.5 font-mono-tabular text-[11px] text-zinc-400">
                      {HERO_VIDEO ? 'live-stream // hero-telemetry.mp4' : 'command // war-room-topology'}
                    </span>
                  </div>
                  <StatusBadge value="RESOLVED" />
                </div>

                <div className="relative aspect-video w-full overflow-hidden bg-[#09090b]">
                  {HERO_VIDEO ? (
                    <video
                      src={HERO_VIDEO}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <>
                      <img
                        src={HERO_IMAGE}
                        alt="AegisOps telemetry console collapsing alert spikes into one verified root cause"
                        className="h-full w-full object-cover"
                      />
                      <LiveSceneOverlay variant="hero-warroom" />
                    </>
                  )}
                </div>

                <div className="grid grid-cols-3 divide-x divide-[#27272a] border-t border-[#27272a] bg-[#111113] px-2 py-2.5 text-center">
                  <div>
                    <div className="font-mono-tabular text-[10px] text-zinc-500">BURST INGEST</div>
                    <div className="font-mono-tabular text-xs font-semibold text-rose-400">
                      202 Accepted
                    </div>
                  </div>
                  <div>
                    <div className="font-mono-tabular text-[10px] text-zinc-500">DEDUP THRESHOLD</div>
                    <div className="font-mono-tabular text-xs font-semibold text-indigo-400">
                      cos &gt;= 0.85
                    </div>
                  </div>
                  <div>
                    <div className="font-mono-tabular text-[10px] text-zinc-500">LOCK SAFETY</div>
                    <div className="font-mono-tabular text-xs font-semibold text-emerald-400">
                      Zero Races
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: SCRUBBED ALERT-STORM COLLAPSE STORY */}
      <section id="collapse" className="border-b border-[#27272a] bg-[#09090b] py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-rose-400">
              01 // TWO-STAGE DEDUPLICATION
            </span>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
              Four different crash messages. One root-cause incident.
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-zinc-400">
              When PostgreSQL connection slots run dry, different microservices throw differently
              worded exceptions. Scroll to see stack normalization and local HNSW vector matching
              collapse alert floods under <code className="text-zinc-200">pg_advisory_xact_lock</code>.
            </p>
          </div>

          <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            {/* Incoming Burst Stack Cards */}
            <div className="space-y-2.5 lg:col-span-5">
              {RAW_BURST_ALERTS.map((alert) => (
                <div
                  key={alert.id}
                  className={`gsap-storm-chip rounded-md border border-[#27272a] bg-[#111113] p-3 ${alert.offset}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-tabular text-[11px] font-medium text-zinc-300">
                      {alert.service}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono-tabular text-[10px] font-medium ${alert.tone}`}
                    >
                      {alert.code}
                    </span>
                  </div>
                  <p className="mt-1.5 truncate font-mono-tabular text-xs text-zinc-400">
                    {alert.msg}
                  </p>
                </div>
              ))}
            </div>

            {/* Scrubbed Vector Merge Connector */}
            <div className="flex flex-col items-center justify-center gap-2 py-2 lg:col-span-2">
              <div className="rounded border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[10px] uppercase tracking-wider text-indigo-300">
                ONNX 384d &gt;= 0.85
              </div>
              <div
                className="gsap-funnel-beam h-[2px] w-24 origin-center bg-emerald-500 lg:w-full"
                aria-hidden="true"
              />
              <div className="font-mono-tabular text-[10px] text-zinc-500">
                4 BURSTS -&gt; 1 INCIDENT
              </div>
            </div>

            {/* Consolidated Single Incident Cluster */}
            <div className="lg:col-span-5">
              <SpotlightCard className="gsap-unified-incident p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <StatusBadge value="CRITICAL" />
                    <StatusBadge value="INVESTIGATING" />
                  </div>
                  <span className="font-mono-tabular text-[11px] text-emerald-400">
                    CLUSTERED x4
                  </span>
                </div>

                <h3 className="mt-4 text-base font-semibold text-zinc-100">
                  PostgreSQL connection pool exhaustion across checkout path
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Deterministic SHA-256 fingerprint checked first; fallback pgvector cosine index
                  merged cross-service symptoms atomically inside one transaction.
                </p>

                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#27272a] pt-3 font-mono-tabular text-[11px]">
                  <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
                    <span className="block text-[10px] text-zinc-500">CONCURRENCY LOCK</span>
                    <span className="text-zinc-200">pg_advisory_xact_lock</span>
                  </div>
                  <div className="rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1.5">
                    <span className="block text-[10px] text-zinc-500">EMAIL DEDUP LOCK</span>
                    <span className="text-emerald-400">1 page / incident</span>
                  </div>
                </div>
              </SpotlightCard>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 3: PINNED 4-LAYER AI PIPELINE SHOWCASE */}
      <section
        id="pipeline-section"
        className="border-b border-[#27272a] bg-[#111113]/35 py-12 sm:py-16"
      >
        <div ref={pipelinePinRef} className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
            <div>
              <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-indigo-400">
                02 // ARCHITECTURE IN MOTION
              </span>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                Four decoupled layers from ingestion to closed-loop learning.
              </h2>
            </div>
            <div className="font-mono-tabular text-xs text-zinc-400">
              STAGE <span className="text-zinc-100">0{activeLayer + 1}</span> / 04
            </div>
          </div>

          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Left Stage Visual + Interactive SVG Telemetry */}
            <div className="space-y-3 lg:col-span-6">
              <div className="overflow-hidden rounded-lg border border-[#27272a] bg-[#111113]">
                <div className="flex items-center justify-between border-b border-[#27272a] bg-[#18181b] px-3.5 py-2">
                  <span className="font-mono-tabular text-[11px] text-zinc-300">
                    LAYER {currentLayer.step} // {currentLayer.badge}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {AI_PIPELINE_LAYERS.map((layer, idx) => (
                      <button
                        key={layer.step}
                        type="button"
                        onClick={() => handleSelectLayer(idx)}
                        className={`h-1.5 rounded-full transition-all cursor-pointer ${
                          idx === activeLayer ? 'w-5 bg-emerald-400' : 'w-1.5 bg-zinc-700'
                        }`}
                        aria-label={`Jump to Layer ${layer.step}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="relative aspect-video w-full overflow-hidden bg-[#09090b]">
                  <img
                    src={currentPipelineVisual.src}
                    alt={currentLayer.title}
                    className="h-full w-full object-cover transition-opacity duration-300"
                  />
                  <LiveSceneOverlay
                    key={currentPipelineVisual.variant}
                    variant={currentPipelineVisual.variant}
                  />
                </div>
              </div>

              <TelemetryPipelineObject compact />
            </div>

            {/* Right Interactive Layer Steps with GSAP Progress Rail */}
            <div className="relative pl-5 lg:col-span-6">
              <div
                className="absolute bottom-2 left-1 top-2 w-[2px] bg-[#27272a]"
                aria-hidden="true"
              >
                <div
                  className="gsap-pipeline-rail h-full w-full origin-top bg-emerald-500"
                  style={{ transform: 'scaleY(0.25)' }}
                />
              </div>

              <div className="space-y-2">
                {AI_PIPELINE_LAYERS.map((layer, idx) => {
                  const isActive = idx === activeLayer;
                  return (
                    <button
                      key={layer.step}
                      type="button"
                      onClick={() => handleSelectLayer(idx)}
                      className={`gsap-pipeline-step block w-full rounded-lg border p-3 text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'border-zinc-500 bg-[#18181b]'
                          : 'border-[#27272a] bg-[#111113] hover:border-[#3f3f46]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`rounded border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider ${layer.badgeColor}`}
                        >
                          {layer.step} // {layer.badge}
                        </span>
                        {isActive && (
                          <span className="font-mono-tabular text-[10px] text-emerald-400">
                            ACTIVE STAGE
                          </span>
                        )}
                      </div>

                      <h3 className="mt-1.5 text-sm font-semibold text-zinc-100">{layer.title}</h3>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                        {layer.description}
                      </p>

                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {layer.tech.map((tag) => (
                          <span
                            key={tag}
                            className="rounded border border-[#27272a] bg-[#09090b] px-2 py-0.5 font-mono-tabular text-[10px] text-zinc-300"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: BATCHED CORE CAPABILITIES GRID */}
      <section id="capabilities" className="border-b border-[#27272a] bg-[#09090b] py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
              03 // PRODUCTION PRIMITIVES
            </span>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
              Built with raw SQL precision, explicit locks, and predictable failure recovery.
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {CORE_CAPABILITIES.map(({ Icon, tag, tagColor, title, description }) => (
              <SpotlightCard key={title} className="gsap-batch-card p-5">
                <div className="flex items-center justify-between">
                  <span className="flex h-8 w-8 items-center justify-center rounded-md border border-[#27272a] bg-[#18181b] text-zinc-200">
                    <Icon className="h-4 w-4" />
                  </span>
                  <span
                    className={`font-mono-tabular text-[10px] font-semibold tracking-wider ${tagColor}`}
                  >
                    {tag}
                  </span>
                </div>
                <h3 className="mt-4 text-sm font-semibold text-zinc-100">{title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">{description}</p>
              </SpotlightCard>
            ))}
          </div>
        </div>
      </section>

      {/* SECTION 5: @AEGIS WAR ROOM COPILOT & HYBRID RAG VISUAL */}
      <section id="warroom" className="border-b border-[#27272a] bg-[#111113]/30 py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
            {/* Interactive Grounded Copilot Preview Card */}
            <div className="space-y-4 lg:col-span-6">
              <div>
                <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-indigo-400">
                  04 // GROUNDED WAR ROOM COPILOT
                </span>
                <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
                  Ask <code className="text-indigo-400">@aegis</code> inside live incidents. Get
                  cited fixes, not hallucinations.
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  Responders mention <code className="text-zinc-200">@aegis</code> in Socket.io War
                  Room chat. The API runs Hybrid RRF across Markdown runbooks and closed-loop
                  postmortems, streaming Markdown fixes with exact source citations.
                </p>
              </div>

              <div className="rounded-lg border border-[#27272a] bg-[#111113] p-4">
                <div className="flex items-center justify-between border-b border-[#27272a] pb-3">
                  <AiThinkingWave label="@aegis grounded in 2 runbook chunks" />
                  <span className="font-mono-tabular text-[10px] text-emerald-400">
                    SOCKET.IO ROOM
                  </span>
                </div>

                <div className="mt-3 space-y-3">
                  <div className="rounded-md border border-[#27272a] bg-[#09090b] p-3">
                    <div className="font-mono-tabular text-[10px] text-zinc-500">
                      RESPONDER // SRE ON-CALL
                    </div>
                    <p className="mt-1 text-xs text-zinc-200">
                      @aegis why did payment-service exhaust pg_pool right after v2.18.4 deploy?
                    </p>
                  </div>

                  <div className="rounded-md border border-indigo-500/30 bg-indigo-500/5 p-3">
                    <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] text-indigo-300">
                      <Sparkles className="h-3 w-3" />
                      AEGIS COPILOT // HYBRID RRF RESPONSE
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
                      Release <code className="text-indigo-200">v2.18.4</code> increased per-worker
                      pool sizing above PgBouncer <code className="text-indigo-200">max_client_conn</code>.
                      Approve queued <code className="text-emerald-300">ROLLBACK_DEPLOYMENT</code>{' '}
                      or restart idle pool slots first.
                    </p>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {COPILOT_CITATIONS.map((cite) => (
                        <span
                          key={cite.title}
                          className="inline-flex items-center gap-1.5 rounded border border-[#27272a] bg-[#09090b] px-2 py-1 font-mono-tabular text-[10px] text-zinc-300"
                        >
                          <FileText className="h-3 w-3 text-indigo-400" />
                          <span>{cite.title}</span>
                          <span className="text-zinc-500">RRF {cite.score}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Visual Frame (auto-switches to warroom-walkthrough.mp4 if dropped in) */}
            <div className="lg:col-span-6">
              <div className="gsap-parallax-frame overflow-hidden rounded-lg border border-[#27272a] bg-[#111113]">
                <div className="flex items-center justify-between border-b border-[#27272a] bg-[#18181b] px-3.5 py-2">
                  <span className="font-mono-tabular text-[11px] text-zinc-400">
                    {WARROOM_VIDEO
                      ? 'demo // warroom-walkthrough.mp4'
                      : 'hybrid-rag // tsvector + 384d pgvector hnsw'}
                  </span>
                  <span className="font-mono-tabular text-[10px] text-indigo-400">
                    k = 60 RRF
                  </span>
                </div>
                <div className="relative aspect-video w-full overflow-hidden bg-[#09090b]">
                  {WARROOM_VIDEO ? (
                    <video
                      src={WARROOM_VIDEO}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <>
                      <img
                        src={RAG_IMAGE}
                        alt="Hybrid vector and lexical search converging into a verified root-cause node"
                        className="h-full w-full object-cover"
                      />
                      <LiveSceneOverlay variant="rag-lattice" />
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 6: ZERO-DEPENDENCY SDK & HORIZONTAL DOCKER ARCHITECTURE */}
      <section id="architecture" className="border-b border-[#27272a] bg-[#09090b] py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <div className="mb-10 max-w-2xl">
            <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-amber-400">
              05 // PRODUCTION SDK & TOPOLOGY
            </span>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl">
              Zero-dependency Node.js SDK backed by load-balanced containers.
            </h2>
          </div>

          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
            {/* Code Panel */}
            <div className="gsap-sdk-reveal overflow-hidden rounded-lg border border-[#27272a] bg-[#111113] lg:col-span-6">
              <div className="flex items-center justify-between border-b border-[#27272a] bg-[#18181b] px-4 py-2.5">
                <div className="flex items-center gap-2 font-mono-tabular text-xs text-zinc-200">
                  <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                  <span>sdk/src/index.js // aegisops-sdk</span>
                </div>
                <button
                  type="button"
                  onClick={handleCopySdk}
                  className="inline-flex items-center gap-1.5 rounded border border-[#27272a] bg-[#09090b] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100 cursor-pointer"
                >
                  {copiedSdk ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
              </div>
              <pre className="overflow-x-auto p-4 font-mono-tabular text-xs leading-relaxed text-zinc-300">
                <code>{SDK_SNIPPET}</code>
              </pre>
            </div>

            {/* Distributed Cluster Visual + Architecture Specs */}
            <div className="gsap-sdk-reveal space-y-4 lg:col-span-6">
              <div className="gsap-parallax-frame overflow-hidden rounded-lg border border-[#27272a] bg-[#111113]">
                <div className="flex items-center justify-between border-b border-[#27272a] bg-[#18181b] px-3.5 py-2">
                  <span className="font-mono-tabular text-[11px] text-zinc-400">
                    docker-compose // nginx + 2x api + 2x worker
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-emerald-400">
                    <Layers className="h-3 w-3" />
                    MULTI-REPLICA
                  </span>
                </div>
                <div className="relative aspect-video w-full overflow-hidden bg-[#09090b]">
                  <img
                    src={CLUSTER_IMAGE}
                    alt="Distributed AegisOps cluster with container replicas, queue channels, and database lock core"
                    className="h-full w-full object-cover"
                  />
                  <LiveSceneOverlay variant="cluster-streams" />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {ARCHITECTURE_PILLARS.map(({ Icon, label, detail }) => (
                  <div
                    key={label}
                    className="rounded-md border border-[#27272a] bg-[#111113] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-zinc-100">
                      <Icon className="h-3.5 w-3.5 text-zinc-400" />
                      <span>{label}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{detail}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 7: FINAL CTA & OBSIDIAN FOOTER */}
      <footer className="bg-dot-grid py-14 sm:py-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <SpotlightCard className="p-6 sm:p-8">
            <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div className="max-w-xl">
                <LivePulseBeacon color="emerald" label="READY FOR CHAOS VERIFICATION" />
                <h2 className="mt-3 text-xl font-semibold tracking-tight text-zinc-100 sm:text-2xl">
                  Provision your workspace and trigger a live outage storm in 60 seconds.
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400 sm:text-sm">
                  Create your multi-tenant organization, mint a scoped API key, run Chaos Lab
                  simulations, and watch LangChain ChatGroq + pgvector triage inside the War Room.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {isAuthenticated ? (
                  <Link
                    to="/chaos"
                    className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                  >
                    Open Chaos Lab
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/login"
                      className="rounded-md border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:border-[#3f3f46]"
                    >
                      Sign In
                    </Link>
                    <Link
                      to="/register"
                      className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                    >
                      Create Workspace
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </>
                )}
              </div>
            </div>
          </SpotlightCard>

          <div className="mt-8 flex flex-col items-start justify-between gap-3 border-t border-[#27272a] pt-6 text-xs text-zinc-500 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2 font-mono-tabular">
              <ShieldAlert className="h-3.5 w-3.5 text-emerald-400" />
              <span>AegisOps // Node.js 22 ESM · React 19 · pgvector · BullMQ · GSAP</span>
            </div>
            <div className="font-mono-tabular text-[11px] text-zinc-500">
              Media Folder: <code>client/public/landing-media/</code>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
