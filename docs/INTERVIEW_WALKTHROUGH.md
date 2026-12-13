# AegisOps — System Design & Live Demo Interview Playbook

Use this playbook when presenting **AegisOps** in technical interviews or architecture reviews. Every workflow, SQL mechanism, Redis key, and latency trade-off below maps directly to the ES Module JavaScript (`.js` / `.jsx`) implementation in this repository.

---

## 1. Two-Minute Executive Elevator Pitch

> "Production outages fail in two ways: monitoring pipelines either overwhelm databases during burst alert storms, and responders waste the first 30 minutes hunting across runbooks, recent deploys, and chat threads just to identify root cause.
>
> **AegisOps** is a multi-tenant AI SRE and incident command platform I built in Modern JavaScript (Node 22 ESM, Express, Neon PostgreSQL + `pgvector`, Redis BullMQ, React 19, and Groq via LangChain). Instead of writing crash logs synchronously to Postgres, our ingestion gateway validates SHA-256-hashed `aegis_live_...` API keys via Redis, enforces workspace suspension and sliding-window rate limits alongside atomic `Idempotency-Key` deduplication, pushes prioritized jobs onto BullMQ, and returns `202 Accepted` in milliseconds.
>
> Background BullMQ workers then run a two-stage correlation pipeline—using PostgreSQL advisory locks, `SELECT ... FOR UPDATE`, deterministic stack-trace normalization, and local 384-dimensional ONNX embeddings—to collapse 25+ paraphrased crashes into a single incident. From there, a LangChain + Groq `ReAct` agent inspects recent deployments, cross-service errors, error velocity, and Hybrid RAG runbooks (`TSVECTOR` + `pgvector` Reciprocal Rank Fusion), streams live reasoning traces into a resizable Socket.io War Room, queues Human-in-the-Loop remediations requiring explicit `ADMIN`/`RESPONDER` sign-off, indexes postmortems back into the knowledge base on resolution, and gives platform operators a `/super-admin` governance plane to suspend noisy tenants or replay queue backlogs."

---

## 2. Six-Minute Live Demo Script

Start the Docker cluster (`docker compose up --build -d`) and sign in at `http://localhost:8080` using an account included in `SUPER_ADMIN_EMAILS`.

### Minute 0:00–1:30 — Alert Storm Noise Collapse (`Chaos Lab` / `aegisops-sdk`)
1. Navigate to **`/chaos`** (or send `POST http://localhost:4000/checkout` from `sdk/example-app.js`).
2. Click **Trigger** on **`ALERT_STORM_BURST`** or **`BAD_DEPLOY_DB_EXHAUSTION`**.
3. **Call out:** The API returns immediate `202 Accepted` responses (`p95` well below 250ms under load) while workers deduplicate differently worded Postgres pool errors (*"remaining connection slots are reserved"* vs. *"too many clients already"*) into **1 single incident** (`alert_count` increments live in the Incidents Command Center via Socket.io).

### Minute 1:30–2:45 — Resizable War Room, Reasoning Trace & Citations
1. Open the newly created incident (`/incidents/:id` — or press **`⌘K`** from anywhere to jump via the Command Palette).
2. **Call out:**
   - Resizable split-pane workspace (`react-resizable-panels`) separating telemetry/alerts from War Room collaboration.
   - Live 1-minute **Error Velocity** Recharts time-series chart powered by PostgreSQL `generate_series`.
   - Streamed **AI Investigation Trace** (`AI_AGENT_STEP`) displaying tool calls (`get_recent_deployments`, `search_runbooks_and_postmortems`, `get_correlated_service_errors`, `get_error_velocity`).
   - Structured **Root-Cause Diagnosis** with confidence score and cited runbook snippets.

