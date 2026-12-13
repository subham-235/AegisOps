import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  Cpu,
  GitBranch,
  KeyRound,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { useGsapScrollChoreography } from '../hooks/useGsapScrollChoreography.js';
import { resolveMediaSlot } from '../utils/mediaManifest.js';
import { LivePulseBeacon } from './ui/LivePulseBeacon.jsx';
import { ObsidianMediaFrame } from './ui/ObsidianMediaFrame.jsx';
import { SpotlightCard } from './ui/SpotlightCard.jsx';
import { TelemetryPipelineObject } from './ui/TelemetryPipelineObject.jsx';

const HIGHLIGHTS = [
  {
    Icon: GitBranch,
    tag: 'DEDUP ENGINE',
    tagColor: 'text-emerald-400',
    title: '2-Stage Alert Correlation',
    description:
      'PostgreSQL advisory locks + 384d ONNX pgvector similarity collapse burst storms into 1 incident.',
  },
  {
    Icon: Cpu,
    tag: 'HYBRID RRF',
    tagColor: 'text-indigo-400',
    title: 'Hybrid RRF Runbook Retrieval',
    description:
      'Parallel TSVECTOR lexemes + HNSW vectors fused with Reciprocal Rank Fusion (k = 60).',
  },
  {
    Icon: ShieldCheck,
    tag: 'HITL LOCKS',
    tagColor: 'text-amber-400',
    title: 'Human-in-the-Loop Guardrails',
    description:
      'Role-gated action approvals under SELECT FOR UPDATE with closed-loop postmortem indexing.',
  },
];

const SECURITY_PILLARS = [
  {
    Icon: Lock,
    title: 'Strict Org Isolation (org_id)',
    detail:
      'Every PostgreSQL table, Socket.io room (`org:${orgId}`), Redis ZSET limiter, and Hybrid RAG index is cryptographically scoped by JWT claims.',
    badge: 'MULTI-TENANT',
  },
  {
    Icon: KeyRound,
    title: 'Invite-Code Team Onboarding',
    detail:
      'Admins generate 7-day company invite links assigning RESPONDER, VIEWER, or ADMIN roles atomically inside a single database transaction.',
    badge: 'RBAC READY',
  },
  {
    Icon: Terminal,
    title: 'Scoped aegis_live Ingestion Keys',
    detail:
      'Microservices send high-throughput crashes with SHA-256 cached API keys and deterministic idempotency headers in < 15ms.',
    badge: 'SHA-256 CACHE',
  },
];

