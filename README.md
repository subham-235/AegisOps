# AegisOps — Multi-Tenant AI Site Reliability Engineering & Incident Command Platform

[![Node.js](https://img.shields.io/badge/Node.js-22%2B%20ESM-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org/)
[![React](https://img.shields.io/badge/React-19%20%2B%20Vite-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon%20%2B%20pgvector-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://github.com/pgvector/pgvector)
[![Redis](https://img.shields.io/badge/Redis%20Cloud-BullMQ%20%2B%20Pub%2FSub-DC382D?style=flat-square&logo=redis&logoColor=white)](https://bullmq.io/)
[![LangChain](https://img.shields.io/badge/LangChain-Groq%20llama--3.3--70b-1C3C3C?style=flat-square)](https://groq.com/)
[![Socket.io](https://img.shields.io/badge/Socket.io-Redis%20Adapter-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io/)
[![Docker](https://img.shields.io/badge/Docker-NGINX%20Cluster-2496ED?style=flat-square&logo=docker&logoColor=white)](https://www.docker.com/)

AegisOps is a production-engineered, **100% Modern JavaScript (ESM)** real-time incident response and log intelligence platform. Combining asynchronous crash ingestion, PostgreSQL concurrency control, local ONNX embeddings, Hybrid RAG, autonomous Groq SRE agents, Human-in-the-Loop (HITL) remediation, and live WebSocket War Rooms, AegisOps turns noisy alert floods into actionable root-cause diagnoses in seconds.

---

## Why AegisOps? (Problem & Engineering Impact)

When a database connection pool exhausts or a bad hotfix ships in production, downstream microservices blast hundreds of differently worded stack traces across on-call channels within seconds:

- **Traditional Error Trackers** overwhelm PostgreSQL synchronously on the HTTP request path, split paraphrased crashes (*"too many clients already"* vs. *"remaining connection slots are reserved"*) into dozens of duplicate tickets, and wake up entire teams with redundant emails.
- **How AegisOps Solves It:**
  1. **Decoupled `202 Accepted` Ingestion Gate:** Validates scoped `aegis_live_...` API keys via a 60-second Redis cache, enforces atomic Redis Sorted-Set sliding-window rate limits and `SET NX` idempotency keys, increments per-service velocity counters, and pushes prioritized jobs onto BullMQ (`aegisops:bull:ingest-alerts`) with zero synchronous PostgreSQL writes on the ingestion path.
  2. **2-Stage Race-Free Correlation:** Background worker replicas serialize concurrent bursts using PostgreSQL `pg_advisory_xact_lock` + `SELECT ... FOR UPDATE`, merging exact stack signatures and semantically similar crashes (local 384d `Xenova/all-MiniLM-L6-v2` + `pgvector` HNSW cosine similarity `>= 0.46`) into a single incident.
  3. **Hybrid RAG + Autonomous `ReAct` Diagnosis:** Checks a sub-50ms `pgvector` Semantic LLM Cache (`>= 0.90` over 7 days) first; on cache miss, runs a LangChain + Groq `llama-3.3-70b-versatile` `ReAct` agent equipped with SQL Reciprocal Rank Fusion (`TSVECTOR` + `pgvector`, $k = 60$), recent deployment correlation, cross-service error scanning, and Redis error velocity lookup.
  4. **Safe Human-in-the-Loop (HITL) Remediation & Self-Improving Knowledge Base:** Never runs destructive actions autonomously—queues `PENDING_APPROVAL` cards (`RESTART_POOL`, `ROLLBACK_DEPLOYMENT`, `SCALE_WORKERS`) requiring `ADMIN` or `RESPONDER` sign-off under `FOR UPDATE` locking, and auto-embeds blameless postmortems (`source_type = 'POSTMORTEM'`) back into `runbook_chunks` on incident resolution.

---

## Architecture Diagrams

### 1. End-to-End Distributed System Architecture

```mermaid
flowchart LR
    SDK["Microservices / aegisops-sdk / k6"] -->|"POST /api/v1/ingest (x-api-key, Idempotency-Key)"| NGINX["NGINX Reverse Proxy (:8080)"]
    Browser["Engineers (React 19 Control Room)"] -->|"REST + WebSocket /socket.io/"| NGINX

    NGINX -->|"Round-Robin /api/ & /socket.io/"| API1["Express API Replica 1 (:5000)"]
    NGINX -->|"Round-Robin /api/ & /socket.io/"| API2["Express API Replica 2 (:5000)"]

    API1 <-->|"@socket.io/redis-adapter + Rate Limit + Idempotency"| REDIS["Redis Cloud (aegisops:* prefix)"]
    API2 <-->|"@socket.io/redis-adapter + Rate Limit + Idempotency"| REDIS

    API1 -->|"Enqueue Jobs"| QINGEST["BullMQ: aegisops:bull:ingest-alerts"]
    API2 -->|"Enqueue Jobs"| QINGEST

    QINGEST --> W1["Worker Replica 1 + Local ONNX (all-MiniLM-L6-v2)"]
    QINGEST --> W2["Worker Replica 2 + Local ONNX (all-MiniLM-L6-v2)"]

    W1 -->|"Dedup + HNSW + FTS + HITL SQL"| PG["Neon PostgreSQL (pgvector + TSVECTOR + FOR UPDATE)"]
    W2 -->|"Dedup + HNSW + FTS + HITL SQL"| PG

    W1 <-->|"Queues: ai-triage, ai-postmortem, notify-email, DLQ"| REDIS
    W2 <-->|"Pub/Sub: aegisops:realtime:events"| REDIS

    W1 <-->|"LangChain ChatGroq (llama-3.3-70b-versatile)"| GROQ["Groq LLM API"]
    W2 -->|"Deduplicated Alerts (NX Lock)"| SMTP["Nodemailer SMTP / Dry-Run"]
```

### 2. Alert Deduplication & Hybrid RAG (Reciprocal Rank Fusion) Pipeline

```mermaid
flowchart TD
    Job["Incoming BullMQ Alert Job"] --> Idemp{"Step 0: Idempotency Key in alerts?"}
    Idemp -->|"Yes"| Skip["Skip Duplicate Safely"]
    Idemp -->|"No"| Norm["Deterministic Stack Normalizer (sig_sha256)"]

    Norm --> Embed["Local ONNX Embedder: Xenova/all-MiniLM-L6-v2 (384d)"]
    Embed --> AdvLock["PG Advisory Lock + SELECT ... FROM incidents FOR UPDATE (30m window)"]

    AdvLock --> Exact{"Exact normalized_signature Match?"}
    Exact -->|"Yes"| Merge["Increment alert_count & version = version + 1"]
    Exact -->|"No"| SemCheck{"pgvector Cosine Similarity >= 0.46?"}

    SemCheck -->|"Yes"| Merge
    SemCheck -->|"No"| NewInc["INSERT OPEN Incident + Enqueue ai-triage & notify-email"]

    Query["Agent / @aegis Copilot Query"] --> FTS["CTE 1: PostgreSQL websearch_to_tsquery + ts_rank_cd (GIN content_tsv, Top 15)"]
    Query --> Vec["CTE 2: pgvector Cosine Distance (HNSW VECTOR(384), Top 15)"]

    FTS --> Join["FULL OUTER JOIN on chunk id"]
    Vec --> Join
    Join --> RRF["Reciprocal Rank Fusion Score: 1/(60 + kw_rank) + 1/(60 + vec_rank)"]
    RRF --> TopChunks["Top Grounded Runbook & Postmortem Chunks"]
```

### 3. Autonomous Triage & Human-in-the-Loop Remediation Sequence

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
    API-->>App: 202 Accepted { jobId } (<15ms)
    Worker->>Worker: Deduplicate & Open Incident (FOR UPDATE)
    Worker->>Mail: Enqueue INCIDENT_OPENED (Redis NX 3600s lock)
    Mail-->>SRE: Paged Email (ADMIN & RESPONDER opted-in only)

    Worker->>Worker: Check Neon pgvector Semantic LLM Cache (>= 0.90)
    alt Cache Miss
        Worker->>Groq: ReAct Loop (up to 5 steps) + Stream AI_AGENT_STEP
        Groq->>Worker: Call Hybrid RAG, Deployments, Correlated Errors, Velocity
        Worker-->>SRE: Socket.io Live Trace + Diagnosis + HITL Card (PENDING_APPROVAL)
    end

    SRE->>API: POST /api/v1/incidents/:id/messages ("@aegis how do I verify?")
    API-->>SRE: Grounded Copilot Reply + Cited Runbook Scores

    SRE->>API: POST /api/v1/incidents/:id/actions/:actionId/approve
    API->>Worker: Execute Action + Audit Log + Version Check (FOR UPDATE)
    SRE->>API: PATCH /api/v1/incidents/:id/status (RESOLVED)
    API->>Worker: Enqueue ai-postmortem -> Generate & Embed POSTMORTEM in runbook_chunks
```

---

## Core Capabilities

- **Multi-Tenant Workspaces & RBAC:** Strict `org_id` isolation across all parameterized `pg` queries, company invite codes (`org_invites`), `ADMIN` / `RESPONDER` / `VIEWER` roles, `bcryptjs` password hashing, short-lived JWT access tokens + Redis-backed refresh tokens (`aegisops:refresh:<userId>`), and tenant-scoped Socket.io rooms (`org:<orgId>`).
- **Scoped Ingestion API Keys (`aegis_live_...`):** Stripe-style keys (`crypto.randomBytes(24)`) shown once on creation, stored as **SHA-256** hashes (`api_keys.key_hash`) for microsecond B-Tree lookups, and cached for 60 seconds in Redis (`aegisops:apikey:<keyHash>`).
- **Zero-Dependency `aegisops-sdk` (`sdk/`):** Pure Node.js >=22 ESM package (zero external dependencies, no top-level `await`, compatible with both ESM `import` and Node 22+ `require()`). Features deterministic `sdk_<sha256>` idempotency keys, jittered exponential backoff on `408/429/5xx`, immediate abort on permanent `4xx`, `AbortSignal.timeout`, graceful `flush()`, global `uncaughtException`/`unhandledRejection` hooks, and 4-arg Express error middleware (`expressErrorHandler()`).
- **Real-Time War Room & Live Copilot:** Live Recharts 1-minute error velocity area graph (backed by PostgreSQL `generate_series`), incident state machine (`OPEN`, `ACKNOWLEDGED`, `INVESTIGATING`, `RESOLVED`), multi-user War Room chat with inline Dark-Mode Markdown rendering (`react-markdown` + `remark-gfm`), and `@aegis` Copilot answers grounded in Hybrid RAG with clickable source citations.
- **Smart Incident Email Paging:** BullMQ `notify-email` queue backed by `nodemailer` and atomic Redis `SET aegisops:email-lock:<incidentId>:<eventType> 1 EX 3600 NX` locks so a 25-alert storm generates at most one alert email to opted-in `ADMIN`/`RESPONDER` teammates while excluding `VIEWER` accounts (with safe dry-run logging when SMTP credentials are omitted).
- **Chaos Engineering, DLQ Replay & Load Testing:** Interactive `/chaos` simulator with 4 scenarios (`BAD_DEPLOY_DB_EXHAUSTION`, `CASCADE_OUTAGE`, `RECURRING_CACHE_HIT`, `ALERT_STORM_BURST`), live Neon PG pool / Redis memory / BullMQ queue telemetry cards, poisoned Dead-Letter Queue (`dead-letter-alerts`) JSON repair & replay UI, plus `k6` (`load-tests/ingest-spike.js`) and Node benchmarks (`npm --prefix server run loadtest:ingest`).

---

## Repository Structure

```text
AegisOps/
├── client/                  # React 19 + Vite + Tailwind CSS v4 Control Room (.jsx/.js)
│   ├── Dockerfile           # Multi-stage Vite build -> NGINX production container
│   └── src/
│       ├── components/      # WarRoomChat, AgentPanel, CopilotMarkdown, PostmortemModal, etc.
│       └── pages/           # DashboardPage, WarRoomPage, RunbooksPage, ChaosPage, SettingsPage
├── server/                  # Stateless Express 5 API + Socket.io Redis Adapter (.js)
│   ├── Dockerfile
│   └── src/
│       ├── ai/              # Local ONNX embeddings, Hybrid RAG search, @aegis Copilot
│       ├── db/              # Parameterized pg pool, withTransaction(), SQL schema & migrations
│       ├── middleware/      # Auth/RBAC, API key Redis cache, sliding-window rate limiter, idempotency
│       ├── queues/          # BullMQ producers (ingest, ai-triage, ai-postmortem, dlq)
│       └── routes/          # auth, org, apiKeys, services, runbooks, incidents, ingest, dlq, chaos
├── worker/                  # Standalone BullMQ Worker Fleet (.js)
│   ├── Dockerfile
│   └── src/
│       ├── ai/              # Semantic LLM cache, LangChain ChatGroq agent & tools, postmortems
│       ├── processors/      # 2-stage stack-trace + pgvector alert deduplicator (FOR UPDATE)
│       ├── services/        # nodemailer HTML/text email dispatcher + dry-run fallback
│       └── workers/         # emailWorker (Redis NX deduplication locks)
├── sdk/                     # Zero-dependency Node.js `aegisops-sdk` package (.js)
│   ├── package.json
│   ├── src/index.js
│   ├── test-sdk.js          # Live ingestion & idempotency verification test
│   └── example-app.js       # Runnable demo microservice on port 4000
├── nginx/nginx.conf         # Round-robin API load balancer + WebSocket Upgrade + SPA fallback
├── load-tests/              # k6 spike load-test suite (ingest-spike.js)
├── docs/                    # Architecture notes & INTERVIEW_WALKTHROUGH.md
└── docker-compose.yml       # 2 API replicas + 2 Worker replicas + NGINX gateway (:8080)
```

---

## Quickstart Guide

### Prerequisites

- **Node.js `>= 22.0.0`** and **Docker Desktop** (for clustered deployment)
- **PostgreSQL 16+ with `pgvector`** (free managed [Neon PostgreSQL](https://neon.tech/) works out of the box)
- **Redis** (free 30 MB [Redis Cloud](https://redis.io/cloud/) instance; all AegisOps keys and BullMQ queues use the `aegisops:` prefix so a single free database can be shared safely)
- **Groq API Key** (`GROQ_API_KEY` from [console.groq.com](https://console.groq.com/)) for `llama-3.3-70b-versatile`
- *(Optional)* Gmail App Password for live SMTP paging (`SMTP_USER`, `SMTP_PASS`)

### 1. Configure Environment & Run Database Migrations

Copy the example environment templates and plug in your `DATABASE_URL`, `REDIS_URL`, JWT secrets, and `GROQ_API_KEY`:

```powershell
Copy-Item server\.env.example server\.env
Copy-Item worker\.env.example worker\.env
```

Review [`.env.docker.example`](.env.docker.example), then install server dependencies once locally to initialize the PostgreSQL schema and `pgvector` HNSW indexes:

```bash
npm --prefix server install
npm --prefix server run db:migrate
npm --prefix server run db:migrate:ai
```

### 2. Launch the Full Horizontally Scaled Docker Cluster

```bash
docker compose up --build -d
docker compose ps
npm --prefix server run verify:cluster
```

- **Control Room UI & NGINX Load Balancer:** `http://localhost:8080`
- **Health Check:** `GET http://localhost:8080/api/v1/health` (alternates `X-AegisOps-Instance` across `api-1` and `api-2`)
- **Redis Cloud Free-Tier Tip:** Running `2` API replicas + `2` worker replicas uses ~20–24 Redis clients (`maxclients: 30` on Redis Cloud free tier). If another project shares the same Redis instance, scale to 1 worker replica with `docker compose up -d --scale worker=1`.

### 3. Test & Run the `aegisops-sdk` Demo Microservice

1. Sign in at `http://localhost:8080/register`, open **Settings** (`/settings`), and generate a scoped `aegis_live_...` key.
2. Run the SDK integration test and example Express microservice (`PORT=4000`):

```bash
cd sdk

# Verify captureException, captureAlert, flush(), HTTP 202 jobId, and retry idempotency
AEGISOPS_API_KEY=aegis_live_your_key npm test

# Start the sample checkout microservice on http://localhost:4000
AEGISOPS_API_KEY=aegis_live_your_key npm run demo
```

Trigger an exception automatically caught by `expressErrorHandler()`:

```bash
curl -X POST http://localhost:4000/checkout
```

### 4. Local Development Without Docker (Alternative)

```bash
# Terminal 1 — API + Socket.io (:5000)
npm --prefix server install && npm --prefix server run dev

# Terminal 2 — BullMQ Worker Fleet
npm --prefix worker install && npm --prefix worker run dev

# Terminal 3 — React 19 Vite Dev Server (:5173)
npm --prefix client install && npm --prefix client run dev
```

### 5. Load Testing (`k6` & Node Benchmark)

```bash
# Built-in zero-dependency Node benchmark (250 requests across 25 concurrent senders)
AEGISOPS_API_KEY=aegis_live_your_key npm --prefix server run loadtest:ingest

# k6 spike test (10 -> 40 VUs against /api/v1/ingest)
k6 run -e BASE_URL=http://localhost:8080 -e API_KEY=aegis_live_your_key load-tests/ingest-spike.js
```

---

## Free-Tier Cloud Deployment Blueprint

To deploy AegisOps publicly without paid infrastructure:

| Component | Target Host | Notes |
| --- | --- | --- |
| **Database & Vectors** | **Neon PostgreSQL (Free Tier)** | `pgvector` pre-installed (`VECTOR(384)` HNSW + `TSVECTOR` GIN indexes). |
| **Queue & Pub/Sub** | **Redis Cloud (Free 30 MB / 30 conns)** | All keys prefixed `aegisops:`; vector cache kept in Postgres to save Redis RAM. |
| **Frontend SPA** | **Vercel** (`client/`) | Build command `npm run build`, output `dist`, set `VITE_API_URL` & `VITE_SOCKET_URL` to backend URL. |
| **API + Worker** | **Render Free Web Service** | Run `server/` + `worker/` together inside one Node container or service (`concurrency: 2`, `PG_POOL_MAX=5`) to stay within free memory & 30 Redis client limits. |

> [!TIP]
> See [`docs/INTERVIEW_WALKTHROUGH.md`](docs/INTERVIEW_WALKTHROUGH.md) for a guided 5-minute live demo script and 10 deep-dive system design Q&As.
