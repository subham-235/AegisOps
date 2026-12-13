import crypto from 'node:crypto';
import { generateEmbedding, toPgVector } from '../ai/embeddings.js';
import { query, withTransaction } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { enqueueAlertJob } from '../queues/ingest.queue.js';
import { chunkMarkdownText } from '../utils/chunker.js';
import { logger } from '../utils/logger.js';

const VELOCITY_BUCKET_TTL_SECONDS = 3_600;

const DEMO_SERVICES = [
  {
    name: 'api-gateway',
    description: 'Edge HTTP router, JWT verifier, and downstream circuit breaker proxy',
  },
  {
    name: 'payment-service',
    description: 'Checkout billing service backed by PostgreSQL via PgBouncer',
  },
  {
    name: 'auth-service',
    description: 'Authentication token issuer and Redis session validator',
  },
  {
    name: 'order-worker',
    description: 'Asynchronous fulfillment and inventory queue consumer',
  },
];

const DEFAULT_SRE_RUNBOOK_MD = `# AegisOps Default SRE Runbook

## 1. PostgreSQL Connection Pool Exhaustion (payment-service)
**Symptoms:** \`ERR_POOL_EXHAUSTED\`, \`remaining connection slots are reserved\`, \`sorry, too many clients already\`, or \`ConnectionPoolExhaustedError: unable to allocate new pg client\`.

### Triage & Remediation
- Inspect recent deployments on \`payment-service\` for PgBouncer or \`max_client_conn\` / pool size reductions.
- If triggered right after a recent release (e.g. hotfix reducing pool limits), execute **ROLLBACK_DEPLOYMENT** via Human-in-the-Loop approval.
- Otherwise run \`SHOW POOLS;\` in PgBouncer admin console and execute **RESTART_POOL** to drain idle-in-transaction connections.

## 2. Upstream Gateway 502 / 504 Timeouts (api-gateway & order-worker)
**Symptoms:** \`CircuitBreakerOpenException\`, \`504 Gateway Timeout\`, or queue consumer backlog spikes on \`order-worker\`.

### Triage & Remediation
- Check correlated upstream incidents on \`auth-service\` and \`payment-service\` before restarting edge proxies.
- If queue consumer concurrency is saturated under burst traffic, execute **SCALE_WORKERS** to absorb backlog latency.

## 3. Auth Session Store Redis Latency (auth-service)
**Symptoms:** Redis session store latency > 4000ms causing cascading downstream verification timeouts.

### Triage & Remediation
- Check Redis Cloud memory utilization and slow commands (\`SLOWLOG GET 10\`), verify key eviction policy, and avoid unbounded key scans.`;

export const CHAOS_SCENARIOS = [
  {
    id: 'BAD_DEPLOY_DB_EXHAUSTION',
    title: 'Bad Deployment + DB Pool Exhaustion',
    category: 'Semantic Dedup & ReAct',
    severity: 'CRITICAL',
    alertsCount: 10,
    description:
      'Logs deployment v2.18.4-hotfix (8f3c91a) on payment-service, then fires 10 differently worded PostgreSQL connection pool crashes with stack traces.',
    layers: ['pgvector Dedup', 'LangChain ReAct', 'Deploy Correlation', 'HITL Approval'],
  },
  {
    id: 'CASCADING_GATEWAY_OUTAGE',
    title: 'Cascading Multi-Service Outage',
    category: 'Cross-Service Correlation',
    severity: 'CRITICAL',
    alertsCount: 3,
    description:
      'Simulates a 2-second failure domino chain across auth-service (Redis latency) -> payment-service (504 timeout) -> api-gateway (CircuitBreaker 502).',
    layers: ['Multi-Service Errors', 'LangChain ReAct', 'Live War Room'],
  },
  {
    id: 'RECURRING_CACHE_HIT_TEST',
    title: 'Recurring Outage — Semantic LLM Cache Proof',
    category: 'Semantic LLM Cache',
    severity: 'CRITICAL',
    alertsCount: 1,
    description:
      'Fires a ConnectionPoolExhaustedError crash on payment-service designed to trigger a sub-50ms pgvector Semantic Cache Hit when a matching prior incident exists.',
    layers: ['pgvector Cache >= 0.90', 'Zero Groq API Call', 'Redis Hit Metric'],
  },
  {
    id: 'ALERT_STORM_BURST',
    title: '25-Alert Traffic Storm & Deduplication Stress',
    category: 'Queue & Throughput',
    severity: 'WARNING',
    alertsCount: 25,
    description:
      'Blasts 25 rapid errors across order-worker and api-gateway (including 5 duplicate idempotency keys) to stress BullMQ concurrency and Noise Suppression.',
    layers: ['BullMQ Priority', 'Idempotency Guard', 'Noise Suppression KPI'],
  },
];

