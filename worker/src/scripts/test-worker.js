/**
 * Day 06 End-to-End Worker, Alert Correlation & DLQ Verification Script.
 *
 * Prerequisites:
 *   1. API server running (`server`: npm run dev)
 *   2. Worker running (`worker`: npm run dev)
 *
 * Run from `worker/`:
 *   npm run test:worker
 */

import assert from 'node:assert/strict';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { env } from '../config/env.js';
import { closePool, query } from '../db/pool.js';
import { closeRedisConnections, prefixKey, pubRedis, REALTIME_EVENTS_CHANNEL } from '../db/redis.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const adminEmail = `worker.admin.${runId}@worker.test`;
const serviceName = `billing-worker-${runId}`;
const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

async function apiRequest(method, path, { token, apiKey, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (apiKey) headers['x-api-key'] = apiKey;

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

async function pollUntil(fn, { timeoutMs = 15_000, intervalMs = 250, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function run() {
  let orgId = null;
  let userId = null;
  let apiKeyHash = null;
  let dlqTestJobId = null;
  let dlqEntryId = null;

  const ingestQueue = new Queue('ingest-alerts', {
    connection: pubRedis,
    prefix: BULLMQ_PREFIX,
  });
  const dlqQueue = new Queue('dead-letter-alerts', {
    connection: pubRedis,
    prefix: BULLMQ_PREFIX,
  });

  // Temporary subscriber to verify Redis Pub/Sub events emitted after COMMIT
  const subRedis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  const receivedEvents = [];

  try {
    console.log(`Starting Day 06 Worker & DLQ Verification against ${BASE_URL}\n`);

    await subRedis.subscribe(REALTIME_EVENTS_CHANNEL);
    subRedis.on('message', (_channel, message) => {
      try {
        const parsed = JSON.parse(message);
        if (parsed.orgId) {
          receivedEvents.push(parsed);
        }
      } catch {
        // ignore non-JSON
      }
    });

    // 1. Register test org + API key
    const reg = await apiRequest('POST', '/api/v1/auth/register-org', {
      body: {
        orgName: `WorkerTestOrg-${runId}`,
        name: 'Worker Tester',
        email: adminEmail,
        password: 'TestPassword123!',
      },
    });
    assert.equal(reg.status, 201);
    orgId = reg.data.organization.id;
    userId = reg.data.user.id;

    const keyRes = await apiRequest('POST', '/api/v1/api-keys', {
      token: reg.data.accessToken,
      body: { name: `worker-test-key-${runId}` },
    });
    assert.equal(keyRes.status, 201);
    const rawApiKey = keyRes.data.apiKey.rawKey;

    const hashRes = await query('SELECT key_hash FROM api_keys WHERE id = $1;', [
      keyRes.data.apiKey.id,
    ]);
    apiKeyHash = hashRes.rows[0].key_hash;

    // 2. Fire 15 identical crashes with different dynamic user_ids, IPs, UUIDs, and timestamps
    console.log(`Firing 15 crash alerts for auto-registered service "${serviceName}"...`);
    const ingestPromises = [];
    for (let i = 1; i <= 15; i += 1) {
      const sec = String(i).padStart(2, '0');
      const reqUuid = `550e8400-e29b-41d4-a716-4466554400${sec}`;
      ingestPromises.push(
        apiRequest('POST', '/api/v1/ingest', {
          apiKey: rawApiKey,
          body: {
            service: serviceName,
            severity: i === 1 ? 'WARNING' : 'CRITICAL',
            message: `ERR_POOL_EXHAUSTED for user_id=${1000 + i} from 10.0.1.${i} req=${reqUuid} at 2026-12-11T23:10:${sec}Z`,
            stackTrace: [
              `Error: ERR_POOL_EXHAUSTED at 0x7fff5fbff${sec}0`,
              `    at Pool.connect (pg-pool/index.js:${40 + i}:${10 + i})`,
              '    at processCharge (services/billing.js:118:22)',
              '    at async handleWebhook (routes/webhook.js:42:9)',
            ].join('\n'),
            metadata: { attempt: i },
          },
        })
      );
    }

    const ingestResponses = await Promise.all(ingestPromises);
    for (const r of ingestResponses) {
      assert.equal(r.status, 202, `Expected 202 on ingest, got ${r.status}`);
    }
    console.log('PASS [1/4] All 15 alerts accepted with HTTP 202 Accepted');

    // 3. Wait for worker to drain all 15 jobs into PostgreSQL
    const finalCounts = await pollUntil(
      async () => {
        const svcRes = await query(
          `SELECT id, description FROM services WHERE org_id = $1 AND name = $2;`,
          [orgId, serviceName]
        );
        if (svcRes.rowCount === 0) return null;

        const alertRes = await query(
          `SELECT COUNT(*)::int AS total FROM alerts WHERE org_id = $1 AND service_id = $2;`,
          [orgId, svcRes.rows[0].id]
        );
        if (alertRes.rows[0].total < 15) return null;

        const incRes = await query(
          `SELECT id, status, severity, alert_count, version
           FROM incidents
           WHERE org_id = $1 AND service_id = $2;`,
          [orgId, svcRes.rows[0].id]
        );
        return {
          service: svcRes.rows[0],
          alertCountRows: alertRes.rows[0].total,
          incidents: incRes.rows,
        };
      },
      { label: '15 alerts to be processed by worker' }
    );

    assert.equal(
      finalCounts.service.description,
      'Auto-registered from incoming telemetry'
    );
    assert.equal(
      finalCounts.incidents.length,
      1,
      `Expected exactly 1 correlated incident, found ${finalCounts.incidents.length}`
    );
    assert.equal(finalCounts.incidents[0].alert_count, 15);
    assert.equal(finalCounts.incidents[0].severity, 'CRITICAL');
    assert.equal(finalCounts.alertCountRows, 15);
    console.log(
      `PASS [2/4] Worker correlated 15 noisy alerts into 1 incident (alert_count=15, severity=CRITICAL, version=${finalCounts.incidents[0].version})`
    );

    // 4. Verify Redis Pub/Sub events emitted after COMMIT
    const orgEvents = await pollUntil(
      async () => {
        const matches = receivedEvents.filter((e) => e.orgId === orgId);
        return matches.length >= 2 ? matches : null;
      },
      { timeoutMs: 5_000, label: 'Redis Pub/Sub realtime events' }
    );
    const hasCreated = orgEvents.some((e) => e.event === 'INCIDENT_CREATED');
    const hasUpdated = orgEvents.some((e) => e.event === 'INCIDENT_UPDATED');
    assert.ok(hasCreated, 'Expected INCIDENT_CREATED Pub/Sub event');
    assert.ok(hasUpdated, 'Expected INCIDENT_UPDATED Pub/Sub event');
    console.log(
      `PASS [3/4] Verified ${orgEvents.length} Redis Pub/Sub events on ${REALTIME_EVENTS_CHANNEL}`
    );

    // 5. Verify DLQ handling with 1 intentionally malformed job
    const poisonedJob = await ingestQueue.add(
      'process-alert',
      { malformed: true, orgId: 'not-a-valid-uuid' },
      {
        attempts: 2,
        backoff: { type: 'fixed', delay: 200 },
        removeOnFail: 100,
      }
    );
    dlqTestJobId = poisonedJob.id;

    const dlqMatch = await pollUntil(
      async () => {
        const jobs = await dlqQueue.getJobs(['wait', 'delayed', 'active', 'completed']);
        return jobs.find((j) => j.data?.originalJobId === dlqTestJobId) || null;
      },
      { timeoutMs: 10_000, label: 'poisoned job in dead-letter-alerts DLQ' }
    );
    dlqEntryId = dlqMatch.id;
    assert.ok(dlqMatch.data.failedReason.includes('Malformed alert job payload'));
    console.log(
      `PASS [4/4] Poisoned job ${dlqTestJobId} landed in ${BULLMQ_PREFIX}:dead-letter-alerts (dlqJobId=${dlqEntryId})`
    );

    console.log('\nAll 4 Day 06 Worker, Correlation & DLQ checks PASSED!');
  } finally {
    if (dlqEntryId) {
      await dlqQueue.remove(dlqEntryId).catch(() => {});
    }
    if (dlqTestJobId) {
      await ingestQueue.remove(dlqTestJobId).catch(() => {});
    }
    if (orgId) {
      const minuteBucket = Math.floor(Date.now() / 60_000);
      const keys = [
        prefixKey(`ratelimit:ingest:${orgId}`),
        prefixKey(`velocity:${orgId}:${serviceName}:${minuteBucket}`),
        prefixKey(`velocity:${orgId}:${serviceName}:${minuteBucket - 1}`),
      ];
      if (apiKeyHash) keys.push(prefixKey(`apikey:${apiKeyHash}`));
      if (userId) keys.push(prefixKey(`refresh:${userId}`));
      await pubRedis.del(...keys).catch(() => {});
      await query('DELETE FROM organizations WHERE id = $1;', [orgId]).catch(() => {});
    }

    await subRedis.quit().catch(() => {});
    await ingestQueue.close().catch(() => {});
    await dlqQueue.close().catch(() => {});
    await closeRedisConnections().catch(() => {});
    await closePool().catch(() => {});
  }
}

run().catch((err) => {
  console.error('\nDay 06 worker test FAILED:', err);
  process.exit(1);
});
