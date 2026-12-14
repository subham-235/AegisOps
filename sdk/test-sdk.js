import assert from 'node:assert/strict';
import {
  captureAlert,
  captureException,
  flush,
  initAegisOps,
} from './src/index.js';

function readCliArg(flagPrefix) {
  const match = process.argv.find((arg) => arg.startsWith(flagPrefix));
  return match ? match.slice(flagPrefix.length).trim() : '';
}

const apiKey =
  process.env.AEGISOPS_API_KEY ||
  readCliArg('--api-key=') ||
  (process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2].trim() : '');

const baseUrl = process.env.AEGISOPS_URL || readCliArg('--url=') || 'http://localhost:8080';

if (!apiKey) {
  console.error(
    'Missing AEGISOPS_API_KEY.\nUsage:\n  AEGISOPS_API_KEY=aegis_live_... npm test\n  node test-sdk.js --api-key=aegis_live_... --url=http://localhost:8080'
  );
  process.exit(1);
}

const runId = Date.now();

initAegisOps({
  apiKey,
  baseUrl,
  service: 'checkout-sdk-demo',
  environment: 'verification',
  coalesceWindowMs: 0,
  debug: true,
});

console.log(`Testing aegisops-sdk against ${baseUrl}/api/v1/ingest ...`);

const simulatedError = new Error(
  `SDK integration failure [${runId}]: PG connection pool timeout after 5000ms`
);
simulatedError.code = 'ETIMEDOUT';

const exceptionPromise = captureException(simulatedError, {
  metadata: { testRunId: runId, route: '/checkout', paymentProvider: 'stripe' },
});

const alertPromise = captureAlert({
  message: `SDK alert [${runId}]: checkout latency p99 exceeded 1800ms`,
  severity: 'WARNING',
  metadata: { testRunId: runId, p99Ms: 1840 },
});

const [flushSummary, exceptionResult, alertResult] = await Promise.all([
  flush(5_000),
  exceptionPromise,
  alertPromise,
]);

assert.equal(flushSummary.flushed, true, 'flush() should drain all in-flight SDK requests cleanly');
assert.equal(exceptionResult.ok, true, `captureException failed: ${exceptionResult.error}`);
assert.equal(exceptionResult.status, 202, 'Expected HTTP 202 Accepted for captureException');
assert.ok(exceptionResult.jobId, 'Expected non-empty jobId for captureException');
assert.match(exceptionResult.idempotencyKey, /^sdk_[0-9a-f]{64}$/);

assert.equal(alertResult.ok, true, `captureAlert failed: ${alertResult.error}`);
assert.equal(alertResult.status, 202, 'Expected HTTP 202 Accepted for captureAlert');
assert.ok(alertResult.jobId, 'Expected non-empty jobId for captureAlert');
assert.match(alertResult.idempotencyKey, /^sdk_[0-9a-f]{64}$/);

// Verify deterministic idempotency key deduplicates explicit retries at the ingestion gate.
const retryKey = `sdk-retry-check-${runId}`;
const firstTry = await captureAlert({
  message: `Idempotency probe [${runId}]`,
  severity: 'INFO',
  idempotencyKey: retryKey,
});
const duplicateRetry = await captureAlert({
  message: `Idempotency probe [${runId}]`,
  severity: 'INFO',
  idempotencyKey: retryKey,
});

assert.equal(firstTry.status, 202);
assert.ok(firstTry.jobId, 'First idempotent send should receive a BullMQ jobId');
assert.equal(duplicateRetry.status, 202);
assert.equal(duplicateRetry.deduplicated, true, 'Second retry with same key should be deduplicated');

console.log('PASS: aegisops-sdk verified against AegisOps ingestion gate:', {
  exceptionJobId: exceptionResult.jobId,
  alertJobId: alertResult.jobId,
  idempotentFirstJobId: firstTry.jobId,
  duplicateRetryDeduplicated: duplicateRetry.deduplicated,
});