### Minute 2:45–4:00 — `@aegis` Copilot & Human-in-the-Loop Remediation
1. In War Room Chat, send: `@aegis Which deployment caused this and how do we verify pool recovery?`
2. **Call out:** Real-time `AI_COPILOT_STATUS` typing indicator, clean dark-mode Markdown + code block rendering (`react-markdown` + `remark-gfm`), and cited Hybrid RAG source chunks.
3. On the **Proposed Remediation Action** (`PENDING_APPROVAL`, e.g., `ROLLBACK_DEPLOYMENT` or `RESTART_POOL`), click **Approve & Execute** (enforced strictly for `ADMIN`/`RESPONDER`; hidden from `VIEWER`) and explain how PostgreSQL `SELECT ... FOR UPDATE` + `audit_logs` prevent concurrent double execution.

### Minute 4:00–5:00 — Closed-Loop Postmortem & Hybrid RAG Search
1. Transition the incident status to **`RESOLVED`**.
2. Open **View Postmortem** once ready to inspect the formatted Markdown report (Executive Summary, Impact & Timeline table, Root Cause, Action Items).
3. Navigate to **`/runbooks`**, search the incident's symptoms in the **Hybrid RAG Search Tester**, and point out the newly embedded `POSTMORTEM` chunk ranked via SQL Reciprocal Rank Fusion (`TSVECTOR` keyword rank + `pgvector` cosine rank).

### Minute 5:00–6:00 — Platform Super Admin Governance (`/super-admin`)
1. Open **`/super-admin`** from the sidebar (`ADMIN // PLATFORM` route guarded by `requireSuperAdmin`).
2. **Call out:** Global cross-tenant KPIs, live Neon PostgreSQL `SELECT 1` & Redis `PING` latency probes, BullMQ queue depths + failed-job retry button (`POST /api/v1/super-admin/queues/:queueName/retry-failed`), and **Suspend Workspace**—which updates PostgreSQL + Redis `aegisops:org:suspended:<orgId>` so any subsequent `POST /api/v1/ingest` call using that tenant's API key is immediately blocked with HTTP `403`.

---

## 3. Ten Deep-Dive System Design Interview Q&As

### Q1. How do you prevent race conditions when 50 identical alerts hit different workers at the exact same millisecond?
**Files:** [`server/src/middleware/idempotency.middleware.js`](../server/src/middleware/idempotency.middleware.js), [`worker/src/processors/alert.processor.js`](../worker/src/processors/alert.processor.js)
1. **HTTP Retries (`SET NX EX`):** When an SDK retries the same event with `Idempotency-Key: sdk_<sha256>`, Redis runs a single atomic `SET aegisops:idempotency:<orgId>:<key> 1 NX EX 86400`. Only the winning request gets `'OK'` and enqueues to BullMQ; duplicates immediately receive `202` `{ deduplicated: true }`. (If Redis transiently reconnects, `runRedisCommand(..., 1500)` fails open cleanly instead of stalling HTTP requests.)
2. **Concurrent New Alerts (`pg_advisory_xact_lock` + `FOR UPDATE`):** `SELECT ... FOR UPDATE` alone cannot lock rows that do not yet exist—two workers querying simultaneously would both observe `0` matching rows and insert duplicate incidents. Inside `withTransaction()`, the worker takes a deterministic transaction-scoped advisory lock (`pg_advisory_xact_lock`) keyed on `(orgId:serviceId, normalizedSignature)`, queries candidate active incidents across a 30-minute window with `FOR UPDATE`, increments `alert_count = alert_count + 1` with `version = version + 1`, and releases the lock cleanly on commit.

---

