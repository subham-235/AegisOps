/**
 * Day 09 Verification Script: Local ONNX Embeddings + pgvector Semantic Deduplication.
 *
 * Fires 5 alerts for `payment-service`:
 *   - 4 differently worded PostgreSQL pool exhaustion crashes (distinct SHA-256 hashes)
 *   - 1 completely unrelated Stripe webhook HMAC error
 *
 * Verifies:
 *   - Total incidents created = 2 (NOT 5)
 *   - Incident #1 has alert_count = 4 (merging all 4 DB errors via SEMANTIC_VECTOR)
 *   - Incident #2 has alert_count = 1 (Stripe webhook error kept separate)
 *
 * Run from `worker/` while `server/` (`npm run dev`) and `worker/` (`npm run dev`) are running:
 *   npm run test:semantic
 */

import assert from 'node:assert/strict';
import { env } from '../config/env.js';
import { closePool, query } from '../db/pool.js';
import { closeRedisConnections, prefixKey, pubRedis } from '../db/redis.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const adminEmail = `semantic.admin.${runId}@semantic.test`;
const serviceName = `payment-service-${runId}`;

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

async function pollUntil(fn, { timeoutMs = 45_000, intervalMs = 400, label = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function run() {
  let orgId = null;
  let userId = null;
  let apiKeyHash = null;

  try {
    console.log(`Starting Day 09 Semantic Deduplication Test against ${BASE_URL}\n`);

    // 1. Register temporary org + API key
    const reg = await apiRequest('POST', '/api/v1/auth/register-org', {
      body: {
        orgName: `SemanticTestOrg-${runId}`,
        name: 'Semantic Tester',
        email: adminEmail,
        password: 'TestPassword123!',
      },
    });
    assert.equal(reg.status, 201, `Expected 201 on register-org, got ${reg.status}`);
    orgId = reg.data.organization.id;
    userId = reg.data.user.id;

    const keyRes = await apiRequest('POST', '/api/v1/api-keys', {
      token: reg.data.accessToken,
      body: { name: `semantic-key-${runId}` },
    });
    assert.equal(keyRes.status, 201);
    const rawApiKey = keyRes.data.apiKey.rawKey;

    const hashRes = await query('SELECT key_hash FROM api_keys WHERE id = $1;', [
      keyRes.data.apiKey.id,
    ]);
    apiKeyHash = hashRes.rows[0].key_hash;

    // 2. Fire 5 crashes: 4 differently worded DB pool crashes + 1 unrelated Stripe webhook error
    const payloads = [
      {
        service: serviceName,
        severity: 'CRITICAL',
        message:
          'FATAL: remaining connection slots are reserved for non-replication superuser connections',
      },
      {
        service: serviceName,
        severity: 'CRITICAL',
        message:
          'PostgreSQL connection pool exhausted: timeout acquiring client after 5000ms',
      },
      {
        service: serviceName,
        severity: 'CRITICAL',
        message:
          'Error: sorry, too many clients already on primary database node',
      },
      {
        service: serviceName,
        severity: 'CRITICAL',
        message:
          'Database pool saturation: unable to checkout open connection slot',
      },
      {
        service: serviceName,
        severity: 'CRITICAL',
        message:
          'StripeWebhookError: Invalid HMAC-SHA256 signature header on /api/webhooks/stripe',
      },
    ];

    console.log(`Sending 5 distinct error messages for "${serviceName}"...`);
    for (const payload of payloads) {
      const res = await apiRequest('POST', '/api/v1/ingest', {
        apiKey: rawApiKey,
        body: payload,
      });
      assert.equal(res.status, 202, `Expected 202 on ingest, got ${res.status}`);
    }

    // 3. Wait for worker to embed + deduplicate all 5 alerts into PostgreSQL
    const result = await pollUntil(
      async () => {
        const svcRes = await query(
          'SELECT id FROM services WHERE org_id = $1 AND name = $2;',
          [orgId, serviceName]
        );
        if (svcRes.rowCount === 0) return null;

        const serviceId = svcRes.rows[0].id;
        const alertsRes = await query(
          'SELECT id, incident_id, message, metadata FROM alerts WHERE org_id = $1 AND service_id = $2 ORDER BY created_at ASC;',
          [orgId, serviceId]
        );
        if (alertsRes.rowCount < 5) return null;

        const incidentsRes = await query(
          `SELECT id, title, alert_count, embedding IS NOT NULL AS has_embedding
           FROM incidents
           WHERE org_id = $1 AND service_id = $2
           ORDER BY alert_count DESC;`,
          [orgId, serviceId]
        );
        return { alerts: alertsRes.rows, incidents: incidentsRes.rows };
      },
      { label: '5 semantic alerts to be processed by worker' }
    );

    console.log('\nIncidents created:', result.incidents);
    console.log(
      'Alert match metadata:',
      result.alerts.map((a) => ({
        message: a.message.slice(0, 50),
        matchedVia: a.metadata?.matchedVia,
        similarity: a.metadata?.similarity,
      }))
    );

    assert.equal(
      result.incidents.length,
      2,
      `Expected 2 incidents (4 DB crashes merged + 1 Stripe separate), got ${result.incidents.length}`
    );
    assert.equal(result.incidents[0].alert_count, 4);
    assert.equal(result.incidents[0].has_embedding, true);
    assert.equal(result.incidents[1].alert_count, 1);
    assert.equal(result.incidents[1].has_embedding, true);

    const semanticMatches = result.alerts.filter(
      (a) => a.metadata?.matchedVia === 'SEMANTIC_VECTOR'
    );
    assert.equal(
      semanticMatches.length,
      3,
      `Expected 3 SEMANTIC_VECTOR merges (after 1st DB incident opened), got ${semanticMatches.length}`
    );

    console.log(
      '\nPASS: 4 differently worded DB crashes grouped into 1 incident, and 1 unrelated crash kept separate'
    );
  } finally {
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
    await closeRedisConnections().catch(() => {});
    await closePool().catch(() => {});
  }
}

run().catch((err) => {
  console.error('\nDay 09 semantic deduplication test FAILED:', err);
  process.exit(1);
});