export function AuthShowcaseShell({ mode = 'login', children }) {
  const { rootRef, progressBarRef, scrollToSection } = useGsapScrollChoreography();

  const authVaultMedia = resolveMediaSlot({
    videoStem: 'auth-showcase',
    imageStem: 'auth-tenant-vault',
    fallbackImage: '/landing-media/auth-tenant-vault.jpg',
  });

  const ragLatticeMedia = resolveMediaSlot({
    videoStem: 'runbooks-rag',
    imageStem: 'rag-vector-lattice',
    fallbackImage: '/landing-media/rag-vector-lattice.jpg',
  });

  return (
    <div ref={rootRef} className="min-h-screen overflow-x-clip bg-[#09090b] text-zinc-100">
      {/* Sticky Obsidian Navigation Bar + GSAP Scroll Hairline */}
      <header className="sticky top-0 z-40 border-b border-[#27272a] bg-[#09090b]">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link to="/overview" className="flex items-center gap-2 text-zinc-100">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#27272a] bg-[#18181b] text-emerald-400">
                <ShieldAlert className="h-3.5 w-3.5" />
              </span>
              <span className="text-sm font-semibold tracking-tight">AegisOps</span>
            </Link>
            <span className="hidden rounded border border-[#27272a] bg-[#111113] px-2 py-0.5 font-mono-tabular text-[10px] text-emerald-400 sm:inline-block">
              AUTH // {mode === 'register' ? 'WORKSPACE ONBOARDING' : 'COMMAND ACCESS'}
            </span>
          </div>

          <nav className="hidden items-center gap-5 md:flex" aria-label="Auth overview sections">
            <button
              type="button"
              onClick={() => scrollToSection('#auth-hero')}
              className="text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100 cursor-pointer"
            >
              Pipeline
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('#auth-security')}
              className="text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100 cursor-pointer"
            >
              Tenant Security
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('#auth-copilot')}
              className="text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100 cursor-pointer"
            >
              Hybrid RAG
            </button>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link
              to="/overview"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#27272a] bg-[#111113] px-2.5 py-1 font-mono-tabular text-[11px] text-zinc-300 transition-colors hover:border-[#3f3f46] hover:text-zinc-100"
            >
              <ArrowLeft className="h-3 w-3" />
              Overview
            </Link>
          </div>
        </div>

        <div
          ref={progressBarRef}
          className="h-[2px] w-full origin-left bg-emerald-500"
          style={{ transform: 'scaleX(0)' }}
          aria-hidden="true"
        />
      </header>

      {/* Main Split Grid: Scroll Storytelling Left + Sticky Auth Form Right */}
      <div className="bg-dot-grid">
        <div className="mx-auto grid max-w-6xl grid-cols-1 items-start gap-10 px-4 py-10 sm:px-6 lg:grid-cols-12 lg:py-14">
          {/* Right Auth Form Column appears first on mobile, sticky on Desktop */}
          <aside className="order-1 flex justify-center lg:order-2 lg:col-span-5 lg:sticky lg:top-20">
            <div className="gsap-hero-item w-full max-w-[390px]">{children}</div>
          </aside>

          {/* Left Scroll-Animated SRE Engineering Column */}
          <main className="order-2 space-y-14 pb-10 lg:order-1 lg:col-span-7">
            {/* Section 1: Hero & Interactive Pipeline */}
            <section id="auth-hero" className="space-y-6">
              <div className="gsap-hero-item inline-flex items-center gap-3 rounded-md border border-[#27272a] bg-[#111113] px-3 py-1.5">
                <LivePulseBeacon color="emerald" label="MULTI-TENANT SRE COMMAND" />
                <span className="h-3 w-px bg-[#27272a]" aria-hidden="true" />
                <span className="font-mono-tabular text-[11px] text-zinc-400">
                  PGVECTOR + BULLMQ
                </span>
              </div>

              <div>
                <h1 className="gsap-hero-item text-2xl font-semibold tracking-tight text-zinc-100 sm:text-3xl lg:text-[2.15rem] lg:leading-[1.15]">
                  Autonomous incident triage built for high-throughput teams.
                </h1>
                <p className="gsap-hero-item mt-2.5 max-w-xl text-sm leading-relaxed text-zinc-400">
                  Ingest microservice crashes in under 15ms, deduplicate noisy bursts with local
                  384d ONNX embeddings, and collaborate inside live Socket.io War Rooms with
                  citation-backed <code className="text-indigo-300">@aegis</code> RAG answers.
                </p>
              </div>

              <div className="gsap-hero-item">
                <TelemetryPipelineObject />
              </div>

              <div className="gsap-hero-item">
                <ObsidianMediaFrame
                  media={authVaultMedia}
                  chromeLabel={
                    authVaultMedia.hasVideo
                      ? 'live // auth-showcase.mp4'
                      : 'security // multi-tenant-vault-isolation'
                  }
                  badgeSlot={
                    <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-300">
                      ORG SCOPED
                    </span>
                  }
                  alt="Matte obsidian multi-tenant workspace isolation and key conduits"
                  footerStats={[
                    { label: 'JWT ACCESS', value: '15m Rotation', accent: 'text-emerald-400' },
                    { label: 'RBAC TIERS', value: 'ADMIN / RESP / VIEW', accent: 'text-zinc-200' },
                    { label: 'INGEST GATE', value: '< 15ms 202', accent: 'text-indigo-400' },
                  ]}
                />
              </div>
            </section>

            {/* Section 2: Batched Core Capabilities */}
            <section id="auth-security" className="gsap-scrub-section space-y-5 border-t border-[#27272a] pt-10">
              <div>
                <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
                  01 // ARCHITECTURAL GUARANTEES
                </span>
                <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-zinc-100">
                  Engineered for zero alert bloat and zero lock races.
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {HIGHLIGHTS.map(({ Icon, tag, tagColor, title, description }) => (
                  <SpotlightCard key={title} className="gsap-batch-card p-3.5">
                    <div className="flex items-center justify-between">
                      <Icon className="h-4 w-4 text-zinc-300" />
                      <span className={`font-mono-tabular text-[9px] font-semibold ${tagColor}`}>
                        {tag}
                      </span>
                    </div>
                    <h3 className="mt-2.5 text-xs font-semibold text-zinc-100">{title}</h3>
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">{description}</p>
                  </SpotlightCard>
                ))}
              </div>

              <div className="space-y-2.5">
                {SECURITY_PILLARS.map(({ Icon, title, detail, badge }) => (
                  <div
                    key={title}
                    className="gsap-batch-card flex items-start gap-3 rounded-lg border border-[#27272a] bg-[#111113] p-4"
                  >
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#27272a] bg-[#18181b] text-zinc-300">
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-zinc-100">{title}</h3>
                        <span className="rounded border border-[#27272a] bg-[#09090b] px-1.5 py-0.5 font-mono-tabular text-[10px] text-zinc-400">
                          {badge}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-zinc-400">{detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Section 3: Hybrid RAG Preview on Scroll */}
            <section id="auth-copilot" className="gsap-scrub-section space-y-5 border-t border-[#27272a] pt-10">
              <div>
                <span className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-indigo-400">
                  02 // INSTANT KNOWLEDGE RETRIEVAL
                </span>
                <h2 className="mt-1.5 text-xl font-semibold tracking-tight text-zinc-100">
                  From PostgreSQL crash to closed-loop Markdown postmortem.
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-zinc-400">
                  Upload Markdown runbooks once. Resolved incidents automatically embed new
                  postmortem chunks into <code className="text-indigo-300">runbook_chunks</code> so
                  future alerts surface past fixes immediately.
                </p>
              </div>

              <ObsidianMediaFrame
                media={ragLatticeMedia}
                chromeLabel={
                  ragLatticeMedia.hasVideo
                    ? 'rag // runbooks-rag.mp4'
                    : 'rag // tsvector + 384d hnsw vector fusion'
                }
                badgeSlot={
                  <span className="rounded border border-indigo-500/35 bg-indigo-500/10 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-indigo-300">
                    RRF k = 60
                  </span>
                }
                alt="Hybrid RAG lattice merging keyword lexemes and 384d vectors"
              />
            </section>
          </main>
        </div>
      </div>
    </div>
  );
}