### Q2. Why use SQL Reciprocal Rank Fusion ($k = 60$) instead of blending raw `ts_rank_cd` and `pgvector` cosine scores?
**Files:** [`worker/src/ai/hybridSearch.js`](../worker/src/ai/hybridSearch.js), [`server/src/ai/hybridSearch.js`](../server/src/ai/hybridSearch.js)
- Raw `ts_rank_cd` scores are unbounded positive floats whose magnitude fluctuates sharply with document length and term rarity, whereas cosine similarity (`1 - (embedding <=> $vector)`) lies in `[0, 1]`. Naive weighted averages break whenever corpora grow or query styles change.
- **SQL RRF** converts both CTE result sets into ordinal ranks (`ROW_NUMBER()` over Top 15 keyword matches on `content_tsv` and Top 15 semantic matches on `embedding VECTOR(384)`), merges them via `FULL OUTER JOIN`, and computes:

  $$\text{RRF}(d) = \frac{1}{60 + \text{kw\_rank}(d)} + \frac{1}{60 + \text{vec\_rank}(d)}$$

  Smoothing constant $k = 60$ prevents a #1 rank in one signal from overpowering consensus, while promoting chunks that match **both** exact error codes (`PgBouncer`, `53300`) and paraphrased symptoms (*"connection pool ran dry"*).

---

### Q3. Why decouple `POST /api/v1/ingest` (`202 Accepted`) from PostgreSQL, embeddings, and Groq LLM calls?
**Files:** [`server/src/routes/ingest.routes.js`](../server/src/routes/ingest.routes.js), [`server/src/db/redis.js`](../server/src/db/redis.js), [`worker/src/index.js`](../worker/src/index.js)
- **Backpressure Isolation:** Running ONNX inference, Postgres lock transactions, and multi-turn Groq `ReAct` loops inline on the HTTP request thread would exhaust API workers and Postgres connection caps under bursts.
- **Fast Path & Prioritized Draining:** `/api/v1/ingest` touches only Redis (`aegisops:apikey:<hash>` cache, suspension flag, ZSET sliding-window limiter, `SET NX` idempotency, error velocity `INCR`, and BullMQ priority enqueue: `CRITICAL=1`, `WARNING=2`, `INFO=3`), using `runRedisCommand` bounded timeouts so transient Redis drops never cause 60s NGINX `504` stalls. Downstream, `ingest-alerts` drains up to `50` jobs/sec (`WORKER_CONCURRENCY`) while `ai-triage` drains sequentially (`concurrency: 1`, `limiter: { max: 2, duration: 15000 }`) to stay inside Groq TPM limits, routing permanently failed jobs to `dead-letter-alerts`.

---

### Q4. How is strict multi-tenant data isolation enforced end to end across SQL, API keys, and WebSockets?
**Files:** [`server/src/middleware/auth.middleware.js`](../server/src/middleware/auth.middleware.js), [`server/src/middleware/apiKey.middleware.js`](../server/src/middleware/apiKey.middleware.js), [`server/src/utils/apiKey.js`](../server/src/utils/apiKey.js), [`server/src/realtime/socket.js`](../server/src/realtime/socket.js)
- **Stateless Auth & Scoped Keys:** User JWTs carry `{ userId, orgId, role }`, while machine ingestion keys (`aegis_live_...`, 24 random bytes) are hashed with fast **SHA-256** (`crypto.createHash('sha256')`) for $O(\log N)$ B-Tree and Redis lookups resolving strictly to `{ orgId, apiKeyId }`.
- **SQL & Vector Partitioning:** Every read, write, semantic cache query, and Hybrid RAG CTE scopes explicitly with `WHERE org_id = $1`.
- **WebSocket Tenant Rooms & Cluster Sync:** During Socket.io handshake, middleware validates the Bearer JWT and runs `socket.join('org:' + socket.user.orgId)`. Across horizontally scaled `api-1` and `api-2`, `@socket.io/redis-adapter` and `aegisops:realtime:events` Pub/Sub route events exclusively to sockets inside that organization's room.

---

