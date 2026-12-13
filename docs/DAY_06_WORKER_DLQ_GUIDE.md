# Day 06 Guide: BullMQ Worker Fleet, Incident Correlation & Dead-Letter Queues

Today we built the standalone **`worker/`** background process that drains alerts from Redis, collapses crash storms into single incidents in PostgreSQL, moves permanently broken jobs into a Dead-Letter Queue (DLQ), and broadcasts events via Redis Pub/Sub.

---

## 1. Producer (`server/`) vs. Consumer (`worker/`) Decoupling

```text
  Client Apps ──▶ POST /api/v1/ingest (server/) ──▶ BullMQ Queue: ingest-alerts
                         │                                      │
                  returns 202 Accepted                   Worker Fleet (worker/)
                    in milliseconds                      concurrency: 5, rate limiter: 50/s
                                                                │
                                                  PostgreSQL (withTransaction)
                                                   ├── 1 correlated Incident
                                                   └── 15 Alert rows
                                                                │
                                                  Redis Pub/Sub (aegisops:realtime:events)
                                                   └── Day 07 Socket.io broadcasts to UI
```

Why separate `server/` and `worker/` into two independent Node.js processes?
1. **Backpressure protection:** If 5,000 alerts hit `server/` in 10 seconds, BullMQ buffers them safely in Redis while `worker/` drains them at a steady pace (`concurrency: 5`, `max: 50/s`) that never crashes PostgreSQL.
2. **Independent scaling & isolation:** Slow database work, future LLM calls (Day 11), and retries happen in `worker/`, keeping `server/`'s HTTP event loop ultra-responsive.

---

## 2. Preventing Duplicate Incidents Under `concurrency: 5` (`pg_advisory_xact_lock` + `FOR UPDATE`)

Imagine 15 identical crashes arrive simultaneously with dynamic IDs (`user_id=101`, `user_id=102`, different timestamps).
1. [normalizer.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/utils/normalizer.js) strips timestamps, UUIDs, IPs, hex addresses, line/column numbers, and numeric IDs, producing the exact same SHA-256 fingerprint (`sig_<24_hex>`) for all 15 alerts.
2. What happens when **5 concurrent worker slots** try to process the first 5 alerts at the exact same millisecond while **0 incidents exist in PostgreSQL yet**?
   - `SELECT ... FOR UPDATE` only locks rows that **already exist**—if 0 rows exist, all 5 workers would read 0 rows and create **5 duplicate incidents**!
   - To prevent this phantom race, [alert.processor.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/processors/alert.processor.js) acquires a **transaction-scoped advisory lock**:
     ```sql
     SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2));
     ```
   - Worker 1 grabs the lock for `(orgId:serviceId, signature)`, creates the **1st incident** (`alert_count = 1`), and commits (automatically releasing the lock).
   - Workers 2–15 wake up one by one, hit `SELECT ... FOR UPDATE`, **find that existing incident**, and atomically increment `alert_count` up to **15**.
   - Crashes with *different* signatures or from *different* services/orgs hash to different lock keys and still run concurrently!

---

## 3. What a Dead-Letter Queue (DLQ) Is — And Why Interviewers Ask About It

When a senior backend engineer reviews a queue design, their favorite follow-up question is:
> *"What happens when a background job keeps failing and exhausts all 3 retries?"*

Without a DLQ:
- Either the job retries infinitely (clogging the queue forever), or it gets deleted and production crash data is silently lost.

With our **`dead-letter-alerts`** queue (`aegisops:bull:dead-letter-alerts:*`) in [worker/src/index.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/index.js):
- Transient failures (like a 1-second local DB restart) retry automatically via exponential backoff (`1s → 2s → 4s`).
- If a poisoned/malformed job exhausts `attemptsMade >= maxAttempts`, `worker.on('failed', ...)` captures `{ originalJobId, data, failedReason, stacktrace, failedAt }` and moves it into **`dead-letter-alerts`**.
- Engineers can inspect why it failed, fix the parser bug, and replay DLQ jobs without losing a single event.

---

## 4. How Redis Pub/Sub (`aegisops:realtime:events`) Connects Worker to WebSockets

Notice `worker/` has **no Express server and no WebSocket connections**, yet the React UI needs instant live updates when a new incident opens!
1. **Strictly after `COMMIT` succeeds** (never before, so the React UI never hits `404` querying an uncommitted row!), `alert.processor.js` runs:
   ```js
   await pubRedis.publish('aegisops:realtime:events', JSON.stringify({ event: 'INCIDENT_CREATED', ... }));
   ```
2. Tomorrow on **Day 07**, our Express + Socket.io API server will subscribe to `aegisops:realtime:events` and push those events directly into the matching organization's browser room (`org:<orgId>`).
