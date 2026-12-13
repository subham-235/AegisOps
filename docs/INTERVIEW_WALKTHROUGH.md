# AegisOps — System Design & Live Demo Interview Playbook

Use this playbook when presenting **AegisOps** in technical interviews or live architecture reviews. Every workflow, SQL mechanism, Redis key, and latency trade-off below maps directly to the ES Module JavaScript implementation in this repository.

---

## 1. Two-Minute Executive Elevator Pitch

> "Production outages fail in two ways: monitoring tools drop or overwhelm databases during burst alert storms, and responders waste the first 30 minutes hunting across runbooks, deploy logs, and chat threads just to figure out what broke.
>
> **AegisOps** is a multi-tenant AI SRE and incident command platform I built in Modern JavaScript (Node 22 ESM, Express, PostgreSQL + `pgvector`, Redis BullMQ, React 19, and Groq via LangChain). Instead of writing crash logs synchronously to Postgres, our ingestion gateway validates SHA-256-hashed API keys in Redis, enforces sliding-window rate limits and atomic `Idempotency-Key` deduplication, pushes prioritized jobs onto BullMQ, and returns `202 Accepted` in milliseconds.
>
> Horizontally scaled BullMQ workers then run a two-stage correlation pipeline—using PostgreSQL advisory locks, `SELECT ... FOR UPDATE`, stack-trace normalization, and local 384-dimensional ONNX embeddings—to collapse 25+ paraphrased crashes into a single incident. From there, a LangChain + Groq `ReAct` agent investigates recent deployments, cross-service errors, error velocity, and Hybrid RAG runbooks (`TSVECTOR` + `pgvector` Reciprocal Rank Fusion), streams live reasoning steps into a Socket.io War Room, queues Human-in-the-Loop remediations requiring explicit engineer approval, and indexes postmortems back into the knowledge base when the outage closes."

---

## 2. Five-Minute Live Demo Script

Run the cluster beforehand (`docker compose up --build -d`) and log into `http://localhost:8080`.

### Minute 0:00–1:30 — Noise Collapse Under Burst (`Chaos` or `aegisops-sdk`)
1. Open **`/chaos`** (or trigger `POST http://localhost:4000/checkout` from `sdk/example-app.js`).
2. Click **Trigger** on **`BAD_DEPLOY_DB_EXHAUSTION`** or **`ALERT_STORM_BURST`** (25 alerts across services).
3. **Point out:** The API returns immediate `202 Accepted` responses (`p95` well under 250ms under load) while workers deduplicate differently worded database pool errors (*"remaining connection slots are reserved"* vs. *"too many clients already"*) into **1 single incident** (`alert_count` ticking up live via Socket.io without refreshing).

### Minute 1:30–3:00 — Real-Time War Room, Reasoning Trace & Citations
1. Click into the newly opened incident (`/incidents/:id`).
2. **Point out:**
   - The **Error Velocity** Recharts time-series graph (PostgreSQL `generate_series` 1-minute buckets + live Socket.io increments).
   - Live streamed **AI Investigation Steps** showing each tool invoked (`get_recent_deployments`, `search_runbooks_and_postmortems`, etc.).
   - Structured **Root-Cause Diagnosis** with confidence score, cited runbook chunks, and the recent culprit deployment (`v2.18.4-hotfix`).

### Minute 3:00–4:00 — `@aegis` Copilot & Human-in-the-Loop Remediation
1. In War Room Chat, ask: `@aegis Which deployment triggered this and how should we verify recovery?`
2. **Point out:** Live typing status (`AI_COPILOT_STATUS`), crisp dark-mode Markdown + code formatting, and grounded runbook citations.
3. On the **Proposed Remediation Action** card (`PENDING_APPROVAL`, e.g., `ROLLBACK_DEPLOYMENT` or `RESTART_POOL`), click **Approve & Execute** (only visible to `ADMIN`/`RESPONDER`, never `VIEWER`) and note the `SELECT ... FOR UPDATE` + audit log protection preventing double execution if two SREs click at once.

