/**
 * Day 14 Zero-Dependency Node.js Ingestion Load Test Runner
 *
 * Uses native `fetch()` + `performance.now()` so operators can benchmark AegisOps
 * immediately without requiring external CLI binaries.
 *
 * What it measures:
 *   1. Provisions an isolated temporary organization + API key
 *   2. Fires `TOTAL_REQUESTS` (default 250) crash alerts across 4 services at `CONCURRENCY` (default 25)
 *   3. Computes Throughput (req/s), p50, p95, p99 latencies, and HTTP status breakdown
 *   4. Waits briefly for BullMQ worker processing and reports how many raw alerts
 *      collapsed into deduplicated PostgreSQL incidents
 *   5. Cleans up all temporary test jobs, Redis keys, and test org data cleanly
 *
 * Usage (from `server/`):
 *   npm run loadtest:ingest
 *
 * Optional env overrides:
 *   BASE_URL=http://localhost:5000 CONCURRENCY=25 TOTAL_REQUESTS=250 npm run loadtest:ingest
 */

import { closePool, query } from '../db/pool.js';
import { closeRedis, prefixKey, redis } from '../db/redis.js';
import { aiTriageQueue, closeAiTriageQueue } from '../queues/aiTriage.queue.js';
import { closeIngestQueue, ingestQueue } from '../queues/ingest.queue.js';
import { hashApiKey } from '../utils/apiKey.js';

const BASE_URL = (process.env.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
const CONCURRENCY = Math.max(1, Number(process.env.CONCURRENCY) || 25);
const TOTAL_REQUESTS = Math.max(1, Number(process.env.TOTAL_REQUESTS) || 250);
const WORKER_SETTLE_TIMEOUT_MS = Math.max(2000, Number(process.env.WORKER_SETTLE_TIMEOUT_MS) || 12000);

const CRASH_CLUSTERS = [
  {
    service: 'payment-service',
    severity: 'CRITICAL',
    message: 'FATAL: remaining connection slots are reserved for non-replication superuser connections',
    stackTrace:
      'Error: remaining connection slots are reserved\n' +
      '    at Pool.connect (node_modules/pg-pool/index.js:45:11)\n' +
      '    at async chargeCard (src/services/payments.js:112:5)',
  },
  {
    service: 'api-gateway',
    severity: 'CRITICAL',
    message: 'CircuitBreakerOpenException: /api/v1/checkout upstream returned 502 Bad Gateway',
    stackTrace:
      'CircuitBreakerOpenException: upstream 502\n' +
      '    at GatewayRouter.proxy (src/proxy/router.js:88:13)\n' +
      '    at async dispatchRequest (src/server.js:64:9)',
  },
  {
    service: 'auth-service',
    severity: 'WARNING',
    message: 'Redis session cluster read timed out after 4500ms on primary shard',
    stackTrace:
      'TimeoutError: Redis GET exceeded 4500ms\n' +
      '    at SessionCache.lookup (src/cache/redisSession.js:52:15)\n' +
      '    at async verifyJwtSession (src/middleware/auth.js:34:7)',
  },
  {
    service: 'order-worker',
    severity: 'WARNING',
    message: 'DatabaseError: deadlock detected while updating inventory_reservations',
    stackTrace:
      'DatabaseError: deadlock detected (40P01)\n' +
      '    at OrderWorker.reserveStock (src/workers/orders.js:140:19)\n' +
      '    at async processBatch (src/workers/runner.js:73:11)',
  },
];

function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sortedAsc.length) - 1;
  const idx = Math.min(Math.max(rank, 0), sortedAsc.length - 1);
  return Number(sortedAsc[idx].toFixed(2));
}

