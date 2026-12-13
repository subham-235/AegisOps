# Day 05 Guide: High-Speed Ingestion Gate (`202 Accepted`), Redis Rate Limiting & Idempotency

Today we built AegisOps's **Ingestion Gate (`POST /api/v1/ingest`)**. Even if a production outage triggers 500 crashes per second across a customer's microservices, AegisOps responds in milliseconds without saturating PostgreSQL.

---

## 1. Why `POST /api/v1/ingest` Returns `202 Accepted` (Queue Decoupling)

| HTTP Status | Meaning | When We Use It |
| :--- | :--- | :--- |
| **`200 OK` / `201 Created`** | Work is completely finished & persisted | User login, creating a service, claiming an incident |
| **`202 Accepted`** | Request is valid & safely queued; background processing will finish asynchronously | High-volume alert ingestion (`POST /api/v1/ingest`) |

If `/ingest` ran PostgreSQL writes, stack-trace normalization, vector embeddings, and LLM triage synchronously inside the HTTP request:
- One slow database lock or AI API timeout would back up Express connections until the API server crashed.
- Instead, `/ingest` does **zero PostgreSQL writes** on warm requests: it validates the payload, checks Redis guards, pushes a priority job into **BullMQ (`aegisops:bull:ingest-alerts`)**, and immediately returns `202 Accepted`.
- `CRITICAL` alerts receive BullMQ priority `1` (highest), `WARNING` gets `2`, and `INFO` gets `3`—so production-down crashes always cut to the front of the line.

---

## 2. How Redis Sorted Sets (`ZSET`) Power a Sliding-Window Rate Limiter

A naive rate limiter increments a counter keyed by minute (`ratelimit:org:12:00`). That creates a **boundary burst flaw**:
- Client sends **120** requests at `12:00:59`.
- Minute rolls over to `12:01:00` (counter resets to `0`).
- Client sends **120** more requests at `12:01:01` → **240 requests in 2 seconds!**

Our [rateLimit.middleware.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/middleware/rateLimit.middleware.js) fixes this using a **Redis Sorted Set (`ZSET`)** at `aegisops:ratelimit:ingest:<orgId>`:

```text
ZSET Members:
  score = 1797009001200  member = "1797009001200-a1b2..."
  score = 1797009045100  member = "1797009045100-c3d4..."
  score = 1797009060999  member = "1797009060999-e5f6..."

Inside one atomic redis.multi() pipeline:
  1. ZREMRANGEBYSCORE key 0 (now - 60000)   --> prune entries older than 60s
  2. ZADD key now "<now>-<uuid>"            --> record this request
  3. ZCARD key                              --> count active requests in rolling 60s
  4. PEXPIRE key 60000                      --> auto-delete idle keys to save RAM
```

Because `ZREMRANGEBYSCORE` trims relative to `now`, any rolling 60-second slice is strictly capped at `INGEST_RATE_LIMIT_MAX` (`120`).

---

## 3. How Atomic `SET ... NX EX` Prevents Duplicate Webhook Retries

Network timeouts cause monitoring SDKs and webhooks to retry sending the exact same crash alert multiple times with the same `x-idempotency-key` header.

If Express ran `GET key` followed by `SET key`:
- Two retries arriving at the same millisecond would both see `GET === null` and queue two jobs.

Instead, [idempotency.middleware.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/middleware/idempotency.middleware.js) executes a single atomic Redis command:

```text
SET aegisops:idempotency:<orgId>:<key> "1" NX EX 86400
```

- **`NX`** = *"Set only if Not eXists"*. Redis executes this single-threadedly on the server.
- First request receives `"OK"` → continues to BullMQ.
- Simultaneous or delayed retry receives `null` → immediately gets `202 Accepted` (`{ "deduplicated": true }`) without queueing a second job.
- **`EX 86400`** automatically expires the key after 24 hours to keep Redis Cloud memory usage small.

---

## 4. Real-Time Error Velocity Buckets (`INCR` + `EXPIRE`)

Every accepted ingestion request also increments a 1-minute Redis counter:

```text
aegisops:velocity:<orgId>:<service>:<Math.floor(Date.now() / 60000)>
```

- `INCR` runs in **O(1)** time and creates the key starting at `1` if missing.
- `EXPIRE 3600` automatically removes buckets older than 1 hour.
- On **Day 11**, our AI SRE Agent's `get_error_velocity` tool will read the last 10–15 minute buckets to tell whether an incident is an isolated single error or an active crash storm (`5 alerts/min` → `180 alerts/min`)!
