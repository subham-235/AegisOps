/**
 * End-to-end verification script for Day 02 (Multi-Tenant Auth, Transactions & RBAC).
 *
 * Prerequisites:
 *   1. server/.env has DATABASE_URL, REDIS_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET
 *   2. `npm run db:migrate` has been run
 *   3. API server is running (`npm run dev` on port 5000, or pass BASE_URL=...)
 *
 * Run from `server/`:
 *   node scripts/verify-day02.js
 */

import assert from 'node:assert/strict';

const BASE_URL = process.env.BASE_URL || 'http://localhost:5000';
const runId = process.env.TEST_RUN_ID || Date.now();
const adminEmail = `admin.${runId}@quickbite.io`;
const viewerEmail = `viewer.${runId}@quickbite.io`;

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
  console.log(`Testing AegisOps Day 02 API at ${BASE_URL} (runId=${runId})\n`);

  // 1. Register new organization (QuickBite) -> 201 Created
  const reg = await request('POST', '/api/v1/auth/register-org', {
    body: {
      orgName: 'QuickBite',
      name: 'Alice Founder',
      email: adminEmail,
      password: 'SuperSecretPassword123!',
    },
  });
  assert.equal(reg.status, 201, `Expected 201 on register-org, got ${reg.status}: ${JSON.stringify(reg.data)}`);
  assert.ok(reg.data.accessToken, 'Missing accessToken');
  assert.ok(reg.data.refreshToken, 'Missing refreshToken');
  assert.equal(reg.data.user.role, 'ADMIN');
  console.log('PASS [1/10] POST /api/v1/auth/register-org -> 201 Created (ADMIN + tokens)');

  const adminToken = reg.data.accessToken;
  const adminRefresh = reg.data.refreshToken;
  const adminId = reg.data.user.id;

  // 2. Duplicate email registration -> 409 Conflict (PostgreSQL 23505)
  const dup = await request('POST', '/api/v1/auth/register-org', {
    body: {
      orgName: 'QuickBite Clone',
      name: 'Alice Again',
      email: adminEmail.toUpperCase(),
      password: 'SuperSecretPassword123!',
    },
  });
  assert.equal(dup.status, 409, `Expected 409 on duplicate email, got ${dup.status}: ${JSON.stringify(dup.data)}`);
  console.log('PASS [2/10] Duplicate email register-org -> 409 Conflict (PG error 23505)');

  // 3. Add a VIEWER teammate as ADMIN -> 201 Created
  const addViewer = await request('POST', '/api/v1/users', {
    token: adminToken,
    body: {
      name: 'Bob Viewer',
      email: viewerEmail,
      password: 'ViewerPassword123!',
      role: 'VIEWER',
    },
  });
  assert.equal(addViewer.status, 201, `Expected 201 adding VIEWER, got ${addViewer.status}: ${JSON.stringify(addViewer.data)}`);
  assert.equal(addViewer.data.user.role, 'VIEWER');
  const viewerId = addViewer.data.user.id;
  console.log('PASS [3/10] POST /api/v1/users as ADMIN -> 201 Created (VIEWER added)');

  // 4. Login as VIEWER -> 200 OK
  const viewerLogin = await request('POST', '/api/v1/auth/login', {
    body: {
      email: viewerEmail,
      password: 'ViewerPassword123!',
    },
  });
  assert.equal(viewerLogin.status, 200, `Expected 200 on VIEWER login, got ${viewerLogin.status}`);
  const viewerToken = viewerLogin.data.accessToken;
  console.log('PASS [4/10] POST /api/v1/auth/login as VIEWER -> 200 OK');

  // 5. VIEWER attempts POST /api/v1/users -> 403 Forbidden (RBAC)
  const forbidden = await request('POST', '/api/v1/users', {
    token: viewerToken,
    body: {
      name: 'Unauthorized User',
      email: `blocked.${runId}@quickbite.io`,
      password: 'BlockedPassword123!',
      role: 'RESPONDER',
    },
  });
  assert.equal(forbidden.status, 403, `Expected 403 for VIEWER creating user, got ${forbidden.status}`);
  console.log('PASS [5/10] POST /api/v1/users as VIEWER -> 403 Forbidden (RBAC works)');

  // 6. VIEWER lists org teammates -> 200 OK
  const listUsers = await request('GET', '/api/v1/users', { token: viewerToken });
  assert.equal(listUsers.status, 200);
  assert.equal(listUsers.data.users.length, 2);
  console.log('PASS [6/10] GET /api/v1/users as VIEWER -> 200 OK (2 org members listed)');

  // 7. ADMIN promotes VIEWER -> RESPONDER, and cannot self-demote when sole ADMIN
  const promote = await request('PATCH', `/api/v1/users/${viewerId}/role`, {
    token: adminToken,
    body: { role: 'RESPONDER' },
  });
  assert.equal(promote.status, 200);
  assert.equal(promote.data.user.role, 'RESPONDER');

  const selfDemote = await request('PATCH', `/api/v1/users/${adminId}/role`, {
    token: adminToken,
    body: { role: 'RESPONDER' },
  });
  assert.equal(selfDemote.status, 400, `Expected 400 blocking sole ADMIN self-demotion, got ${selfDemote.status}`);
  console.log('PASS [7/10] PATCH /api/v1/users/:id/role -> 200 OK & sole-ADMIN self-demotion blocked (400)');

  // 8. Refresh access token using Redis-stored refresh token -> 200 OK
  const refreshed = await request('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: adminRefresh },
  });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.data.accessToken);
  console.log('PASS [8/10] POST /api/v1/auth/refresh -> 200 OK (new accessToken issued)');

  // 9. GET /api/v1/auth/me -> returns user, organization, and recentAuditLogs
  const me = await request('GET', '/api/v1/auth/me', {
    token: refreshed.data.accessToken,
  });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.email, adminEmail);
  assert.equal(me.data.organization.name, 'QuickBite');
  assert.ok(Array.isArray(me.data.recentAuditLogs) && me.data.recentAuditLogs.length > 0);
  console.log(
    `PASS [9/10] GET /api/v1/auth/me -> 200 OK (${me.data.recentAuditLogs.length} audit log entries returned)`
  );

  // 10. Logout deletes Redis refresh token -> subsequent /refresh fails with 401
  const logout = await request('POST', '/api/v1/auth/logout', {
    token: adminToken,
  });
  assert.equal(logout.status, 200);

  const revokedRefresh = await request('POST', '/api/v1/auth/refresh', {
    body: { refreshToken: adminRefresh },
  });
  assert.equal(revokedRefresh.status, 401, `Expected 401 after logout, got ${revokedRefresh.status}`);
  console.log('PASS [10/10] POST /api/v1/auth/logout -> 200 OK & refresh token immediately revoked (401)');

  console.log('\nAll 10 Day 02 checks PASSED!');
}

run().catch((err) => {
  console.error('\nVerification FAILED:', err.message);
  process.exit(1);
});
