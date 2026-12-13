/**
 * Day 14 k6 Load Test — High-Concurrency Ingestion Spike & Throughput Proof
 *
 * Measures HTTP 202 Accepted ingestion latency and throughput across 4 services:
 *   payment-service, api-gateway, auth-service, order-worker
 *
 * Prerequisites before running:
 *   1. Start AegisOps API (`npm --prefix server run dev`) and Worker (`npm --prefix worker run dev`).
 *   2. Temporarily raise `INGEST_RATE_LIMIT_MAX=10000` in `server/.env` (and restart server)
 *      so this test measures true BullMQ ingestion capacity instead of tripping the 120/min limiter.
 *   3. Create an API Key in the UI (`/services`) or pass `-e API_KEY=aegis_live_...`.
 *
 * Example (Windows PowerShell):
 *   k6 run -e BASE_URL=http://localhost:5000 -e API_KEY=aegis_live_xxx load-tests/ingest-spike.js
 */

import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:5000').replace(/\/$/, '');
const API_KEY = (__ENV.API_KEY || '').trim();

export const options = {
  stages: [
    { duration: '10s', target: 10 }, // Warm-up ramp to 10 virtual users
    { duration: '20s', target: 40 }, // Sustained peak burst at 40 virtual users
    { duration: '5s', target: 0 },   // Graceful ramp-down
  ],
  thresholds: {
    // 95% of 202 Accepted ingestion calls must finish under 250ms
    http_req_duration: ['p(95)<250'],
    // Less than 1% failed requests allowed
    http_req_failed: ['rate<0.01'],
  },
};

const CRASH_TEMPLATES = [
  {
    service: 'payment-service',
    severity: 'CRITICAL',
    message: 'FATAL: remaining connection slots are reserved for non-replication superuser connections',
    stack:
      'Error: remaining connection slots are reserved\n' +
      '    at Pool._pulseQueue (node_modules/pg-pool/index.js:214:17)\n' +
      '    at async chargeCustomer (src/services/stripeGateway.js:88:11)',
  },
  {
    service: 'api-gateway',
    severity: 'CRITICAL',
    message: 'CircuitBreakerOpenException: upstream /api/v1/checkout responded with 502 Bad Gateway',
    stack:
      'CircuitBreakerOpenException: /api/v1/checkout\n' +
      '    at ProxyRouter.forward (src/proxy/router.js:142:19)\n' +
      '    at async handleRequest (src/server.js:76:5)',
  },
  {
    service: 'auth-service',
    severity: 'WARNING',
    message: 'Redis session store latency spike exceeded 4500ms budget during token validation',
    stack:
      'TimeoutError: Redis PING timed out after 4500ms\n' +
      '    at SessionStore.verify (src/auth/sessionStore.js:63:9)\n' +
      '    at async requireSession (src/middleware/auth.js:29:14)',
  },
  {
    service: 'order-worker',
    severity: 'WARNING',
    message: 'Deadlock detected on table inventory_reservations while committing batch order',
    stack:
      'DatabaseError: deadlock detected (SQLSTATE 40P01)\n' +
      '    at ReservationWorker.commit (src/workers/reservation.js:119:13)\n' +
      '    at async processOrderBatch (src/workers/batch.js:54:7)',
  },
];

export function setup() {
  if (!API_KEY) {
    throw new Error(
      'Missing API_KEY! Run with: k6 run -e API_KEY=aegis_live_... load-tests/ingest-spike.js'
    );
  }
  return {
    startedAt: new Date().toISOString(),
  };
}

export default function () {
  const template = CRASH_TEMPLATES[(__VU + __ITER) % CRASH_TEMPLATES.length];
  const payload = JSON.stringify({
    service: template.service,
    severity: template.severity,
    message: `${template.message} [vu=${__VU} iter=${__ITER}]`,
    stackTrace: template.stack,
    metadata: {
      source: 'k6-ingest-spike',
      vu: __VU,
      iter: __ITER,
    },
    timestamp: new Date().toISOString(),
  });

  const res = http.post(`${BASE_URL}/api/v1/ingest`, payload, {
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': API_KEY,
    },
    tags: { service: template.service },
  });

  check(res, {
    'status is 202 Accepted': (r) => r.status === 202,
    'response contains jobId': (r) => {
      try {
        const body = r.json();
        return Boolean(body && body.success === true && body.jobId);
      } catch {
        return false;
      }
    },
  });

  // Brief realistic pause between bursts from each VU so local/Redis Cloud limits aren't saturated
  sleep(0.2);
}

/**
 * Exports a compact JSON benchmark report to `load-tests/latest-summary.json`
 * and prints a clean human-readable console summary.
 */
export function handleSummary(data) {
  const durationMetrics = data.metrics?.http_req_duration?.values || {};
  const reqMetrics = data.metrics?.http_reqs?.values || {};
  const failMetrics = data.metrics?.http_req_failed?.values || {};
  const checks = data.root_group?.checks || [];

  const totalRequests = reqMetrics.count || 0;
  const throughputRps = Number((reqMetrics.rate || 0).toFixed(2));
  const errorRate = Number((failMetrics.rate || 0).toFixed(4));

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    stages: options.stages,
    totalRequests,
    throughputRps,
    errorRate,
    latencyMs: {
      avg: Number((durationMetrics.avg || 0).toFixed(2)),
      min: Number((durationMetrics.min || 0).toFixed(2)),
      p50: Number((durationMetrics.med || 0).toFixed(2)),
      p90: Number((durationMetrics['p(90)'] || 0).toFixed(2)),
      p95: Number((durationMetrics['p(95)'] || 0).toFixed(2)),
      max: Number((durationMetrics.max || 0).toFixed(2)),
    },
    checks: checks.map((c) => ({
      name: c.name,
      passes: c.passes,
      fails: c.fails,
    })),
    thresholds: data.thresholds || {},
  };

  const stdoutLines = [
    '',
    '============================================================',
    '  AegisOps k6 Ingestion Spike Benchmark Summary',
    '============================================================',
    `  Target URL     : ${BASE_URL}`,
    `  Total Requests : ${report.totalRequests}`,
    `  Throughput     : ${report.throughputRps} req/s`,
    `  Failed Rate    : ${(report.errorRate * 100).toFixed(2)}%`,
    `  Latency p50    : ${report.latencyMs.p50} ms`,
    `  Latency p95    : ${report.latencyMs.p95} ms`,
    `  Latency max    : ${report.latencyMs.max} ms`,
    '  Report saved   : load-tests/latest-summary.json',
    '============================================================',
    '',
  ];

  return {
    'load-tests/latest-summary.json': JSON.stringify(report, null, 2),
    stdout: stdoutLines.join('\n'),
  };
}