### Q5. How is `aegisops-sdk` designed so telemetry failures never crash or block host microservices?
**Files:** [`sdk/src/index.js`](../sdk/src/index.js), [`sdk/package.json`](../sdk/package.json)
- **Zero External Dependencies:** Uses built-in `node:crypto`, `fetch`, and `AbortSignal.timeout` on Node `>=22.0.0`, with zero top-level `await` (compatible with both ESM `import` and Node 22 `require()`). Dispatches track inside an internal `inFlight` `Set` and handle errors internally so Express routes never suffer unhandled promise rejections.
- **Timeouts, Jitter & Graceful Flush:** Each request enforces `AbortSignal.timeout(timeoutMs)`, retries network failures and `408`/`429`/`500`/`502`/`503`/`504` statuses with jittered exponential backoff using `.unref()` timers (so pending backoff never blocks exit), reuses the identical pre-computed `sdk_<sha256>` `Idempotency-Key`, aborts immediately on permanent `4xx` responses, and exposes `flush(timeoutMs)` for clean `SIGTERM` draining.

---

### Q6. How do you prevent email alert storms during cascading production outages?
**Files:** [`worker/src/processors/alert.processor.js`](../worker/src/processors/alert.processor.js), [`worker/src/workers/emailWorker.js`](../worker/src/workers/emailWorker.js), [`worker/src/services/emailNotifier.js`](../worker/src/services/emailNotifier.js)
1. **Milestone-Only Enqueue:** `alert.processor.js` enqueues a `notify-email` job (`INCIDENT_OPENED`) strictly when `isNewIncident === true`—subsequent alerts merged into that outage never trigger extra email jobs. A follow-up `CRITICAL_AI_DIAGNOSIS` email is enqueued only for `CRITICAL` incidents once triage completes.
2. **Atomic Redis Lock (`NX`):** Before dispatching SMTP mail, `emailWorker.js` acquires `SET aegisops:email-lock:<incidentId>:<eventType> 1 EX 3600 NX`. Even across concurrent retries, only the lock winner sends email.
3. **RBAC + Preference Filtering:** Recipients query `WHERE org_id = $1 AND role IN ('ADMIN', 'RESPONDER') AND email_notifications_enabled = TRUE`, excluding `VIEWER` seats and opted-out responders. Without SMTP credentials, `emailNotifier.js` executes a safe dry-run log instead of failing jobs.

---

### Q7. Why run local ONNX 384d embeddings (`Xenova/all-MiniLM-L6-v2`) instead of calling an external embedding API?
**Files:** [`server/src/ai/embeddings.js`](../server/src/ai/embeddings.js), [`worker/src/ai/embeddings.js`](../worker/src/ai/embeddings.js)
- **Outage Resilience & Predictable Latency:** Calling an external embedding API on every incoming stack trace couples alert deduplication to third-party network latency and rate limits right when traffic spikes. Running `@huggingface/transformers` locally inside Node.js (caching weights under `HF_HOME=/app/.cache/huggingface`) evaluates in tens of milliseconds with zero per-token cost.
- **Compact Vector Storage:** Normalized 384-dimensional vectors occupy 4× less storage and HNSW index memory in Neon PostgreSQL than 1536d vectors while keeping Neon `pgvector` Semantic LLM Cache (`>= 0.90`) hits (~40ms) inside PostgreSQL so Redis Cloud's 30 MB free-tier memory is reserved strictly for queues, locks, and short-lived caches.

---

### Q8. What guardrails prevent the autonomous AI agent from executing unsafe infrastructure mutations?
**Files:** [`worker/src/ai/tools.js`](../worker/src/ai/tools.js), [`worker/src/ai/investigationAgent.js`](../worker/src/ai/investigationAgent.js), [`server/src/routes/incidents.routes.js`](../server/src/routes/incidents.routes.js)
- **Strictly Read-Only Tool Surface:** Every tool bound to `ChatGroq` (`search_runbooks_and_postmortems`, `get_recent_deployments`, `get_correlated_service_errors`, `get_error_velocity`) performs read-only queries. The model cannot directly trigger rollbacks or infrastructure changes.
- **HITL State Machine + Pessimistic Row Locks:** Proposed actions are stored as `agent_actions` rows in `PENDING_APPROVAL` state. Only an authenticated `ADMIN` or `RESPONDER` (`requireRole('ADMIN', 'RESPONDER')`) can approve or reject an action; the approval handler wraps `SELECT ... FROM agent_actions ... FOR UPDATE` inside `withTransaction()`, asserts status is still `PENDING_APPROVAL` (preventing concurrent double execution), applies state updates, and logs an immutable `audit_logs` record.

