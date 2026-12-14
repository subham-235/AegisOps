# AegisOps — Multi-Tenant AI Site Reliability Engineering & Incident Command Platform

[![Node.js](https://img.shields.io/badge/Node.js-22%2B%20ESM-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon%20%2B%20pgvector-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Redis](https://img.shields.io/badge/Redis%20Cloud-BullMQ%20%2B%20Pub%2FSub-DC382D?style=flat-square&logo=redis&logoColor=white)](https://bullmq.io/)
[![LangChain](https://img.shields.io/badge/LangChain-Groq%20llama--3.3--70b-1C3C3C?style=flat-square)](https://groq.com/)
[![Socket.io](https://img.shields.io/badge/Socket.io-Redis%20Adapter-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io/)
[![SDK](https://img.shields.io/badge/SDK-aegisops--sdk%20Zero--Dep-10B981?style=flat-square)](sdk/README.md)
[![Docker](https://img.shields.io/badge/Docker-NGINX%20Load%20Balanced-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

AegisOps is a production-engineered, **100% Modern JavaScript (ESM)** multi-tenant incident response and log intelligence platform built exclusively with `.js` and `.jsx` modules and raw parameterized `pg` SQL queries. Combining high-speed asynchronous crash ingestion, PostgreSQL advisory & row-level locking, local ONNX embeddings, Hybrid RAG, autonomous LangChain + Groq SRE agents, Human-in-the-Loop (HITL) remediation, real-time Socket.io War Rooms, and a Platform Super Admin governance plane, AegisOps turns noisy alert floods into cited root-cause diagnoses in seconds.

---

## Why AegisOps? (Problem & Engineering Impact)

When a database connection pool exhausts or a bad hotfix deploys in production, downstream microservices fire bursts of differently worded stack traces across telemetry pipelines within seconds:

- **Traditional Error Trackers** write synchronously to the database on the ingestion HTTP path, fracture paraphrased crashes (*"too many clients already"* vs. *"remaining connection slots are reserved"*) into dozens of noisy tickets, and flood on-call engineers with redundant paging emails.
- **How AegisOps Solves It:**
  1. **Decoupled `202 Accepted` Ingestion Gate:** Validates SHA-256-hashed `aegis_live_...` API keys via a 60-second Redis cache (`aegisops:apikey:<hash>`), enforces immediate tenant suspension checks, runs atomic Redis Sorted-Set sliding-window rate limiting and `SET NX` idempotency deduplication, increments per-service error velocity, and enqueues prioritized BullMQ jobs (`aegisops:bull:ingest-alerts`) with zero synchronous PostgreSQL writes on the hot path.
  2. **2-Stage Race-Free Alert Correlation:** Background BullMQ workers serialize bursts using PostgreSQL `pg_advisory_xact_lock` + `SELECT ... FOR UPDATE`, merging exact normalized stack signatures and semantically similar crashes (local 384d `Xenova/all-MiniLM-L6-v2` + `pgvector` HNSW cosine similarity `>= 0.46`) into **one unified incident**.
  3. **Hybrid RAG + Autonomous `ReAct` Diagnosis:** Checks a Neon `pgvector` Semantic LLM Cache (`>= 0.90` over 7 days) first; on cache miss, executes a LangChain `ChatGroq` (`llama-3.3-70b-versatile`) agent equipped with SQL Reciprocal Rank Fusion (`TSVECTOR` + `pgvector`, $k = 60$), recent deployment lookup, cross-service error correlation, and Redis error-velocity inspection.
  4. **Safe Human-in-the-Loop (HITL) Remediation & Closed-Loop Postmortems:** Never mutates infrastructure autonomously—queues `PENDING_APPROVAL` action proposals (`RESTART_POOL`, `ROLLBACK_DEPLOYMENT`, `SCALE_WORKERS`) gated by `ADMIN`/`RESPONDER` RBAC and `SELECT ... FOR UPDATE` locks, and automatically embeds blameless Markdown postmortems (`source_type = 'POSTMORTEM'`) back into `runbook_chunks` on incident resolution.

---

## Architecture Diagrams

### 1. End-to-End Distributed System Architecture

```mermaid
graph TD
    SDK["Microservices / aegisops-sdk / k6"] -->|"POST /api/v1/ingest (x-api-key, Idempotency-Key)"| NGINX["NGINX Gateway (:8080)"]
    Browser["SRE Teams & Super Admin UI (React 19)"] -->|"REST + WebSocket /socket.io/ + /super-admin"| NGINX

    NGINX -->|"Round-Robin /api/ & /socket.io/"| API1["Express API Replica 1 (:5000)"]
    NGINX -->|"Round-Robin /api/ & /socket.io/"| API2["Express API Replica 2 (:5000)"]

    API1 <-->|"Socket.io Adapter, Auth Refresh, Rate Limit, Idempotency"| REDIS["Redis Cloud (aegisops:* prefix)"]
    API2 <-->|"Socket.io Adapter, Auth Refresh, Rate Limit, Idempotency"| REDIS

    API1 -->|"Enqueue Prioritized Jobs"| QINGEST["BullMQ: ingest-alerts / ai-triage / notify-email"]
    API2 -->|"Enqueue Prioritized Jobs"| QINGEST
    API1 <-->|"Queue Depths, Retries, Org Suspension Sync"| SA["Super Admin Control Plane (/super-admin)"]

    QINGEST --> WORKER["BullMQ Worker Fleet + Local ONNX (all-MiniLM-L6-v2 384d)"]
    WORKER -->|"Dedup, pgvector HNSW, TSVECTOR FTS, HITL Locks"| PG["Neon PostgreSQL (pgvector + FOR UPDATE + audit_logs)"]
    WORKER -->|"Pub/Sub: aegisops:realtime:events & DLQ"| REDIS
    WORKER <-->|"LangChain ChatGroq (llama-3.3-70b-versatile)"| GROQ["Groq LLM API"]
    WORKER -->|"Deduplicated Paging (Redis NX Lock)"| SMTP["Nodemailer SMTP / Safe Dry-Run"]
```

### 2. Alert Deduplication & Hybrid RAG (Reciprocal Rank Fusion) Pipeline

```mermaid
flowchart LR
    subgraph CORR["Stage 1-2: Alert Correlation (worker/src/processors/alert.processor.js)"]
        A1["Incoming BullMQ Alert Job"] --> A2{"Idempotency Key Exists?"}
        A2 -->|"Yes"| A3["Skip Duplicate Safely"]
        A2 -->|"No"| A4["Stack Normalizer (sig_sha256) + ONNX 384d Embedder"]
        A4 --> A5["pg_advisory_xact_lock + FOR UPDATE (30m Window)"]
        A5 --> A6{"Exact Signature Match OR Cosine Sim >= 0.46?"}
        A6 -->|"Yes"| A7["Merge: alert_count + 1, version + 1"]
        A6 -->|"No"| A8["INSERT OPEN Incident -> Enqueue ai-triage & notify-email"]
    end

    subgraph RAG["Hybrid RAG Retrieval (TSVECTOR + pgvector SQL RRF, k = 60)"]
        R1["Agent / @aegis Copilot Query"] --> R2["CTE 1: websearch_to_tsquery + ts_rank_cd (GIN Top 15)"]
        R1 --> R3["CTE 2: pgvector Cosine Distance (HNSW Top 15)"]
        R2 --> R4["SQL FULL OUTER JOIN on chunk id"]
        R3 --> R4
        R4 --> R5["Score = 1/(60 + kw_rank) + 1/(60 + vec_rank)"]
        R5 --> R6["Top Grounded Runbook & Postmortem Chunks"]
    end
```

### 3. Autonomous Triage, Email Paging, Copilot & HITL Sequence

```mermaid
sequenceDiagram
    autonumber
    participant App as "Microservice (aegisops-sdk)"
    participant API as "Express API (:5000)"
    participant Worker as "BullMQ Worker + ONNX"
    participant Groq as "LangChain ChatGroq"
    participant Mail as "Email Worker (nodemailer)"
    participant SRE as "ADMIN / RESPONDER (War Room)"

    App->>API: POST /api/v1/ingest (Idempotency-Key sdk_sha256)
    API-->>App: 202 Accepted with jobId (under 15ms)
    Worker->>Worker: Deduplicate & Open Incident (pg_advisory_xact_lock + FOR UPDATE)
    Worker->>Mail: Enqueue INCIDENT_OPENED (SET NX EX 3600 lock)
    Mail-->>SRE: Paged Email (Opted-in ADMIN & RESPONDER only, VIEWER excluded)

    Worker->>Worker: Check Neon pgvector Semantic LLM Cache (sim >= 0.90 over 7d)
    alt Cache Miss
        Worker->>Groq: ReAct Loop (max 5 steps) + Stream AI_AGENT_STEP
        Groq->>Worker: Hybrid RAG Runbooks, Deployments, Correlated Errors, Velocity
        Worker-->>SRE: Socket.io Live Trace + Diagnosis + HITL Card (PENDING_APPROVAL)
    end

    SRE->>API: POST /api/v1/incidents/:id/messages (@aegis how do I verify?)
    API-->>SRE: Grounded Copilot Reply + Cited RRF Chunks

    SRE->>API: POST /api/v1/incidents/:id/actions/:actionId/approve
    API->>Worker: Execute Action + Version Check (FOR UPDATE) + audit_logs
    SRE->>API: PATCH /api/v1/incidents/:id/status (RESOLVED)
    API->>Worker: Enqueue ai-postmortem and index POSTMORTEM in runbook_chunks
```

---

## Platform Capabilities & Subsystems

### Multi-Tenant Workspaces, RBAC & Bounded Redis Guards
- Strict `org_id` isolation across every parameterized `pg` query, team onboarding invite codes (`org_invites`), `ADMIN` / `RESPONDER` / `VIEWER` role enforcement, `bcryptjs` user password hashing, short-lived JWT access tokens + Redis refresh tokens (`aegisops:refresh:<userId>`), and tenant-scoped Socket.io rooms (`org:<orgId>`).
- Scoped `aegis_live_<48_hex>` API keys (`crypto.randomBytes(24)`) generated once, hashed with fast **SHA-256** (`server/src/utils/apiKey.js`) for indexed $O(\log N)$ lookups, and cached in Redis (`aegisops:apikey:<keyHash>`, 60s TTL).
- HTTP auth and ingestion routes wrap Redis operations in `runRedisCommand(..., 1500)` (`server/src/db/redis.js`) so transient Redis Cloud drops fail fast or gracefully degrade rather than stalling requests until NGINX returns `504`.

### Zero-Dependency `aegisops-sdk` (`sdk/`)
Pure Node.js `>=22.0.0` ESM library built strictly on native `fetch`, `AbortSignal.timeout`, and `node:crypto` (zero external runtime dependencies and no top-level `await`, supporting both ESM `import` and Node 22+ `require()`). Features deterministic `sdk_<sha256>` idempotency keys, jittered exponential backoff on `408`/`429`/`5xx`, immediate abort on permanent `4xx`, non-blocking `inFlight` tracking with `flush()`, optional `captureUncaught` hooks, and 4-arg Express middleware:

```js
import express from 'express';
import {
  initAegisOps,
  captureAlert,
  expressErrorHandler,
  flush,
} from './sdk/src/index.js';

initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY,
  baseUrl: 'http://localhost:8080',
  service: 'checkout-api',
  captureUncaught: true,
});

const app = express();
// ... routes ...
app.use(expressErrorHandler()); // Reports 5xx errors with route, method & stack trace

await captureAlert({
  severity: 'WARNING',
  message: 'Payment retry queue approaching threshold',
});

process.on('SIGTERM', async () => {
  await flush(5_000);
  process.exit(0);
});
```

### Platform Super Admin Control Plane (`/super-admin`)
Unlocked strictly for identities configured in `SUPER_ADMIN_EMAILS` via `requireSuperAdmin` (`server/src/middleware/requireSuperAdmin.js`) and `server/src/routes/superAdmin.js`:
- **Cross-Tenant Telemetry & Probes (`GET /api/v1/super-admin/overview`, `/tenants`):** Global org, user, active key, incident, and 24h alert metrics alongside live PostgreSQL `SELECT 1` and Redis `PING` latency probes plus BullMQ queue counts (`ingest-alerts`, `ai-triage`, `notify-email`).
- **Workspace Suspension Kill Switch (`PATCH /api/v1/super-admin/tenants/:orgId/suspend`):** Atomically flips `organizations.is_suspended` in PostgreSQL, records an audit entry, and syncs `aegisops:org:suspended:<orgId>` in Redis so `requireApiKey` immediately rejects suspended tenant ingestion with HTTP `403`.
- **Global Key Revocation & Queue Recovery:** Evicts active API keys platform-wide (`DELETE /api/v1/super-admin/api-keys/:keyId`) and retries up to 50 failed BullMQ jobs (`POST /api/v1/super-admin/queues/:queueName/retry-failed`).

### Obsidian Precision SRE Control Room (`client/`)
- Built with **React 19 + Vite + Tailwind CSS v4** in a matte obsidian surface hierarchy (`#09090b` → `#111113` → `#18181b`, `1px` `#27272a` hairlines, tabular `JetBrains Mono` readouts).
- **Motion & Interactive Tooling:** Uses `motion`, `@number-flow/react` telemetry counters, `@formkit/auto-animate` live feed lists, `cmdk` **`⌘K`** Command Palette (`CommandPalette.jsx`), `recharts` 1-minute error-velocity graphs (`generate_series`), **`react-resizable-panels`** split War Room command center (`WarRoomPage.jsx`), `sonner` dark toasts, `vaul` mobile drawer (`Layout.jsx`), `react-markdown` + `remark-gfm`, and GSAP choreography + interactive SVG packet overlays (`LiveSceneOverlay.jsx` inside `ObsidianMediaFrame.jsx` and container-aware `TelemetryPipelineObject.jsx`).
- **Chaos Lab & DLQ Studio (`/chaos`):** Triggers 4 fault scenarios (`BAD_DEPLOY_DB_EXHAUSTION`, `CASCADE_OUTAGE`, `RECURRING_CACHE_HIT`, `ALERT_STORM_BURST`), inspects live Neon PG pool / Redis memory / BullMQ depths, and repairs/replays poisoned jobs from `dead-letter-alerts`.

---

## Repository Structure

```text
AegisOps/
├── client/                  # React 19 + Vite + Tailwind CSS v4 Control Room (.jsx/.js)
│   ├── Dockerfile           # Multi-stage Vite build -> NGINX production container
│   └── src/
│       ├── components/      # AuthShowcaseShell, Layout, CommandPalette, LiveSceneOverlay, War Room components
│       └── pages/           # LandingPage, LoginPage, RegisterPage, DashboardPage, WarRoomPage, RunbooksPage, ChaosPage, SettingsPage, SuperAdminPage
├── server/                  # Stateless Express API + Socket.io Redis Adapter (.js)
│   ├── Dockerfile
│   └── src/
│       ├── ai/              # Local ONNX embeddings, Hybrid RAG search, @aegis Copilot
│       ├── db/              # Parameterized pg pool, withTransaction(), runRedisCommand(), migrations
│       ├── middleware/      # Auth/RBAC, requireSuperAdmin, API key Redis cache & suspension gate, ZSET rate limiter, idempotency
│       ├── queues/          # BullMQ producers (ingest-alerts, ai-triage, ai-postmortem, notify-email, dlq)
│       └── routes/          # auth, org, users, apiKeys, services, runbooks, incidents, ingest, chaos, dlq, superAdmin
├── worker/                  # Standalone BullMQ Worker Fleet (.js)
│   ├── Dockerfile
│   └── src/
│       ├── ai/              # Semantic LLM cache, LangChain ChatGroq ReAct agent & tools, postmortems
│       ├── processors/      # 2-stage stack-trace + pgvector alert deduplicator (FOR UPDATE)
│       ├── services/        # nodemailer HTML/text email dispatcher + dry-run fallback
│       └── workers/         # emailWorker (Redis NX deduplication locks)
├── sdk/                     # Zero-dependency Node.js >=22 `aegisops-sdk` package (.js)
│   ├── package.json
│   ├── src/index.js
│   ├── test-sdk.js          # Live ingestion & idempotency verification test
│   └── example-app.js       # Runnable demo microservice on port 4000
├── nginx/nginx.conf         # Round-robin API load balancer + WebSocket Upgrade + SPA fallback
├── load-tests/              # k6 spike load-test suite (ingest-spike.js)
├── docs/                    # Architecture guides & INTERVIEW_WALKTHROUGH.md
└── docker-compose.yml       # 2 API replicas (api-1, api-2) + Worker + NGINX gateway (:8080)
```

---

## Local Quickstart & Deployment Guide

### Prerequisites
- **Node.js `>= 22.0.0`** and **Docker Desktop** (for containerized deployment)
- **PostgreSQL 16+ with `pgvector`** ([Neon PostgreSQL](https://neon.tech/) free tier works out of the box)
- **Redis** ([Redis Cloud](https://redis.io/cloud/) free 30 MB / 30-connection tier; all keys and BullMQ queues use the `aegisops:` prefix)
- **Groq API Key** (`GROQ_API_KEY` from [console.groq.com](https://console.groq.com/)) for `llama-3.3-70b-versatile`
- *(Optional)* `SUPER_ADMIN_EMAILS=you@example.com` in `server/.env` and Gmail App Password (`SMTP_USER`, `SMTP_PASS`) for email alerts

### 1. Environment Configuration & Database Migrations

```powershell
Copy-Item server\.env.example server\.env
Copy-Item worker\.env.example worker\.env
```

Review [`.env.docker.example`](.env.docker.example) and populate `DATABASE_URL`, `REDIS_URL`, JWT secrets, `GROQ_API_KEY`, and optionally `SUPER_ADMIN_EMAILS`. Then run PostgreSQL and `pgvector` schema migrations:

```bash
npm --prefix server install
npm --prefix server run db:migrate
npm --prefix server run db:migrate:ai
```

### 2. Docker Compose Quickstart (Horizontally Scaled Cluster)

```bash
docker compose up --build -d
docker compose ps
npm --prefix server run verify:cluster
```

- **Control Room UI & NGINX Gateway:** `http://localhost:8080`
- **Cluster Verification:** `GET http://localhost:8080/api/v1/health` alternates `X-AegisOps-Instance` cleanly across `api-1` and `api-2`.
- **Connection Budget Note:** [docker-compose.yml](docker-compose.yml) runs `2` API replicas (`PG_POOL_MAX: "5"`) and `1` worker replica (`WORKER_CONCURRENCY: "6"`, `PG_POOL_MAX: "5"`) so the entire cluster stays safely below Neon and Redis Cloud's shared 30-connection free-tier cap.

### 3. SDK Verification & Microservice Demo (`sdk/`)

1. Sign up at `http://localhost:8080/register`, open **Settings** (`/settings`), and generate an `aegis_live_...` API key.
2. Run the integration test and sample Express service (`PORT=4000`):

```bash
cd sdk

# Verify captureException, captureAlert, flush(), HTTP 202 jobId, and retry idempotency
AEGISOPS_API_KEY=aegis_live_your_key npm test

# Start sample checkout microservice on http://localhost:4000
AEGISOPS_API_KEY=aegis_live_your_key npm run demo
```

Trigger a live `500` crash captured automatically by `expressErrorHandler()`:

```bash
curl -X POST http://localhost:4000/checkout
```

### 4. Local Non-Docker Development & Load Testing

```bash
# Terminal 1 — Express API + Socket.io (:5000)
npm --prefix server install && npm --prefix server run dev

# Terminal 2 — Standalone BullMQ Worker Fleet
npm --prefix worker install && npm --prefix worker run dev

# Terminal 3 — React 19 Vite Dev Server (:5173, proxies /api and /socket.io to :5000)
npm --prefix client install && npm --prefix client run dev
```

Load benchmarks:

```bash
# Built-in zero-dependency Node benchmark (250 requests across 25 concurrent senders)
AEGISOPS_API_KEY=aegis_live_your_key npm --prefix server run loadtest:ingest

# k6 spike test (10 -> 40 VUs against /api/v1/ingest)
k6 run -e BASE_URL=http://localhost:8080 -e API_KEY=aegis_live_your_key load-tests/ingest-spike.js
```

### 5. Free-Tier Cloud Deployment Blueprint (Neon + Redis Cloud + Vercel + Render)

| Component | Recommended Host | Configuration Notes |
| --- | --- | --- |
| **PostgreSQL + Vectors** | **Neon PostgreSQL (Free Tier)** | Enables `pgvector` (`VECTOR(384)` HNSW) + `TSVECTOR` GIN full-text search indexes. |
| **Queues & Pub/Sub** | **Redis Cloud (Free 30 MB / 30 conns)** | Keys & queues strictly prefixed with `aegisops:`; vector cache remains in PostgreSQL to save Redis RAM. |
| **Frontend SPA** | **Vercel (`client/vercel.json`)** | Root Directory `client/`, build `npm run build`, output `dist/`. `client/vercel.json` handles SPA catch-all rewrites (`/(.*) -> /index.html`). Set `VITE_API_URL` (and optionally `VITE_SOCKET_URL`) to your Render backend URL. |
| **API + Embedded Worker** | **Render Free Web Service (`render.yaml`)** | Uses root `render.yaml` (`name: aegisops-api`, `RUN_EMBEDDED_WORKER=true`, `PG_POOL_MAX=5`, `WORKER_CONCURRENCY=4`) to boot Express, Socket.io, and all BullMQ workers in one Node process with graceful `SIGTERM` drain. Set `CORS_ORIGIN` to your Vercel domain plus `DATABASE_URL`, `REDIS_URL`, `GROQ_API_KEY`, `JWT_SECRET`, and `SUPER_ADMIN_EMAILS`. |

> [!TIP]
> See [`docs/INTERVIEW_WALKTHROUGH.md`](docs/INTERVIEW_WALKTHROUGH.md) for the **2-Minute Executive Pitch**, **6-Minute Live Demo Script**, and **10 Deep-Dive System Design Interview Q&As**.

---

## License & Disclaimer

Released under the [MIT License](LICENSE). AegisOps is provided `"as-is"` as a beta platform without warranty, SLA, or uptime guarantees. Do not transmit regulated, confidential, or sensitive personal data (such as payment card details, government identification numbers, or medical records) through sample deployments or telemetry payloads.