async function apiJson(path, { method = 'GET', token, apiKey, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (apiKey) headers['x-api-key'] = apiKey;

  const start = performance.now();
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const elapsedMs = performance.now() - start;

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data, elapsedMs };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCollapseCount(orgId, expectedMinAlerts) {
  const deadline = Date.now() + WORKER_SETTLE_TIMEOUT_MS;
  let lastSnapshot = { alertCount: 0, incidentCount: 0 };

  while (Date.now() < deadline) {
    const res = await query(
      `SELECT
         (SELECT COUNT(*)::int FROM alerts WHERE org_id = $1)    AS alert_count,
         (SELECT COUNT(*)::int FROM incidents WHERE org_id = $1) AS incident_count;`,
      [orgId]
    );
    const alertCount = res.rows[0]?.alert_count || 0;
    const incidentCount = res.rows[0]?.incident_count || 0;
    lastSnapshot = { alertCount, incidentCount };

    if (alertCount >= expectedMinAlerts) {
      return { settled: true, ...lastSnapshot };
    }
    await sleep(400);
  }

  return { settled: false, ...lastSnapshot };
}

async function run() {
  const runId = Date.now();
  let orgId = null;
  let userId = null;
  let rawApiKey = null;
  const createdJobIds = [];

  console.log('\n============================================================');
  console.log('  AegisOps Node.js High-Concurrency Ingestion Benchmark');
  console.log('============================================================');
  console.log(`Target URL     : ${BASE_URL}`);
  console.log(`Total Requests : ${TOTAL_REQUESTS}`);
  console.log(`Concurrency    : ${CONCURRENCY}`);

  try {
    // 1. Provision isolated temporary benchmark org + API key
    const reg = await apiJson('/api/v1/auth/register-org', {
      method: 'POST',
      body: {
        orgName: `LoadTestOrg-${runId}`,
        name: 'Benchmark Runner',
        email: `loadtest.${runId}@aegisops.test`,
        password: 'BenchmarkPassword123!',
      },
    });

    if (reg.status !== 201 || !reg.data?.organization?.id) {
      throw new Error(
        `Failed to register temp org (${reg.status}): ${JSON.stringify(reg.data)}`
      );
    }

    orgId = reg.data.organization.id;
    userId = reg.data.user.id;

    const keyRes = await apiJson('/api/v1/api-keys', {
      method: 'POST',
      token: reg.data.accessToken,
      body: { name: `loadtest-key-${runId}` },
    });

    if (keyRes.status !== 201 || !keyRes.data?.apiKey?.rawKey) {
      throw new Error(`Failed to create temp API key (${keyRes.status})`);
    }
    rawApiKey = keyRes.data.apiKey.rawKey;

    // Warm up the Redis `apikey:<hash>` cache with 1 probe request before timed load?
    // Wait: we include every request cleanly, and 249/250 requests hit Redis cache directly.
    let nextIndex = 0;
    const durationsMs = [];
    const statusCounts = {};
    let networkErrors = 0;

    const suiteStart = performance.now();

    async function workerLoop() {
      while (true) {
        const idx = nextIndex++;
        if (idx >= TOTAL_REQUESTS) break;

        const template = CRASH_CLUSTERS[idx % CRASH_CLUSTERS.length];
        try {
          const r = await apiJson('/api/v1/ingest', {
            method: 'POST',
            apiKey: rawApiKey,
            body: {
              service: template.service,
              severity: template.severity,
              // Subtle runtime variance (request ID) verifies stack-trace normalization + semantic dedup
              message: `${template.message} (req_id=${runId}-${idx})`,
              stackTrace: template.stackTrace,
              metadata: { source: 'loadtest-ingest', idx },
            },
          });

          durationsMs.push(r.elapsedMs);
          statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
          if (r.data?.jobId) {
            createdJobIds.push(String(r.data.jobId));
          }
        } catch {
          networkErrors += 1;
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, () => workerLoop()));
    const totalElapsedMs = performance.now() - suiteStart;

    const sorted = [...durationsMs].sort((a, b) => a - b);
    const avgMs =
      durationsMs.length > 0
        ? Number((durationsMs.reduce((sum, v) => sum + v, 0) / durationsMs.length).toFixed(2))
        : 0;
    const throughputRps = Number(((TOTAL_REQUESTS / totalElapsedMs) * 1000).toFixed(2));
    const acceptedCount = statusCounts[202] || 0;
    const rateLimitedCount = statusCounts[429] || 0;

    console.log('\n--- HTTP Ingestion Results ---------------------------------');
    console.log(`Elapsed Time   : ${(totalElapsedMs / 1000).toFixed(2)} s`);
    console.log(`Throughput     : ${throughputRps} req/s`);
    console.log(`Status Breakdown: ${JSON.stringify(statusCounts)} (netErrors=${networkErrors})`);
    console.log(`Latency min    : ${sorted.length ? Number(sorted[0].toFixed(2)) : 0} ms`);
    console.log(`Latency avg    : ${avgMs} ms`);
    console.log(`Latency p50    : ${percentile(sorted, 50)} ms`);
    console.log(`Latency p95    : ${percentile(sorted, 95)} ms`);
    console.log(`Latency p99    : ${percentile(sorted, 99)} ms`);
    console.log(
      `Latency max    : ${sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0} ms`
    );

    if (rateLimitedCount > 0) {
      console.log(
        `\n[TIP] ${rateLimitedCount} requests hit HTTP 429 rate limiting. Temporarily set INGEST_RATE_LIMIT_MAX=10000 in server/.env during load tests to measure raw unthrottled throughput.`
      );
    }

    // Check PostgreSQL deduplication/collapse ratio if BullMQ worker is running
    if (acceptedCount > 0) {
      console.log('\n--- Worker Deduplication Collapse Check --------------------');
      const collapse = await waitForCollapseCount(orgId, acceptedCount);
      if (collapse.alertCount > 0) {
        const suppressionPct = Number(
          (((collapse.alertCount - collapse.incidentCount) / collapse.alertCount) * 100).toFixed(1)
        );
        console.log(
          `Processed      : ${collapse.alertCount}/${acceptedCount} alerts (settled=${collapse.settled})`
        );
        console.log(
          `Collapsed Ratio: ${collapse.alertCount} raw alerts -> ${collapse.incidentCount} PostgreSQL incidents (${suppressionPct}% noise suppressed)`
        );
      } else {
        console.log(
          'Worker offline : 0 alerts drained within settle window (run `npm --prefix worker run dev` to verify collapse ratio).'
        );
      }
    }

    console.log('============================================================\n');
  } finally {
    // 1. Remove remaining queued jobs in parallel batches first so the worker stops
    // acquiring new row locks for this temporary org while teardown runs.
    const BATCH_SIZE = 25;
    for (let i = 0; i < createdJobIds.length; i += BATCH_SIZE) {
      const batch = createdJobIds.slice(i, i + BATCH_SIZE);
      await Promise.allSettled(batch.map((jobId) => ingestQueue.remove(jobId)));
    }

    // 2. Give up to 1.5s for any already-active worker transactions (concurrency=5)
    // to commit cleanly before cascading DELETE on `organizations`.
    await sleep(1500);

    if (orgId) {
      const incidentRows = await query(
        'SELECT id FROM incidents WHERE org_id = $1;',
        [orgId]
      ).catch(() => ({ rows: [] }));
      await Promise.allSettled(
        incidentRows.rows.map((row) => aiTriageQueue.remove(`triage-${row.id}`))
      );

      const minuteBucket = Math.floor(Date.now() / 60_000);
      const keysToDelete = [
        prefixKey(`ratelimit:ingest:${orgId}`),
        ...CRASH_CLUSTERS.flatMap((c) => [
          prefixKey(`velocity:${orgId}:${c.service}:${minuteBucket}`),
          prefixKey(`velocity:${orgId}:${c.service}:${minuteBucket - 1}`),
        ]),
      ];
      if (rawApiKey) {
        keysToDelete.push(prefixKey(`apikey:${hashApiKey(rawApiKey)}`));
      }
      if (userId) {
        keysToDelete.push(prefixKey(`refresh:${userId}`));
      }

      await redis.del(...keysToDelete).catch(() => {});

      // Retry CASCADE delete briefly in case an active worker transaction just released locks
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await query('DELETE FROM organizations WHERE id = $1;', [orgId]);
          break;
        } catch (err) {
          if (err.code === '40P01' && attempt < 3) {
            await sleep(500 * attempt);
            continue;
          }
          break;
        }
      }
    }

    await Promise.allSettled([closeIngestQueue(), closeAiTriageQueue()]);
    await Promise.allSettled([closePool(), closeRedis()]);
  }
}

run().catch((err) => {
  console.error('\nLoad test failed:', err.message || err);
  process.exit(1);
});