export function listChaosScenarios() {
  return CHAOS_SCENARIOS;
}

/**
 * Ensures baseline microservices (`api-gateway`, `payment-service`, `auth-service`,
 * `order-worker`) and a seeded Hybrid RAG SRE Runbook exist for `orgId` so
 * chaos scenarios produce full AI correlations immediately in fresh orgs.
 */
export async function ensureDemoBaseline(orgId) {
  const serviceMap = {};

  for (const svc of DEMO_SERVICES) {
    await query(
      `INSERT INTO services (org_id, name, description)
       VALUES ($1, $2, $3)
       ON CONFLICT (org_id, name) DO NOTHING;`,
      [orgId, svc.name, svc.description]
    );
  }

  const svcRows = await query(
    `SELECT id, name
     FROM services
     WHERE org_id = $1 AND name = ANY($2::text[]);`,
    [orgId, DEMO_SERVICES.map((s) => s.name)]
  );
  for (const row of svcRows.rows) {
    serviceMap[row.name] = row.id;
  }

  const runbookCheck = await query(
    `SELECT 1 FROM runbook_chunks WHERE org_id = $1 LIMIT 1;`,
    [orgId]
  );

  let seededRunbook = false;
  if (runbookCheck.rowCount === 0) {
    const chunks = chunkMarkdownText(DEFAULT_SRE_RUNBOOK_MD, {
      maxChunkSize: 600,
      overlap: 100,
    });

    const embedded = [];
    for (const content of chunks) {
      const vec = await generateEmbedding(content);
      embedded.push({ content, vectorLiteral: toPgVector(vec) });
    }

    await withTransaction(async (client) => {
      // Re-check inside transaction in case two trigger calls arrived concurrently.
      const guard = await client.query(
        `SELECT 1 FROM runbook_chunks WHERE org_id = $1 LIMIT 1;`,
        [orgId]
      );
      if (guard.rowCount > 0) return;

      const values = [];
      const placeholders = embedded.map((chunk, idx) => {
        const offset = idx * 4;
        values.push(orgId, 'AegisOps_Default_SRE_Runbook.md', chunk.content, chunk.vectorLiteral);
        return `($${offset + 1}, NULL, $${offset + 2}, 'RUNBOOK', $${offset + 3}, $${offset + 4}::vector)`;
      });

      await client.query(
        `INSERT INTO runbook_chunks (org_id, service_id, source_title, source_type, content, embedding)
         VALUES ${placeholders.join(', ')};`,
        values
      );
      seededRunbook = true;
    });
  }

  return { serviceMap, seededRunbook };
}

async function dispatchChaosAlert(orgId, alert) {
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const velocityKey = prefixKey(`velocity:${orgId}:${alert.service}:${minuteBucket}`);

  try {
    await redis
      .multi()
      .incr(velocityKey)
      .expire(velocityKey, VELOCITY_BUCKET_TTL_SECONDS)
      .exec();
  } catch (err) {
    logger.warn('chaos', 'Failed to increment velocity counter during chaos', {
      message: err.message,
    });
  }

  await enqueueAlertJob({
    orgId,
    apiKeyId: null,
    idempotencyKey: alert.idempotencyKey || null,
    service: alert.service,
    severity: alert.severity,
    message: alert.message,
    stackTrace: alert.stackTrace || null,
    metadata: {
      source: 'chaos-simulator',
      scenarioId: alert.scenarioId,
      ...(alert.metadata || {}),
    },
    receivedAt: new Date().toISOString(),
  });
}