### Minute 4:00–5:00 — Closed-Loop Postmortem & Self-Improving Hybrid RAG
1. Transition the incident status to **`RESOLVED`**.
2. Click **View Postmortem** once generated to show the formatted blameless Markdown report (Executive Summary, Impact & Timeline table, Root Cause, Remediation Steps).
3. Navigate to **`/runbooks`**, query the newly resolved symptom in the **Hybrid RAG Search Tester**, and show the newly indexed `POSTMORTEM` chunk appearing alongside static Markdown runbooks (`RRF Score` combining keyword rank + vector cosine rank).

---

## 3. Ten Deep-Dive System Design Interview Q&As

### Q1. How do you prevent race conditions when 50 identical alerts hit different workers at the exact same millisecond?
**Implementation:** Two defensive layers in [`server/src/middleware/idempotency.middleware.js`](../server/src/middleware/idempotency.middleware.js) and [`worker/src/processors/alert.processor.js`](../worker/src/processors/alert.processor.js):
1. **HTTP Retries (`SET NX EX`):** If an SDK retries the same payload with `Idempotency-Key: sdk_<sha256>`, Redis executes a single atomic `SET aegisops:idempotency:<orgId>:<key> 1 NX EX 86400`. Only the winning request receives `'OK'` and enqueues to BullMQ; duplicates immediately receive `202` `{ deduplicated: true }`.
2. **Concurrent New Alerts (`pg_advisory_xact_lock` + `FOR UPDATE`):** `SELECT ... FOR UPDATE` alone cannot lock rows that do not exist yet—two workers checking simultaneously would both see `0` rows and insert duplicate incidents. Inside `withTransaction()`, the worker acquires a deterministic transaction-scoped PostgreSQL advisory lock keyed on `(orgId:serviceId, normalizedSignature)`, re-queries with `FOR UPDATE` across the active 30-minute window, increments `alert_count = alert_count + 1` with `version = version + 1`, and commits atomically.

---

### Q2. Why use Reciprocal Rank Fusion (RRF) instead of blending raw `ts_rank_cd` and `pgvector` cosine scores?
**Implementation:** [`worker/src/ai/hybridSearch.js`](../worker/src/ai/hybridSearch.js) and [`server/src/ai/hybridSearch.js`](../server/src/ai/hybridSearch.js).
- Raw `ts_rank_cd` scores are unbounded positive floats (`0.01` to `10+`) that vary heavily with document length and term frequency, while cosine similarity (`1 - (embedding <=> $vector)`) sits in `[0, 1]`. Naive weighted sums (e.g., `0.5 * fts + 0.5 * vec`) require fragile per-corpus calibration and break whenever scores drift.
- **RRF** converts both pipelines into ordinal ranks (`ROW_NUMBER()` top 15 in `keyword_search` and top 15 in `semantic_search`), joins them via SQL `FULL OUTER JOIN`, and sums:

  $$\text{RRF}(d) = \frac{1}{60 + \text{kw\_rank}(d)} + \frac{1}{60 + \text{vec\_rank}(d)}$$

  A smoothing constant $k = 60$ prevents rank #1 outliers from dominating while naturally promoting chunks that match **both** exact error tokens (`PgBouncer`, `53300`) and paraphrased meaning (*"connection pool ran dry"*).

---

