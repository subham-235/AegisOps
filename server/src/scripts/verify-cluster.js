/**
 * Day 15 Horizontal Cluster Verification Script
 *
 * Fires 10 rapid HTTP requests to the NGINX Gateway (`http://localhost:8080/api/v1/health`)
 * and verifies that load balancing distributes traffic across at least 2 distinct
 * backend API instances (`api-1` and `api-2`) via `X-AegisOps-Instance` & `instanceId`.
 *
 * Usage (after `docker compose up --build -d`):
 *   npm --prefix server run verify:cluster
 */

import assert from 'node:assert/strict';

const GATEWAY_URL = (process.env.CLUSTER_URL || 'http://localhost:8080').replace(/\/$/, '');
const REQUEST_COUNT = Math.max(2, Number(process.env.REQUEST_COUNT) || 10);

async function run() {
  console.log('\n============================================================');
  console.log('  AegisOps Horizontal Cluster Verification (NGINX -> API x2)');
  console.log('============================================================');
  console.log(`Gateway Target : ${GATEWAY_URL}/api/v1/health`);
  console.log(`Requests       : ${REQUEST_COUNT}\n`);

  const instanceHits = new Map();

  for (let i = 1; i <= REQUEST_COUNT; i++) {
    const start = performance.now();
    const res = await fetch(`${GATEWAY_URL}/api/v1/health`, {
      headers: {
        // Ensure clean per-request routing probe through NGINX
        'Cache-Control': 'no-cache',
      },
    });
    const elapsedMs = Number((performance.now() - start).toFixed(2));
    const headerInstance = res.headers.get('x-aegisops-instance') || 'missing-header';

    const data = await res.json().catch(() => null);
    const bodyInstance = data?.instanceId || 'missing-body';

    assert.equal(
      res.status,
      200,
      `Request #${i} failed with HTTP ${res.status}: ${JSON.stringify(data)}`
    );
    assert.equal(data?.status, 'ok', `Request #${i} returned degraded status`);
    assert.notEqual(headerInstance, 'missing-header', 'Missing X-AegisOps-Instance header');
    assert.equal(
      headerInstance,
      bodyInstance,
      `Header (${headerInstance}) and JSON instanceId (${bodyInstance}) mismatch`
    );

    instanceHits.set(headerInstance, (instanceHits.get(headerInstance) || 0) + 1);

    console.log(
      `  [${String(i).padStart(2, '0')}/${REQUEST_COUNT}] HTTP ${res.status} | ` +
        `X-AegisOps-Instance=${headerInstance} | ${elapsedMs} ms`
    );
  }

  console.log('\n--- Distribution Summary -----------------------------------');
  for (const [instance, count] of instanceHits.entries()) {
    console.log(`  Instance ${instance}: ${count} request(s)`);
  }

  assert.ok(
    instanceHits.size >= 2,
    `Expected at least 2 distinct API instances via NGINX load balancing, but saw only ${instanceHits.size}: ${Array.from(instanceHits.keys()).join(', ')}`
  );

  console.log(
    `\nPASS: NGINX cleanly balanced ${REQUEST_COUNT} requests across ${instanceHits.size} API replicas!`
  );
  console.log('============================================================\n');
}

run().catch((err) => {
  console.error('\nCluster verification FAILED:', err.message || err);
  console.error(
    'Make sure Docker Desktop is running and the cluster is up (`docker compose up --build -d`).\n'
  );
  process.exit(1);
});