function scheduleStaggeredAlerts(orgId, alerts, intervalMs) {
  alerts.forEach((alert, idx) => {
    if (idx === 0) {
      dispatchChaosAlert(orgId, alert).catch((err) => {
        logger.error('chaos', 'Failed dispatching immediate chaos alert', {
          scenarioId: alert.scenarioId,
          message: err.message,
        });
      });
      return;
    }

    const timer = setTimeout(() => {
      dispatchChaosAlert(orgId, alert).catch((err) => {
        logger.error('chaos', 'Failed dispatching staggered chaos alert', {
          scenarioId: alert.scenarioId,
          index: idx,
          message: err.message,
        });
      });
    }, idx * intervalMs);
    timer.unref();
  });
}

/**
 * Triggers one of 4 Chaos Engineering fault-injection scenarios for `orgId`.
 * Populates demo baseline services/runbook if empty, records realistic deployment
 * state when applicable, and pushes prioritized alerts into BullMQ.
 */
export async function triggerChaosScenario({ orgId, scenarioId }) {
  const { serviceMap, seededRunbook } = await ensureDemoBaseline(orgId);
  const batchId = crypto.randomBytes(4).toString('hex');

  if (scenarioId === 'BAD_DEPLOY_DB_EXHAUSTION') {
    const paymentServiceId = serviceMap['payment-service'];
    await query(
      `INSERT INTO deployments (org_id, service_id, version_tag, commit_message, deployed_by)
       VALUES ($1, $2, 'v2.18.4-hotfix', $3, 'github-actions[bot]');`,
      [
        orgId,
        paymentServiceId,
        'hotfix(pgbouncer): tighten max_client_conn & pool acquire timeout [8f3c91a] (status: DEPLOYED)',
      ]
    );

    const dbStack =
      'Error: PostgreSQL connection pool failure\n' +
      '    at PgPool.connect (src/db/pool.js:42:11)\n' +
      '    at executePaymentCharge (src/services/payment.js:118:22)\n' +
      '    at Layer.handle (node_modules/express/lib/router/layer.js:95:5)';

    const messages = [
      'FATAL: remaining connection slots are reserved for non-replication superuser connections',
      'Timeout acquiring client from PostgreSQL pool after 5000ms',
      'Error: sorry, too many clients already on primary node',
      'Database pool saturation: unable to checkout open connection slot',
      'ERR_POOL_EXHAUSTED: all 20 PostgreSQL pool connections busy on checkout transaction',
      'PgBouncer client_login_timeout: connection pool exhausted for database aegisops',
      'PostgreSQL PoolError: waiting client queue exceeded limit while acquiring connection',
      'Database connection checkout timeout: no idle clients available in pg pool',
      'FATAL: connection slots exhausted on primary PostgreSQL instance',
      'Error: cannot acquire PostgreSQL client connection before 5000ms deadline',
    ];

    const alerts = messages.map((msg, i) => ({
      scenarioId,
      service: 'payment-service',
      severity: 'CRITICAL',
      message: msg,
      stackTrace: dbStack,
      metadata: { chaosBatch: batchId, index: i + 1 },
    }));

    scheduleStaggeredAlerts(orgId, alerts, 180);

    return {
      scenarioId,
      alertsScheduled: alerts.length,
      seededRunbook,
      summary:
        'Recorded deployment v2.18.4-hotfix (8f3c91a) on payment-service and scheduled 10 varied DB pool crashes.',
    };
  }

  if (scenarioId === 'CASCADING_GATEWAY_OUTAGE') {
    const alerts = [
      {
        scenarioId,
        service: 'auth-service',
        severity: 'CRITICAL',
        message: 'Redis session store latency spike > 4500ms during token introspection',
        stackTrace:
          'RedisTimeoutError: Command timed out after 4500ms\n    at verifySessionToken (src/services/auth.js:64:15)',
        metadata: { chaosBatch: batchId, hop: 1 },
      },
      {
        scenarioId,
        service: 'payment-service',
        severity: 'CRITICAL',
        message: 'Upstream auth verification timeout 504 Gateway Timeout on /internal/auth/verify',
        stackTrace:
          'UpstreamTimeoutError: Request to auth-service failed with 504\n    at authorizeCheckout (src/clients/authClient.js:39:11)',
        metadata: { chaosBatch: batchId, hop: 2 },
      },
      {
        scenarioId,
        service: 'api-gateway',
        severity: 'CRITICAL',
        message: 'CircuitBreakerOpenException: /api/v1/checkout 502 Bad Gateway',
        stackTrace:
          'CircuitBreakerOpenException: Downstream payment-service tripped error threshold\n    at routeCheckout (src/gateway/router.js:142:9)',
        metadata: { chaosBatch: batchId, hop: 3 },
      },
    ];

    scheduleStaggeredAlerts(orgId, alerts, 900);

    return {
      scenarioId,
      alertsScheduled: alerts.length,
      seededRunbook,
      summary:
        'Scheduled 3-hop cascading failure across auth-service -> payment-service -> api-gateway.',
    };
  }

  if (scenarioId === 'RECURRING_CACHE_HIT_TEST') {
    const alerts = [
      {
        scenarioId,
        service: 'payment-service',
        severity: 'CRITICAL',
        message:
          'ConnectionPoolExhaustedError: unable to allocate new pg client within 3000ms',
        stackTrace:
          'ConnectionPoolExhaustedError: unable to allocate new pg client within 3000ms\n    at PgPool.connect (src/db/pool.js:42:11)\n    at executePaymentCharge (src/services/payment.js:118:22)',
        metadata: { chaosBatch: batchId, cacheProbe: true },
      },
    ];

    scheduleStaggeredAlerts(orgId, alerts, 0);

    return {
      scenarioId,
      alertsScheduled: alerts.length,
      seededRunbook,
      summary:
        'Dispatched ConnectionPoolExhaustedError on payment-service to probe pgvector Semantic LLM Cache.',
    };
  }

  if (scenarioId === 'ALERT_STORM_BURST') {
    const alerts = [];
    for (let i = 0; i < 20; i += 1) {
      const isWorker = i % 2 === 0;
      const duplicateTag = i < 5 ? `storm-${batchId}-dup-${i + 1}` : null;
      alerts.push({
        scenarioId,
        service: isWorker ? 'order-worker' : 'api-gateway',
        severity: i % 4 === 0 ? 'CRITICAL' : 'WARNING',
        idempotencyKey: duplicateTag,
        message: isWorker
          ? `OrderFulfillmentLockTimeout: Failed acquiring Redis inventory lock for order #${10_000 + i} after 2500ms`
          : `UpstreamTimeoutError: GET /api/v1/orders 504 gateway deadline exceeded (trace=${batchId}-${i})`,
        stackTrace: isWorker
          ? 'LockTimeoutError: inventory lock contention\n    at reserveStock (src/workers/orderProcessor.js:88:14)'
          : 'TimeoutError: upstream response timeout\n    at proxyHandler (src/gateway/orders.js:51:10)',
        metadata: { chaosBatch: batchId, stormIndex: i + 1 },
      });
    }

    // Add 5 deliberate duplicate idempotency retries to verify deduplication under load.
    for (let d = 0; d < 5; d += 1) {
      alerts.push({
        scenarioId,
        service: d % 2 === 0 ? 'order-worker' : 'api-gateway',
        severity: 'WARNING',
        idempotencyKey: `storm-${batchId}-dup-${d + 1}`,
        message: `Retry duplicate storm event #${d + 1}`,
        metadata: { chaosBatch: batchId, duplicateRetry: true },
      });
    }

    scheduleStaggeredAlerts(orgId, alerts, 55);

    return {
      scenarioId,
      alertsScheduled: alerts.length,
      seededRunbook,
      summary:
        'Unleashed 25-alert storm across order-worker and api-gateway (including 5 duplicate idempotency retries).',
    };
  }

  throw new Error(`Unsupported chaos scenarioId: "${scenarioId}"`);
}
