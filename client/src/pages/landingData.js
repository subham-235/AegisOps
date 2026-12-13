import {
  Activity,
  Bot,
  Cpu,
  Database,
  GitBranch,
  Layers,
  Lock,
  Mail,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';

export const HERO_METRICS = [
  { label: 'INGESTION LATENCY', value: '< 15ms', accent: 'text-emerald-400' },
  { label: 'EMBEDDING ENGINE', value: '384d ONNX', accent: 'text-indigo-400' },
  { label: 'HYBRID FUSION', value: 'RRF k = 60', accent: 'text-zinc-100' },
  { label: 'CONCURRENCY GUARD', value: 'FOR UPDATE', accent: 'text-amber-400' },
];

export const RAW_BURST_ALERTS = [
  {
    id: 'al-1',
    service: 'payment-service',
    code: 'ERR_POOL_EXHAUSTED',
    msg: 'too many clients already (pg_pool 20/20)',
    tone: 'text-rose-300 border-rose-500/35 bg-rose-500/10',
    offset: 'lg:-translate-x-4',
  },
  {
    id: 'al-2',
    service: 'payment-service',
    code: '53300_TOO_MANY_CONN',
    msg: 'remaining connection slots reserved for superuser',
    tone: 'text-rose-300 border-rose-500/35 bg-rose-500/10',
    offset: 'lg:translate-x-3',
  },
  {
    id: 'al-3',
    service: 'order-worker',
    code: 'TIMEOUT_ACQUIRE',
    msg: 'timeout acquiring pool connection after 5000ms',
    tone: 'text-amber-300 border-amber-500/35 bg-amber-500/10',
    offset: 'lg:-translate-x-2',
  },
  {
    id: 'al-4',
    service: 'api-gateway',
    code: '504_UPSTREAM',
    msg: 'upstream checkout timed out waiting for db slot',
    tone: 'text-amber-300 border-amber-500/35 bg-amber-500/10',
    offset: 'lg:translate-x-5',
  },
];

export const AI_PIPELINE_LAYERS = [
  {
    step: '01',
    badge: 'INGESTION GATE',
    badgeColor: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    title: 'Non-Blocking 202 Queue & Rate Limiting',
    description:
      'POST /api/v1/ingest verifies SHA-256 cached API keys, runs an atomic Redis ZSET sliding-window limiter, checks Idempotency-Key deduplication, and pushes priority jobs onto BullMQ.',
    tech: ['Redis ZSET', 'BullMQ Priority', 'NGINX :8080'],
    mediaKey: 'chaos',
  },
  {
    step: '02',
    badge: 'SEMANTIC DEDUP',
    badgeColor: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    title: 'Local 384d ONNX + PostgreSQL Locking',
    description:
      'Workers normalize stack traces and run Xenova/all-MiniLM-L6-v2 locally. Under PostgreSQL transaction advisory locks and HNSW cosine similarity (>= 0.85), burst noise collapses into one incident.',
    tech: ['pgvector HNSW', 'pg_advisory_xact_lock', 'Zero API Cost'],
    mediaKey: 'hero',
  },
  {
    step: '03',
    badge: 'AUTONOMOUS TRIAGE',
    badgeColor: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10',
    title: 'Semantic Cache + Hybrid RRF ReAct Loop',
    description:
      'Layer 3 checks 7-day semantic incident similarity (>= 0.90) first. On misses, LangChain ChatGroq (Llama 3.3 70B) inspects deployments, Redis velocity, and Hybrid TSVECTOR + pgvector RRF runbooks.',
    tech: ['LangChain ChatGroq', 'RRF k = 60', '7-Day LLM Cache'],
    mediaKey: 'rag',
  },
  {
    step: '04',
    badge: 'HITL & LEARNING',
    badgeColor: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    title: 'Role-Gated Remediation & Auto-Postmortems',
    description:
      'Destructive actions wait for ADMIN/RESPONDER sign-off under SELECT ... FOR UPDATE concurrency protection. Resolved outages generate Markdown postmortems embedded right back into Hybrid RAG.',
    tech: ['SELECT FOR UPDATE', 'Closed-Loop RAG', 'BullMQ SMTP Paging'],
    mediaKey: 'cluster',
  },
];

export const CORE_CAPABILITIES = [
  {
    Icon: Zap,
    tag: 'GATEWAY',
    tagColor: 'text-emerald-400',
    title: 'Deterministic 202 Ingest',
    description:
      'Per-org Redis sliding-window ZSET rate limits and Idempotency-Key guards keep PostgreSQL shielded from outage storms.',
  },
  {
    Icon: Cpu,
    tag: 'EMBEDDINGS',
    tagColor: 'text-indigo-400',
    title: 'In-Process ONNX 384d Vectors',
    description:
      'Runs Xenova/all-MiniLM-L6-v2 directly inside worker processes—zero external embedding bills or rate limits.',
  },
  {
    Icon: Database,
    tag: 'HYBRID RAG',
    tagColor: 'text-indigo-400',
    title: 'TSVECTOR + HNSW Fusion',
    description:
      'Matches exact error tokens and paraphrased outage symptoms inside one parameterized SQL Reciprocal Rank Fusion query.',
  },
  {
    Icon: Bot,
    tag: 'COPILOT',
    tagColor: 'text-indigo-400',
    title: '@aegis War Room Q&A',
    description:
      'Mention @aegis in live incident rooms for Markdown engineering guidance backed by clickable Runbook and Postmortem citations.',
  },
  {
    Icon: Lock,
    tag: 'GUARDRAILS',
    tagColor: 'text-amber-400',
    title: 'Strict HITL Concurrency',
    description:
      'PostgreSQL row locks (FOR UPDATE) prevent double-claim or double-execution races across horizontally scaled API replicas.',
  },
  {
    Icon: Mail,
    tag: 'ON-CALL',
    tagColor: 'text-rose-400',
    title: 'Deduplicated Email & DLQ Replay',
    description:
      'Redis NX locks prevent notification spam while BullMQ pages ADMIN/RESPONDER teammates and exposes failed jobs for inspection.',
  },
];

export const COPILOT_CITATIONS = [
  { title: 'PgBouncer Connection Exhaustion Runbook', type: 'RUNBOOK', score: '0.0321' },
  { title: 'INC-0988 Checkout Pool Exhaustion Postmortem', type: 'POSTMORTEM', score: '0.0294' },
];

export const SDK_SNIPPET = `import express from 'express';
import { initAegisOps, expressErrorHandler, flush } from 'aegisops-sdk';

initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY,
  baseUrl: 'https://aegisops.company.internal',
  service: 'checkout-api',
  environment: 'production',
});

const app = express();
// Your API routes...
app.use(expressErrorHandler()); // SHA-256 idempotency + retry w/ jitter

process.on('SIGTERM', async () => {
  await flush(3000);
  process.exit(0);
});`;

export const ARCHITECTURE_PILLARS = [
  {
    Icon: Layers,
    label: 'NGINX :8080 -> api-1 & api-2',
    detail: 'Stateless Express replicas bridged by @socket.io/redis-adapter',
  },
  {
    Icon: GitBranch,
    label: 'Isolated Tenant Workspaces',
    detail: 'Every query scoped by org_id with invite-link onboarding & RBAC',
  },
  {
    Icon: Activity,
    label: 'Redis Cloud aegisops: Prefix',
    detail: 'Compact BullMQ retention & velocity counters with zero key collision',
  },
  {
    Icon: ShieldCheck,
    label: 'Zero-Dependency Node 22+ SDK',
    detail: 'Native fetch, AbortSignal.timeout & uncaughtException capture',
  },
  {
    Icon: Terminal,
    label: 'Live Chaos & Load Lab',
    detail: 'Inject outage storms, inspect pg pool metrics & replay DLQ jobs',
  },
];
