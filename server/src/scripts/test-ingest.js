/**
 * Day 05 End-to-End Verification Script:
 *   1. Rejects missing API key -> 401
 *   2. Accepts valid crash payload -> 202 Accepted + BullMQ jobId + priority 1
 *   3. Deduplicates duplicate x-idempotency-key -> 202 { deduplicated: true } without adding a job
 *   4. Verifies Redis error-velocity counter incremented
 *   5. Trips Sliding-Window Rate Limiter past INGEST_RATE_LIMIT_MAX -> 429 Too Many Requests + Retry-After
 *
 * Run from `server/` while the API server is running (`npm run dev`):
 *   npm run test:ingest
 */

import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import { closePool, query } from '../db/pool.js';
import { closeRedis, prefixKey, redis } from '../db/redis.js';
import { closeIngestQueue, ingestQueue } from '../queues/ingest.queue.js';
import { hashApiKey } from '../utils/apiKey.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const adminEmail = `ingest.admin.${runId}@ingest.test`;

async function apiRequest(method, path, { token, apiKey, idempotencyKey, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (apiKey) headers['x-api-key'] = apiKey;
  if (idempotencyKey) headers['x-idempotency-key'] = idempotencyKey;

  const start = performance.now();
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const durationMs = Number((performance.now() - start).toFixed(2));

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  return { status: res.status, headers: res.headers, data, durationMs };
}

async function run() {
  let orgId = null;
  let userId = null;
  let rawApiKey = null;
  const createdJobIds = [];
  const createdIdempotencyKeys = [];

  try {
    console.log(`Starting Day 05 Ingestion Gate Test against ${BASE_URL}\n`);

    // 1. Setup temporary test organization + ADMIN + API key
    const reg = await apiRequest('POST', '/api/v1/auth/register-org', {
      body: {
        orgName: `IngestTestOrg-${runId}`,
        name: 'Ingest Tester',
        email: adminEmail,
        password: 'TestPassword123!',
      },
    });
    assert.equal(reg.status, 201, `Expected 201 on register-org, got ${reg.status}`);
    orgId = reg.data.organization.id;
    userId = reg.data.user.id;

    const keyRes = await apiRequest('POST', '/api/v1/api-keys', {
      token: reg.data.accessToken,
      body: { name: `ingest-test-key-${runId}` },
    });
    assert.equal(keyRes.status, 201);
    rawApiKey = keyRes.data.apiKey.rawKey;

    // 2. Missing x-api-key -> 401 Unauthorized
    const unauth = await apiRequest('POST', '/api/v1/ingest', {
      body: {
        service: 'payment-service',
        severity: 'CRITICAL',
        message: 'Unauthorized test',
      },
    });
    assert.equal(unauth.status, 401);
    console.log('PASS [1/5] Missing x-api-key rejected with 401 Unauthorized');

    // 3. Valid ingestion payload -> 202 Accepted + BullMQ jobId + priority=1
    const idemKey1 = `idem-${runId}-crash-1`;
    createdIdempotencyKeys.push(idemKey1);

    const samplePayload = {
      service: 'payment-service',
      severity: 'CRITICAL',
      message: 'ERR_POOL_EXHAUSTED: remaining connection slots are reserved',
      stack: 'Error: ERR_POOL_EXHAUSTED\n    at Pool.connect (pg-pool/index.js:45:11)',
      metadata: { region: 'ap-south-1', pod: 'payment-7f9b' },
    };

    const ingest1 = await apiRequest('POST', '/api/v1/ingest', {
      apiKey: rawApiKey,
      idempotencyKey: idemKey1,
      body: samplePayload,
    });
    assert.equal(
      ingest1.status,
      202,
      `Expected 202 Accepted, got ${ingest1.status}: ${JSON.stringify(ingest1.data)}`
    );
    assert.equal(ingest1.data.status, 'QUEUED');
    assert.ok(ingest1.data.jobId, 'Expected BullMQ jobId');
    assert.equal(
      ingest1.headers.get('x-ratelimit-limit'),
      String(env.INGEST_RATE_LIMIT_MAX)
    );
    createdJobIds.push(ingest1.data.jobId);

    const queuedJob = await ingestQueue.getJob(ingest1.data.jobId);
    assert.ok(queuedJob, 'Expected BullMQ job to exist in Redis');
    assert.equal(queuedJob.opts.priority, 1, 'CRITICAL alert should have priority 1');
    assert.equal(queuedJob.data.orgId, orgId);
    assert.equal(queuedJob.data.stackTrace, samplePayload.stack);

    console.log(
      `PASS [2/5] POST /api/v1/ingest -> 202 Accepted in ${ingest1.durationMs}ms (jobId=${ingest1.data.jobId}, priority=1)`
    );

    // 4. Duplicate x-idempotency-key -> 202 { deduplicated: true } & NO second job queued
    const countsBeforeDup = await ingestQueue.getJobCounts('wait', 'prioritized', 'delayed');
    const dup = await apiRequest('POST', '/api/v1/ingest', {
      apiKey: rawApiKey,
      idempotencyKey: idemKey1,
      body: samplePayload,
    });
    const countsAfterDup = await ingestQueue.getJobCounts('wait', 'prioritized', 'delayed');

    assert.equal(dup.status, 202);
    assert.equal(dup.data.deduplicated, true);
    assert.equal(
      countsAfterDup.wait + countsAfterDup.prioritized + countsAfterDup.delayed,
      countsBeforeDup.wait + countsBeforeDup.prioritized + countsBeforeDup.delayed,
      'Duplicate idempotency key must NOT enqueue another BullMQ job'
    );
    console.log('PASS [3/5] Duplicate x-idempotency-key -> 202 { deduplicated: true } (no duplicate BullMQ job)');

    // 5. Verify Redis error-velocity bucket counter incremented
    const minuteBucket = Math.floor(Date.now() / 60_000);
    const velocityKey = prefixKey(`velocity:${orgId}:payment-service:${minuteBucket}`);
    const velocityValue = Number(await redis.get(velocityKey));
    assert.ok(velocityValue >= 1, `Expected Redis velocity counter >= 1, got ${velocityValue}`);
    console.log(`PASS [4/5] Redis velocity counter verified (${velocityKey}=${velocityValue})`);

    // 6. Rate limiter check: push past INGEST_RATE_LIMIT_MAX -> 429 Too Many Requests
    // We already sent 2 requests (ingest1 + dup) in this window. Send remaining + 2 more.
    const maxLimit = env.INGEST_RATE_LIMIT_MAX;
    const requestsNeeded = Math.max(1, maxLimit); // guarantees exceeding maxLimit
    const batchSize = 20;
    const responses = [];

    for (let sent = 0; sent < requestsNeeded; sent += batchSize) {
      const sliceCount = Math.min(batchSize, requestsNeeded - sent);
      const batch = [];
      for (let i = 0; i < sliceCount; i += 1) {
        const idx = sent + i;
        batch.push(
          apiRequest('POST', '/api/v1/ingest', {
            apiKey: rawApiKey,
            body: {
              service: 'payment-service',
              severity: 'INFO',
              message: `Rate limit probe #${idx}`,
            },
          })
        );
      }
      const batchRes = await Promise.all(batch);
      for (const r of batchRes) {
        responses.push(r);
        if (r.data?.jobId) {
          createdJobIds.push(r.data.jobId);
        }
      }
    }

    const acceptedCount = responses.filter((r) => r.status === 202).length;
    const rateLimited = responses.filter((r) => r.status === 429);
    assert.ok(
      rateLimited.length >= 1,
      `Expected >=1 429 Too Many Requests after ${maxLimit + 2} total requests, got ${rateLimited.length}`
    );
    const sample429 = rateLimited[0];
    assert.equal(sample429.data.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(sample429.headers.get('retry-after')) >= 1, 'Expected Retry-After header');
    assert.equal(sample429.headers.get('x-ratelimit-remaining'), '0');

    console.log(
      `PASS [5/5] Sliding-Window Rate Limiter enforced (limit=${maxLimit}, 202s=${acceptedCount}, 429s=${rateLimited.length}, Retry-After=${sample429.headers.get('retry-after')}s)`
    );

    console.log('\nAll 5 Day 05 Ingestion Gate assertions PASSED!');
  } finally {
    // Clean up all BullMQ test jobs, Redis test keys, and PostgreSQL test org
    for (const jobId of createdJobIds) {
      await ingestQueue.remove(jobId).catch(() => {});
    }
    if (orgId) {
      const minuteBucket = Math.floor(Date.now() / 60_000);
      const keysToDelete = [
        prefixKey(`ratelimit:ingest:${orgId}`),
        prefixKey(`velocity:${orgId}:payment-service:${minuteBucket}`),
        prefixKey(`velocity:${orgId}:payment-service:${minuteBucket - 1}`),
        ...createdIdempotencyKeys.map((k) => prefixKey(`idempotency:${orgId}:${k}`)),
      ];
      if (rawApiKey) {
        keysToDelete.push(prefixKey(`apikey:${hashApiKey(rawApiKey)}`));
      }
      if (userId) {
        keysToDelete.push(prefixKey(`refresh:${userId}`));
      }
      await redis.del(...keysToDelete).catch(() => {});
      await query('DELETE FROM organizations WHERE id = $1;', [orgId]).catch(() => {});
    }

    await closeIngestQueue().catch(() => {});
    await Promise.allSettled([closePool(), closeRedis()]);
  }
}

run().catch((err) => {
  console.error('\nDay 05 ingestion test FAILED:', err);
  process.exit(1);
});
