/**
 * End-to-end verification script for Day 03 (API Keys, Services/Deployments & Runbook FTS).
 *
 * Prerequisites:
 *   1. server/.env has DATABASE_URL, REDIS_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
 *   2. `npm run db:migrate` has been run
 *   3. API server is running (`npm run dev` on port 5000, or pass BASE_URL=...)
 *
 * Run from `server/`:
 *   node scripts/verify-day03.js
 */

import assert from 'node:assert/strict';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const adminEmail = `day03.admin.${runId}@payops.io`;

async function request(method, path, { token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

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

async function run() {
  console.log(`Testing AegisOps Day 03 API at ${BASE_URL} (runId=${runId})\n`);

  // 1. Register org + ADMIN user to obtain JWT
  const reg = await request('POST', '/api/v1/auth/register-org', {
    body: {
      orgName: `PayOps-${runId}`,
      name: 'Day03 Admin',
      email: adminEmail,
      password: 'StrongPassword123!',
    },
  });
  assert.equal(reg.status, 201, `Expected 201 on register-org, got ${reg.status}`);
  const token = reg.data.accessToken;
  console.log('PASS [1/8] Registered organization & obtained ADMIN JWT');

  // 2. Create service `payment-service`
  const svcRes = await request('POST', '/api/v1/services', {
    token,
    body: {
      name: 'payment-service',
      description: 'Processes credit card & UPI charges via Stripe and PgBouncer',
      webhookUrl: 'https://hooks.example.com/payment-alerts',
    },
  });
  assert.equal(svcRes.status, 201, `Expected 201 creating service, got ${svcRes.status}: ${JSON.stringify(svcRes.data)}`);
  const serviceId = svcRes.data.service.id;
  console.log('PASS [2/8] POST /api/v1/services -> 201 Created (payment-service)');

  // 3. Record deployment `v1.4.2`
  const depRes = await request('POST', `/api/v1/services/${serviceId}/deployments`, {
    token,
    body: {
      versionTag: 'v1.4.2',
      commitMessage: 'Increase PgBouncer max_client_conn for payment-service',
    },
  });
  assert.equal(depRes.status, 201, `Expected 201 recording deployment, got ${depRes.status}`);

  const listSvcRes = await request('GET', '/api/v1/services', { token });
  assert.equal(listSvcRes.status, 200);
  const paymentSvc = listSvcRes.data.services.find((s) => s.id === serviceId);
  assert.equal(paymentSvc.latestDeployment.versionTag, 'v1.4.2');
  assert.equal(paymentSvc.openIncidentCount, 0);

  const listDepsRes = await request('GET', `/api/v1/services/${serviceId}/deployments`, { token });
  assert.equal(listDepsRes.status, 200);
  assert.equal(listDepsRes.data.deployments.length, 1);
  console.log('PASS [3/8] Deployment v1.4.2 recorded & returned via LEFT JOIN LATERAL');

  // 4. Generate API key as ADMIN -> rawKey shown once, GET /api-keys hides key_hash & rawKey
  const keyCreateRes = await request('POST', '/api/v1/api-keys', {
    token,
    body: { name: 'payment-prod-ingestor' },
  });
  assert.equal(keyCreateRes.status, 201, `Expected 201 creating API key, got ${keyCreateRes.status}`);
  const createdKey = keyCreateRes.data.apiKey;
  assert.ok(createdKey.rawKey.startsWith('aegis_live_'), 'Expected aegis_live_ prefix');
  assert.equal(createdKey.rawKey.length, 59, 'Expected aegis_live_ + 48 hex chars = 59 chars');
  assert.equal(createdKey.keyPrefix, createdKey.rawKey.slice(0, 16));

  const listKeysRes = await request('GET', '/api/v1/api-keys', { token });
  assert.equal(listKeysRes.status, 200);
  assert.equal(listKeysRes.data.apiKeys.length, 1);
  assert.equal(listKeysRes.data.apiKeys[0].rawKey, undefined);
  assert.equal(listKeysRes.data.apiKeys[0].keyHash, undefined);
  assert.equal(listKeysRes.data.apiKeys[0].key_hash, undefined);
  console.log(`PASS [4/8] POST/GET /api/v1/api-keys -> rawKey shown once (${createdKey.keyPrefix}...), hash hidden in list`);

  // 5. Upload sample Payment_DB_Runbook.md
  const sampleRunbook = `# Payment Service Database Troubleshooting Guide

## Overview
The payment-service uses PostgreSQL behind PgBouncer in transaction pooling mode. Under sudden checkout traffic spikes, connection saturation can trigger cascading timeouts across worker threads.

## Diagnosing ERR_POOL_EXHAUSTED
When application logs emit ERR_POOL_EXHAUSTED or "remaining connection slots are reserved", immediately inspect PgBouncer pool utilization before restarting containers.

### Immediate Verification Steps
1. Connect to the PgBouncer admin console and run SHOW POOLS; to inspect cl_active, cl_waiting, and sv_idle counts.
2. Check if long-running analytical queries are holding PostgreSQL connections open via pg_stat_activity.
3. Verify whether a recent deployment lowered idle_in_transaction_session_timeout or leaked connections without calling client.release().

### Safe Mitigation
If cl_waiting exceeds 50 for more than 60 seconds, terminate idle-in-transaction backends older than 2 minutes and temporarily raise default_pool_size in PgBouncer configuration.`;

  const uploadRes = await request('POST', '/api/v1/runbooks', {
    token,
    body: {
      title: 'Payment_DB_Runbook.md',
      serviceId,
      content: sampleRunbook,
    },
  });
  assert.equal(uploadRes.status, 201, `Expected 201 uploading runbook, got ${uploadRes.status}: ${JSON.stringify(uploadRes.data)}`);
  assert.ok(uploadRes.data.chunkCount >= 2, `Expected >=2 chunks, got ${uploadRes.data.chunkCount}`);

  const listRbRes = await request('GET', '/api/v1/runbooks', { token });
  assert.equal(listRbRes.status, 200);
  assert.equal(listRbRes.data.runbooks[0].sourceTitle, 'Payment_DB_Runbook.md');
  assert.equal(listRbRes.data.runbooks[0].chunkCount, uploadRes.data.chunkCount);
  console.log(`PASS [5/8] POST/GET /api/v1/runbooks -> 201 Created (${uploadRes.data.chunkCount} overlapping chunks)`);

  // 6. Full-Text Search for ERR_POOL_EXHAUSTED & PgBouncer
  const searchRes = await request(
    'GET',
    '/api/v1/runbooks/search?q=ERR_POOL_EXHAUSTED%20PgBouncer',
    { token }
  );
  assert.equal(searchRes.status, 200, `Expected 200 on search, got ${searchRes.status}: ${JSON.stringify(searchRes.data)}`);
  assert.ok(searchRes.data.resultCount >= 1, 'Expected at least 1 matching runbook chunk');
  assert.ok(searchRes.data.results[0].rank > 0, 'Expected positive ts_rank_cd score');
  assert.ok(
    searchRes.data.results[0].highlightedSnippet.includes('**'),
    'Expected highlighted snippet with ** markers'
  );
  console.log(
    `PASS [6/8] GET /api/v1/runbooks/search?q=ERR_POOL_EXHAUSTED%20PgBouncer -> ${searchRes.data.resultCount} ranked, highlighted chunk(s)`
  );

  // 7. Revoke API key -> isActive: false
  const revokeRes = await request('DELETE', `/api/v1/api-keys/${createdKey.id}`, {
    token,
  });
  assert.equal(revokeRes.status, 200);
  assert.equal(revokeRes.data.apiKey.isActive, false);
  console.log('PASS [7/8] DELETE /api/v1/api-keys/:id -> 200 OK (revoked & cache evicted)');

  // 8. Delete runbook by title -> removes all chunks
  const delRbRes = await request('DELETE', '/api/v1/runbooks/Payment_DB_Runbook.md', {
    token,
  });
  assert.equal(delRbRes.status, 200);
  assert.equal(delRbRes.data.deletedChunks, uploadRes.data.chunkCount);

  const postDelSearch = await request(
    'GET',
    '/api/v1/runbooks/search?q=ERR_POOL_EXHAUSTED',
    { token }
  );
  assert.equal(postDelSearch.status, 200);
  assert.equal(postDelSearch.data.resultCount, 0);
  console.log('PASS [8/8] DELETE /api/v1/runbooks/Payment_DB_Runbook.md -> all chunks deleted');

  console.log('\nAll 8 Day 03 API checks PASSED!');
}

run().catch((err) => {
  console.error('\nVerification FAILED:', err.message);
  process.exit(1);
});
