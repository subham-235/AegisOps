# Day 14 Guide: `k6` Load Testing, BullMQ DLQ Replay & System Observability

## 1. Why High-Concurrency Load Testing & `p95` / `p99` Matter

Average latency (`avg`) hides tail spikes that ruin real-world APIs. During a 40-user spike, 90% of requests might return in 15 ms while the slowest 5% stall for seconds on database locks or synchronous HTTP work.

In AegisOps, `POST /api/v1/ingest` never waits for PostgreSQL writes or LLM inference—it validates `x-api-key` in Redis, checks the sliding-window rate limiter, increments velocity, pushes the job onto BullMQ (`ingest-alerts`), and returns **`202 Accepted`**. Load testing lets us measure:
- **Virtual Users (`VUs`):** Concurrent simulated microservice emitters firing requests simultaneously (`stages`: `10 VUs -> 40 VUs -> 0`).
- **Checks:** Assertions per HTTP response (status is `202` and JSON contains `jobId`).
- **`p50` (Median):** Half of all requests finished faster than this duration.
- **`p95` & `p99`:** 95% / 99% of requests finished faster than this duration—our SLO checks that `p(95) < 250ms` and failed requests stay `< 1%`.

---

## 2. Running the Node.js Benchmark vs. `k6` on Windows

### Option A: Zero-Dependency Node.js Benchmark (Works Out of the Box)

`server/src/scripts/loadtest-ingest.js` uses Node's built-in `fetch` and `performance.now()`. It provisions an isolated temporary organization + API key, sends 250 concurrent alerts (`CONCURRENCY=25`), reports throughput + `p50`/`p95`/`p99`, checks how many incidents PostgreSQL collapsed them into, and cleans up automatically:

```powershell
# Ensure API server and worker are running, and raise INGEST_RATE_LIMIT_MAX temporarily
npm --prefix server run loadtest:ingest
```

Override load size via PowerShell environment variables if needed:
```powershell
$env:CONCURRENCY="25"; $env:TOTAL_REQUESTS="250"; npm --prefix server run loadtest:ingest
```

### Option B: Installing & Running `k6` on Windows

1. Install `k6` via Winget (or Chocolatey):
   ```powershell
   winget install GrafanaLabs.k6 --source winget
   ```
   Open a new PowerShell window and verify with `k6 version`.
2. In `server/.env`, temporarily raise `INGEST_RATE_LIMIT_MAX=10000` and restart `server/` so the test measures raw `202 Accepted` ingestion throughput rather than tripping the 120 req/min default cap.
3. Grab a scoped API key (`aegis_live_...`) from `/services` and run:
   ```powershell
   k6 run -e BASE_URL=http://localhost:5000 -e API_KEY=aegis_live_YOUR_KEY load-tests/ingest-spike.js
   ```
4. Inspect the exported report in `load-tests/latest-summary.json`, then reset `INGEST_RATE_LIMIT_MAX=120` in `server/.env`.

---

## 3. How Dead-Letter Queue (DLQ) Replay Works

When a background job in `ingest-alerts` fails all retry attempts (for example, a transient timeout or malformed payload), `worker/` routes the failed job payload plus `failedReason` and `stacktrace` into BullMQ's **`dead-letter-alerts`** queue (`prefix: 'aegisops:bull'`).

From `/chaos` (**DLQ Inspector & Replay**) or `/api/v1/dlq`:
1. **`POST /api/v1/dlq/test-poison`** inserts a safe synthetic failure into `dead-letter-alerts` so you can verify monitoring without breaking production.
2. **`GET /api/v1/dlq`** inspects waiting/failed/completed DLQ jobs strictly scoped to your `orgId`.
3. **`POST /api/v1/dlq/:jobId/replay`** optionally merges repaired JSON (`overrideData`) onto `job.data.data` (pinning `orgId` to your tenant for security), pushes a fresh job (`replay-<timestamp>-<jobId>`) back onto `ingest-alerts`, deletes the old DLQ job, and writes `DLQ_JOB_REPLAYED` to `audit_logs`.
4. **`DELETE /api/v1/dlq/:jobId`** (`ADMIN` only) permanently purges unrecoverable entries with a `DLQ_JOB_PURGED` audit trail.