### Q3. Why decouple `POST /api/v1/ingest` (`202 Accepted`) from PostgreSQL, embeddings, and Groq LLM calls?
- **Latency & Backpressure Isolation:** Running a local ONNX forward pass (~20–60ms CPU), PostgreSQL transactions, and a multi-step Groq `ReAct` loop (1–4s) inline inside the HTTP request would saturate API worker threads, tie up database connections under `maxclients` caps, and fail with gateway timeouts during spikes.
- **Tiered Priority & Throttling:** [`server/src/routes/ingest.routes.js`](../server/src/routes/ingest.routes.js) touches only Redis (`apikey` cache, ZSET rate limiter, `SET NX` idempotency, velocity `INCR`, BullMQ priority enqueue: `CRITICAL=1`, `WARNING=2`, `INFO=3`), returning `202` in `<15ms`. Downstream, BullMQ enforces `concurrency: 4` (limiter `50/sec`) for alert correlation and `concurrency: 1` (limiter `2/15s`) on `ai-triage` so crash storms never trip Groq rate limits, while exhausted failures route to `dead-letter-alerts` for replay in `/chaos`.

---

### Q4. How is strict multi-tenant data isolation enforced end to end?
- **JWT & API Key Tenant Binding:** Authenticated user JWTs embed `{ userId, orgId, role }`, and `x-api-key` lookups resolve strictly to `{ orgId, apiKeyId }` via `key_hash`. Clients never supply `orgId` in mutable query filters without validation against `req.user.orgId`.
- **SQL & RAG Partitioning:** Every query across incidents, services, runbooks, DLQ metadata, and Semantic Cache explicitly predicates `WHERE org_id = $1` (including both `keyword_search` and `semantic_search` CTEs in Hybrid RAG).
- **WebSocket Room Isolation:** In [`server/src/realtime/socket.js`](../server/src/realtime/socket.js), Socket.io handshake middleware verifies the JWT before accepting the socket and joins it strictly to `org:${socket.user.orgId}`, ensuring Redis Pub/Sub events broadcast only to members of the owning organization.

---

### Q5. How is `aegisops-sdk` designed so telemetry failures never degrade or crash the host microservice?
**Implementation:** [`sdk/src/index.js`](../sdk/src/index.js).
- **Zero Dependencies & Non-Blocking Tracking:** Uses only built-in `node:crypto`, `fetch`, and `AbortSignal.timeout`—zero dependency supply-chain risk and no top-level `await` (usable via both ESM `import` and Node 22 `require()`). Dispatches track in an internal `inFlight` `Set` and catch errors internally so Express routes never suffer unhandled promise rejections.
- **Fail-Fast vs. Backoff Retries:** Applies per-attempt `AbortSignal.timeout`, retries transient network errors and `408/429/500/502/503/504` responses using jittered exponential backoff with `.unref()` timers (so backoff never blocks shutdown), reuses the exact pre-computed `sdk_<sha256>` `Idempotency-Key`, and aborts immediately on permanent `4xx` errors (`400`, `401`, `403`). `flush(timeoutMs)` drains pending telemetry cleanly on `SIGTERM`.

---

### Q6. How do you prevent alert fatigue and email storms during cascading outages?
**Implementation:** [`worker/src/processors/alert.processor.js`](../worker/src/processors/alert.processor.js), [`worker/src/workers/emailWorker.js`](../worker/src/workers/emailWorker.js), and [`worker/src/ai/investigationAgent.js`](../worker/src/ai/investigationAgent.js).
1. **Event-Gated Enqueue:** `alert.processor.js` enqueues a `notify-email` (`INCIDENT_OPENED`) job **only** when `isNewIncident === true`—all 24 subsequent merged alerts inside a 25-alert burst skip email enqueue completely. (A second milestone notification, `CRITICAL_AI_DIAGNOSIS`, fires only for `CRITICAL` incidents once diagnosis completes.)
2. **Atomic Redis Lock Guard:** Even if concurrent workers or retries race, `emailWorker.js` runs `SET aegisops:email-lock:<incidentId>:<eventType> 1 EX 3600 NX` before querying recipients. Only the single lock winner sends email.
3. **Role + Opt-In Filtering:** Queries strictly `role IN ('ADMIN', 'RESPONDER') AND email_notifications_enabled = TRUE`, ensuring read-only `VIEWER` accounts and opted-out responders are never paged.

