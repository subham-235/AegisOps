/**
 * Day 04 Concurrency & Incident Lifecycle Verification Script.
 *
 * Proves that 50 simultaneous "Claim Incident" requests produce:
 *   - Exactly 1 winner (HTTP 200 OK)
 *   - Exactly 49 safe rejections (HTTP 409 Conflict)
 *   - Zero lost updates in PostgreSQL (version === 2, single assignee)
 *
 * Also verifies state machine transitions (ACKNOWLEDGED -> INVESTIGATING -> RESOLVED),
 * invalid state jump rejection (RESOLVED -> INVESTIGATING -> 409), optimistic
 * version conflict detection, and War Room messaging.
 *
 * Run from `server/` while the API server is running:
 *   npm run test:concurrency
 */

import assert from 'node:assert/strict';
import { closePool, query } from '../db/pool.js';
import { closeRedis, prefixKey, redis } from '../db/redis.js';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const responderAEmail = `responder.a.${runId}@concurrency.test`;
const responderBEmail = `responder.b.${runId}@concurrency.test`;

async function apiRequest(method, path, { token, body } = {}) {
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
  let orgId = null;
  const userIds = [];

  try {
    console.log(`Starting Day 04 50-Request Concurrency Test against ${BASE_URL}\n`);

    // 1. Register ConcurrencyTestOrg + Responder A (ADMIN)
    const regRes = await apiRequest('POST', '/api/v1/auth/register-org', {
      body: {
        orgName: `ConcurrencyTestOrg-${runId}`,
        name: 'Responder A',
        email: responderAEmail,
        password: 'TestPassword123!',
      },
    });
    assert.equal(
      regRes.status,
      201,
      `Expected 201 registering test org, got ${regRes.status}: ${JSON.stringify(regRes.data)}`
    );

    const tokenA = regRes.data.accessToken;
    const responderAId = regRes.data.user.id;
    orgId = regRes.data.organization.id;
    userIds.push(responderAId);

    // 2. Add Responder B (RESPONDER) and log in
    const addBRes = await apiRequest('POST', '/api/v1/users', {
      token: tokenA,
      body: {
        name: 'Responder B',
        email: responderBEmail,
        password: 'TestPassword123!',
        role: 'RESPONDER',
      },
    });
    assert.equal(addBRes.status, 201);
    const responderBId = addBRes.data.user.id;
    userIds.push(responderBId);

    const loginBRes = await apiRequest('POST', '/api/v1/auth/login', {
      body: { email: responderBEmail, password: 'TestPassword123!' },
    });
    assert.equal(loginBRes.status, 200);
    const tokenB = loginBRes.data.accessToken;

    // 3. Create a test service and 1 OPEN incident
    const svcRes = await apiRequest('POST', '/api/v1/services', {
      token: tokenA,
      body: { name: `checkout-api-${runId}`, description: 'Concurrency test service' },
    });
    assert.equal(svcRes.status, 201);

    const incRes = await apiRequest('POST', '/api/v1/incidents', {
      token: tokenA,
      body: {
        serviceId: svcRes.data.service.id,
        title: 'PostgreSQL connection pool exhausted in checkout-api',
        severity: 'CRITICAL',
      },
    });
    assert.equal(incRes.status, 201);
    const incidentId = incRes.data.incident.id;
    assert.equal(incRes.data.incident.status, 'OPEN');
    assert.equal(incRes.data.incident.version, 1);

    // Verify GET /api/v1/incidents filter query works
    const listIncRes = await apiRequest(
      'GET',
      `/api/v1/incidents?status=OPEN&severity=CRITICAL&serviceId=${svcRes.data.service.id}&limit=10&offset=0`,
      { token: tokenA }
    );
    assert.equal(listIncRes.status, 200);
    assert.equal(listIncRes.data.incidents.length, 1);
    assert.equal(listIncRes.data.incidents[0].id, incidentId);
    assert.equal(listIncRes.data.pagination.total, 1);

    console.log(`Created OPEN incident ${incidentId} (version=1).`);
    console.log('Firing 50 concurrent POST /claim requests (25 Responder A + 25 Responder B)...');

    // 4. Launch 50 simultaneous claim requests via Promise.all
    const requests = [];
    for (let i = 0; i < 25; i += 1) {
      requests.push(
        apiRequest('POST', `/api/v1/incidents/${incidentId}/claim`, { token: tokenA }).then(
          (r) => ({ responder: 'Responder A', userId: responderAId, token: tokenA, ...r })
        )
      );
      requests.push(
        apiRequest('POST', `/api/v1/incidents/${incidentId}/claim`, { token: tokenB }).then(
          (r) => ({ responder: 'Responder B', userId: responderBId, token: tokenB, ...r })
        )
      );
    }

    const results = await Promise.all(requests);

    const statusCounts = results.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});

    const winners = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);

    console.log('\n--- 50-Request Concurrency Summary ---');
    console.log(`HTTP Status Distribution: ${JSON.stringify(statusCounts)}`);
    console.log(
      `Result: ${winners.length} succeeded (200), ${conflicts.length} rejected (409)`
    );

    assert.equal(winners.length, 1, `Expected exactly 1 winner, got ${winners.length}`);
    assert.equal(conflicts.length, 49, `Expected 49 conflicts, got ${conflicts.length}`);

    const winner = winners[0];
    console.log(`Winner: ${winner.responder} (${winner.userId})`);

    // 5. Verify PostgreSQL state directly
    const dbCheck = await query(
      `SELECT id, status, assigned_to, version
       FROM incidents
       WHERE id = $1;`,
      [incidentId]
    );
    const dbRow = dbCheck.rows[0];
    assert.equal(dbRow.status, 'ACKNOWLEDGED');
    assert.equal(dbRow.assigned_to, winner.userId);
    assert.equal(dbRow.version, 2);
    console.log(
      `PostgreSQL verification: status=${dbRow.status}, version=${dbRow.version}, assigned_to=${dbRow.assigned_to}`
    );

    // 6. Verify State Machine & Optimistic Version Checks
    console.log('\nVerifying State Machine & Optimistic Locking...');

    // ACKNOWLEDGED -> INVESTIGATING (with expectedVersion=2)
    const invRes = await apiRequest('PATCH', `/api/v1/incidents/${incidentId}/status`, {
      token: winner.token,
      body: { status: 'INVESTIGATING', expectedVersion: 2 },
    });
    assert.equal(invRes.status, 200);
    assert.equal(invRes.data.incident.status, 'INVESTIGATING');
    assert.equal(invRes.data.incident.version, 3);
    console.log('PASS: ACKNOWLEDGED -> INVESTIGATING (version=3)');

    // Stale expectedVersion=2 should return 409 VERSION_CONFLICT
    const staleRes = await apiRequest('PATCH', `/api/v1/incidents/${incidentId}/status`, {
      token: winner.token,
      body: { status: 'RESOLVED', expectedVersion: 2 },
    });
    assert.equal(staleRes.status, 409);
    assert.equal(staleRes.data.code, 'VERSION_CONFLICT');
    console.log('PASS: Stale expectedVersion rejected with 409 VERSION_CONFLICT');

    // INVESTIGATING -> RESOLVED
    const resolvedRes = await apiRequest('PATCH', `/api/v1/incidents/${incidentId}/status`, {
      token: winner.token,
      body: { status: 'RESOLVED', expectedVersion: 3 },
    });
    assert.equal(resolvedRes.status, 200);
    assert.equal(resolvedRes.data.incident.status, 'RESOLVED');
    assert.equal(resolvedRes.data.incident.version, 4);
    assert.ok(resolvedRes.data.incident.resolvedAt);
    console.log('PASS: INVESTIGATING -> RESOLVED (version=4, resolvedAt set)');

    // Invalid jump: RESOLVED -> INVESTIGATING must fail with 409 INVALID_STATE_TRANSITION
    const invalidJumpRes = await apiRequest('PATCH', `/api/v1/incidents/${incidentId}/status`, {
      token: winner.token,
      body: { status: 'INVESTIGATING' },
    });
    assert.equal(invalidJumpRes.status, 409);
    assert.equal(invalidJumpRes.data.code, 'INVALID_STATE_TRANSITION');
    console.log('PASS: Invalid jump RESOLVED -> INVESTIGATING blocked with 409 INVALID_STATE_TRANSITION');

    // Reopen: RESOLVED -> OPEN clears resolvedAt
    const reopenRes = await apiRequest('PATCH', `/api/v1/incidents/${incidentId}/status`, {
      token: winner.token,
      body: { status: 'OPEN' },
    });
    assert.equal(reopenRes.status, 200);
    assert.equal(reopenRes.data.incident.status, 'OPEN');
    assert.equal(reopenRes.data.incident.resolvedAt, null);
    console.log('PASS: Reopen RESOLVED -> OPEN cleared resolvedAt');

    // 7. War Room message + GET /incidents/:id detail check
    const msgRes = await apiRequest('POST', `/api/v1/incidents/${incidentId}/messages`, {
      token: tokenB,
      body: { content: 'Checking PgBouncer pool stats on replica-2 now.' },
    });
    assert.equal(msgRes.status, 201);
    assert.equal(msgRes.data.message.authorName, 'Responder B');

    const detailRes = await apiRequest('GET', `/api/v1/incidents/${incidentId}`, {
      token: tokenA,
    });
    assert.equal(detailRes.status, 200);
    assert.ok(detailRes.data.warRoomMessages.length >= 6);
    console.log(
      `PASS: War Room persisted ${detailRes.data.warRoomMessages.length} chronological SYSTEM + USER messages`
    );

    console.log('\nAll Day 04 concurrency & lifecycle assertions PASSED!');
  } finally {
    // Clean up temporary organization (cascades services, incidents, messages, users, audit_logs)
    for (const uid of userIds) {
      await redis.del(prefixKey(`refresh:${uid}`)).catch(() => {});
    }
    if (orgId) {
      await query('DELETE FROM organizations WHERE id = $1;', [orgId]).catch(() => {});
    }
    await Promise.allSettled([closePool(), closeRedis()]);
  }
}

run().catch((err) => {
  console.error('\nConcurrency test FAILED:', err);
  process.exit(1);
});