---

### Q9. How does `/super-admin` protect multi-tenant SaaS stability against noisy neighbors or compromised keys?
**Files:** [`server/src/middleware/requireSuperAdmin.js`](../server/src/middleware/requireSuperAdmin.js), [`server/src/routes/superAdmin.js`](../server/src/routes/superAdmin.js), [`server/src/middleware/apiKey.middleware.js`](../server/src/middleware/apiKey.middleware.js)
- **Double-Gated Control Plane:** `/api/v1/super-admin/*` endpoints require both a valid JWT (`requireAuth`) and email verification against `SUPER_ADMIN_EMAILS` (`requireSuperAdmin`).
- **Immediate Suspension Kill Switch (`< 1ms` Edge Block):** Calling `PATCH /api/v1/super-admin/tenants/:orgId/suspend` updates `organizations.is_suspended` inside a PostgreSQL transaction (writing `WORKSPACE_SUSPENDED` / `WORKSPACE_RESTORED` to `audit_logs`) and immediately syncs `aegisops:org:suspended:<orgId>` in Redis Cloud. Even when `api_keys` metadata is served from the 60s Redis cache (`aegisops:apikey:<hash>`), `requireApiKey` checks the suspension flag on every request and rejects suspended tenants with HTTP `403` (`WORKSPACE_SUSPENDED`) before BullMQ queues or Groq/SMTP quotas can be touched. `DELETE /api/v1/super-admin/api-keys/:keyId` similarly flips `is_active = FALSE` and evicts the cached key hash in Redis immediately.

---

### Q10. How do you run embedded BullMQ workers inside a single Node.js process (`RUN_EMBEDDED_WORKER=true`) for free-tier PaaS hosting without breaking graceful shutdown or connection caps?
**Files:** [`render.yaml`](../render.yaml), [`docker-compose.yml`](../docker-compose.yml), [`server/src/index.js`](../server/src/index.js), [`worker/src/index.js`](../worker/src/index.js), [`server/src/realtime/socket.js`](../server/src/realtime/socket.js)
- **Dual-Mode Worker Entry Point:** [`worker/src/index.js`](../worker/src/index.js) exports `startWorkers()` and `stopWorkers()` and guards top-level execution with `isExecutedDirectly()`. In Docker or local dev (`RUN_EMBEDDED_WORKER=false`), `worker` runs as a standalone process. On Render's free web tier (`RUN_EMBEDDED_WORKER=true` in `render.yaml`), `server/src/index.js` dynamically imports and starts all BullMQ workers (`ingest-alerts`, `ai-triage`, `ai-postmortem`, `notify-email`) inside the same Node.js process after PostgreSQL, Socket.io, and HTTP listen are ready.
- **Strict Connection Budgeting:** Each service sets `PG_POOL_MAX=5` and conservative `WORKER_CONCURRENCY=4`, while `server/src/realtime/socket.js` reuses the shared base `redis` client for publishing—keeping total Postgres and Redis Cloud usage well under free-tier 30-connection caps.
- **Ordered `SIGTERM` Shutdown:** In embedded mode, `server/src/index.js` owns the single `SIGINT`/`SIGTERM` handler (10-second safety deadline): it closes Socket.io, stops new HTTP connections, calls `await stopWorkers()` to drain in-flight BullMQ jobs without breaking transactions or `FOR UPDATE` locks, closes BullMQ queue producers, and then closes `pg.Pool` and `ioredis` connections cleanly.