---

### Q7. Why run local ONNX 384d embeddings (`Xenova/all-MiniLM-L6-v2`) in Node.js instead of an external embedding API?
- **Latency & Availability:** Calling an external embedding endpoint during alert deduplication or Hybrid RAG search adds HTTP round-trip latency and couples incident correlation to third-party API quotas/outages—precisely when your system is already unhealthy.
- **Zero Cost & Consistent 384-Dimension Vectors:** `@huggingface/transformers` caches the quantized ONNX model locally (`HF_HOME=/app/.cache/huggingface` in Docker) and computes normalized 384-dimensional vectors locally in tens of milliseconds with zero per-token billing, fitting comfortably inside compact `VECTOR(384)` HNSW indexes in Neon PostgreSQL.

---

### Q8. What guardrails prevent the autonomous AI agent from executing unsafe infrastructure mutations?
- **Separation of Read vs. Write Paths:** During the `ReAct` loop ([`worker/src/ai/tools.js`](../worker/src/ai/tools.js)), all 4 tools given to `ChatGroq` are strictly read-only (`search_runbooks_and_postmortems`, `get_recent_deployments`, `get_correlated_service_errors`, `get_error_velocity`). The LLM **cannot** directly mutate deployments or restart pools.
- **HITL State Machine & Concurrency Lock:** `investigationAgent.js` can only insert an `agent_actions` proposal with status `PENDING_APPROVAL`. Execution happens solely when an authenticated `ADMIN` or `RESPONDER` (`requireRole('ADMIN', 'RESPONDER')`) hits `/actions/:actionId/approve`—which opens a PostgreSQL transaction (`FOR UPDATE` on `agent_actions` and `incidents`), asserts status is still `PENDING_APPROVAL` (preventing double execution), flips state atomically, and writes a permanent `audit_logs` record.

---

### Q9. How does the Semantic LLM Cache achieve ~40ms cache hits without exhausting Redis Cloud's 30 MB free-tier memory?
**Implementation:** [`worker/src/ai/semanticCache.js`](../worker/src/ai/semanticCache.js).
- Storing thousands of 384-float JSON vectors inside Redis would rapidly consume Redis Cloud's 30 MB RAM limit. Instead, every incident already stores its HNSW-indexed `embedding VECTOR(384)` column in Neon PostgreSQL.
- Before calling Groq, `findCachedDiagnosis()` performs an indexed nearest-neighbor lookup filtered by `(org_id, service_id, ai_diagnosis IS NOT NULL, updated_at > NOW() - INTERVAL '7 days')`. If `1 - (embedding <=> $3::vector) >= 0.90`, it reuses the verified diagnosis directly and increments only lightweight integer counters (`aegisops:metrics:ai_cache_hits` / `_misses`) in Redis Cloud.

---

### Q10. How do horizontal API replicas (`api-1`, `api-2`) behind NGINX keep real-time Socket.io War Rooms synchronized?
**Implementation:** [`nginx/nginx.conf`](../nginx/nginx.conf), [`docker-compose.yml`](../docker-compose.yml), and [`server/src/realtime/socket.js`](../server/src/realtime/socket.js).
- NGINX distributes `/api/` and `/socket.io/` (configured with HTTP/1.1 `Upgrade` + `Connection "upgrade"` headers and `proxy_read_timeout 86400s`) evenly across `api-1` and `api-2`.
- Because Engineer A's WebSocket may land on `api-1` while Engineer B lands on `api-2` (and background events originate from `worker-1` / `worker-2`), Express attaches `@socket.io/redis-adapter` backed by Redis Pub/Sub (`aegisops:socket.io`), while every API replica subscribes to `aegisops:realtime:events` and broadcasts worker events cleanly into `io.to('org:' + orgId)`. Stateless JWT authentication means neither HTTP APIs nor WebSocket reconnects rely on sticky container memory.
