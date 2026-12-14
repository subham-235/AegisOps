import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { after, beforeEach, describe, it } from 'node:test';
import {
  AegisOpsClient,
  DEFAULT_BASE_URL,
  addBreadcrumb,
  captureAlert,
  captureException,
  clearBreadcrumbs,
  configureBreadcrumbs,
  expressErrorHandler,
  flush,
  initAegisOps,
  withScope,
  wrapHandler,
} from '../src/index.js';
import { createBurstCoalescer } from '../src/resilience.js';

function startMockServer() {
  const requests = [];
  let handler = (_req, _body, res) => {
    res.writeHead(202, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jobId: `job-${requests.length}`, deduplicated: false }));
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let parsedBody = null;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
      requests.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body: parsedBody,
      });
      handler(req, parsedBody, res, requests.length);
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        requests,
        setHandler(nextHandler) {
          handler = nextHandler;
        },
        reset() {
          requests.length = 0;
        },
        close() {
          return new Promise((closeResolve) => server.close(closeResolve));
        },
      });
    });
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('aegisops-sdk', async () => {
  const mockServer = await startMockServer();

  beforeEach(() => {
    mockServer.reset();
    mockServer.setHandler((_req, _body, res, seq) => {
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobId: `job-${seq}`, deduplicated: false }));
    });
    clearBreadcrumbs();
    configureBreadcrumbs({ maxBreadcrumbs: 15 });
  });

  after(async () => {
    const active = initAegisOps({
      apiKey: 'aegis_live_cleanup',
      baseUrl: mockServer.url,
      autoCaptureProcessErrors: false,
    });
    active.unhookGlobalHandlers();
    await mockServer.close();
  });

  it('resolves baseUrl priority and environment fallbacks cleanly', () => {
    const originalBaseUrl = process.env.AEGISOPS_BASE_URL;
    const originalApiKey = process.env.AEGISOPS_API_KEY;
    const originalService = process.env.AEGISOPS_SERVICE;
    const originalEnv = process.env.AEGISOPS_ENVIRONMENT;

    try {
      assert.equal(DEFAULT_BASE_URL, 'https://aegisops-6mcp.onrender.com');
      delete process.env.AEGISOPS_BASE_URL;
      const defaultClient = new AegisOpsClient({ apiKey: 'aegis_live_default' });
      assert.equal(defaultClient.baseUrl, DEFAULT_BASE_URL);
      assert.equal(defaultClient.ingestUrl, 'https://aegisops-6mcp.onrender.com/api/v1/ingest');

      process.env.AEGISOPS_BASE_URL = 'https://env-gateway.example.com/';
      process.env.AEGISOPS_API_KEY = 'aegis_live_from_env';
      process.env.AEGISOPS_SERVICE = 'env-payments';
      process.env.AEGISOPS_ENVIRONMENT = 'staging';

      const envClient = new AegisOpsClient();
      assert.equal(envClient.apiKey, 'aegis_live_from_env');
      assert.equal(envClient.baseUrl, 'https://env-gateway.example.com');
      assert.equal(envClient.service, 'env-payments');
      assert.equal(envClient.environment, 'staging');

      const explicitClient = new AegisOpsClient({
        apiKey: 'aegis_live_explicit',
        baseUrl: 'http://127.0.0.1:9090/',
      });
      assert.equal(explicitClient.baseUrl, 'http://127.0.0.1:9090');

      delete process.env.AEGISOPS_API_KEY;
      assert.throws(() => new AegisOpsClient({}), /requires a non-empty `apiKey`/);
    } finally {
      if (originalBaseUrl === undefined) delete process.env.AEGISOPS_BASE_URL;
      else process.env.AEGISOPS_BASE_URL = originalBaseUrl;
      if (originalApiKey === undefined) delete process.env.AEGISOPS_API_KEY;
      else process.env.AEGISOPS_API_KEY = originalApiKey;
      if (originalService === undefined) delete process.env.AEGISOPS_SERVICE;
      else process.env.AEGISOPS_SERVICE = originalService;
      if (originalEnv === undefined) delete process.env.AEGISOPS_ENVIRONMENT;
      else process.env.AEGISOPS_ENVIRONMENT = originalEnv;
    }
  });

  it('evicts oldest breadcrumbs at maxBreadcrumbs and isolates concurrent scopes via AsyncLocalStorage', async () => {
    initAegisOps({
      apiKey: 'aegis_live_test_breadcrumbs',
      baseUrl: mockServer.url,
      service: 'orders-api',
      maxBreadcrumbs: 3,
      coalesceWindowMs: 0,
    });

    addBreadcrumb({ category: 'boot', message: 'step-1', level: 'info' });
    addBreadcrumb({ category: 'boot', message: 'step-2', level: 'info' });
    addBreadcrumb({ category: 'boot', message: 'step-3', level: 'info' });
    addBreadcrumb({ category: 'boot', message: 'step-4', level: 'info', data: { ok: true } });

    await captureAlert({ message: 'global ring check', severity: 'INFO' });
    assert.equal(mockServer.requests.length, 1);
    const globalCrumbs = mockServer.requests[0].body.metadata.breadcrumbs;
    assert.deepEqual(
      globalCrumbs.map((b) => b.message),
      ['step-2', 'step-3', 'step-4']
    );
    assert.equal(globalCrumbs[2].data.ok, true);
    assert.ok(Date.parse(globalCrumbs[0].timestamp) > 0);

    clearBreadcrumbs();
    addBreadcrumb({ category: 'app', message: 'parent-init' });

    const [resA, resB] = await Promise.all([
      withScope({ tags: { tenant: 'alpha' }, extra: { reqId: 'req-a' } }, async () => {
        addBreadcrumb({ category: 'db', message: 'alpha-query-1' });
        await delay(25);
        addBreadcrumb({ category: 'db', message: 'alpha-query-2' });
        return captureException(new Error('Alpha boom'));
      }),
      withScope({ tags: { tenant: 'beta' }, extra: { reqId: 'req-b' } }, async () => {
        await delay(10);
        addBreadcrumb({ category: 'http', message: 'beta-fetch-1' });
        return captureException(new Error('Beta boom'));
      }),
    ]);

    assert.equal(resA.ok, true);
    assert.equal(resB.ok, true);

    const alphaReq = mockServer.requests.find((r) => r.body.message.includes('Alpha boom'));
    const betaReq = mockServer.requests.find((r) => r.body.message.includes('Beta boom'));

    assert.equal(alphaReq.body.metadata.tags.tenant, 'alpha');
    assert.equal(alphaReq.body.metadata.extra.reqId, 'req-a');
    assert.deepEqual(
      alphaReq.body.metadata.breadcrumbs.map((b) => b.message),
      ['parent-init', 'alpha-query-1', 'alpha-query-2']
    );

    assert.equal(betaReq.body.metadata.tags.tenant, 'beta');
    assert.equal(betaReq.body.metadata.extra.reqId, 'req-b');
    assert.deepEqual(
      betaReq.body.metadata.breadcrumbs.map((b) => b.message),
      ['parent-init', 'beta-fetch-1']
    );
  });

  it('scrubs PII/secret keys, handles circular references, and executes beforeSend after redaction', async () => {
    let seenByBeforeSend = null;

    initAegisOps({
      apiKey: 'aegis_live_secret_test',
      baseUrl: mockServer.url,
      service: 'auth-api',
      redactKeys: ['customPin', 'x-internal-key'],
      coalesceWindowMs: 0,
      beforeSend(event) {
        seenByBeforeSend = structuredClone(event);
        if (event.metadata?.dropMe) {
          return null;
        }
        if (event.metadata?.dropWithFalse) {
          return false;
        }
        return {
          ...event,
          metadata: {
            ...event.metadata,
            enrichment: 'verified-by-hook',
          },
        };
      },
    });

    const circularNode = { ok: 'visible', secret: 'top-secret' };
    circularNode.self = circularNode;
    const sharedSafe = { node: 'pool-1' };

    addBreadcrumb({
      category: 'auth',
      message: 'Login payload inspected',
      data: {
        Authorization: 'Bearer jwt-123',
        customPin: '9912',
        circularData: circularNode,
      },
    });

    const sentResult = await captureAlert({
      message: 'Token inspection alert',
      severity: 'WARNING',
      metadata: {
        password: 'hunter2',
        'Set-Cookie': 'sid=xyz',
        nested: [
          { api_key: 'aegis_live_leaked', refresh_token: 'rt_1', keep: 'yes' },
          { 'x-internal-key': 'int_88', credit_card: '4111', ssn: '123-45-6789' },
        ],
        sharedA: sharedSafe,
        sharedB: sharedSafe,
        cyclic: circularNode,
      },
    });

    assert.equal(sentResult.ok, true);
    assert.equal(mockServer.requests.length, 1);
    assert.equal(seenByBeforeSend.metadata.password, '[REDACTED]');
    assert.equal(seenByBeforeSend.metadata.breadcrumbs[0].data.Authorization, '[REDACTED]');

    const shipped = mockServer.requests[0].body.metadata;
    assert.equal(shipped.password, '[REDACTED]');
    assert.equal(shipped['Set-Cookie'], '[REDACTED]');
    assert.equal(shipped.nested[0].api_key, '[REDACTED]');
    assert.equal(shipped.nested[0].refresh_token, '[REDACTED]');
    assert.equal(shipped.nested[0].keep, 'yes');
    assert.equal(shipped.nested[1]['x-internal-key'], '[REDACTED]');
    assert.equal(shipped.nested[1].credit_card, '[REDACTED]');
    assert.equal(shipped.nested[1].ssn, '[REDACTED]');
    assert.deepEqual(shipped.sharedA, { node: 'pool-1' });
    assert.deepEqual(shipped.sharedB, { node: 'pool-1' });
    assert.equal(shipped.cyclic.secret, '[REDACTED]');
    assert.equal(shipped.cyclic.self, '[Circular]');
    assert.equal(shipped.breadcrumbs[0].data.Authorization, '[REDACTED]');
    assert.equal(shipped.breadcrumbs[0].data.customPin, '[REDACTED]');
    assert.equal(shipped.breadcrumbs[0].data.circularData.self, '[Circular]');
    assert.equal(shipped.enrichment, 'verified-by-hook');

    const droppedNull = await captureAlert({ message: 'Drop 1', metadata: { dropMe: true } });
    const droppedFalse = await captureAlert({
      message: 'Drop 2',
      metadata: { dropWithFalse: true },
    });

    assert.equal(droppedNull.dropped, true);
    assert.equal(droppedNull.ok, false);
    assert.equal(droppedFalse.dropped, true);
    assert.equal(mockServer.requests.length, 1);
  });

  it('coalesces duplicate burst alerts within window and caps tracked keys at 500', async () => {
    const coalescer = createBurstCoalescer({ windowMs: 60_000, maxKeys: 500 });
    for (let i = 0; i < 650; i++) {
      coalescer.shouldDrop({ service: 'svc', severity: 'CRITICAL', message: `err-${i}` }, 1_000);
    }
    assert.equal(coalescer.size(), 500);

    initAegisOps({
      apiKey: 'aegis_live_coalesce',
      baseUrl: mockServer.url,
      service: 'worker-svc',
      coalesceWindowMs: 120,
    });

    const loopResults = await Promise.all([
      captureException(new Error('Pool exhausted')),
      captureException(new Error('Pool exhausted')),
      captureException(new Error('Pool exhausted')),
    ]);

    assert.equal(loopResults[0].ok, true);
    assert.equal(loopResults[1].coalesced, true);
    assert.equal(loopResults[1].dropped, true);
    assert.equal(loopResults[2].coalesced, true);
    assert.equal(mockServer.requests.length, 1);

    const distinctSeverity = await captureAlert({
      message: 'Error: Pool exhausted',
      severity: 'WARNING',
    });
    assert.equal(distinctSeverity.ok, true);
    assert.equal(mockServer.requests.length, 2);

    await delay(150);
    const afterWindow = await captureException(new Error('Pool exhausted'));
    assert.equal(afterWindow.ok, true);
    assert.equal(mockServer.requests.length, 3);
  });

  it('opens circuit breaker after consecutive transport failures and closes on half-open 2xx probe', async () => {
    mockServer.setHandler((_req, _body, res) => {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Service Unavailable' }));
    });

    const client = initAegisOps({
      apiKey: 'aegis_live_breaker',
      baseUrl: mockServer.url,
      service: 'gateway-api',
      maxRetries: 0,
      coalesceWindowMs: 0,
      circuitBreakerThreshold: 5,
      circuitBreakerCooldownMs: 120,
    });

    for (let i = 0; i < 5; i++) {
      const outcome = await captureAlert({ message: `Failure #${i}`, severity: 'CRITICAL' });
      assert.equal(outcome.ok, false);
      assert.equal(outcome.status, 503);
    }

    assert.equal(mockServer.requests.length, 5);
    assert.equal(client.getCircuitBreakerState().state, 'OPEN');

    const shortCircuited = await captureAlert({ message: 'Should short-circuit', severity: 'CRITICAL' });
    assert.equal(shortCircuited.ok, false);
    assert.equal(shortCircuited.circuitOpen, true);
    assert.equal(shortCircuited.reason, 'circuit_breaker_open');
    assert.equal(mockServer.requests.length, 5);

    await delay(140);

    let releaseProbe;
    const probeGate = new Promise((resolve) => {
      releaseProbe = resolve;
    });
    mockServer.setHandler(async (_req, _body, res, seq) => {
      await probeGate;
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobId: `probe-${seq}` }));
    });

    const probePromise = captureAlert({ message: 'Half-open probe', severity: 'INFO' });
    const concurrentBlocked = await captureAlert({
      message: 'Blocked while probe in flight',
      severity: 'INFO',
    });

    assert.equal(concurrentBlocked.circuitOpen, true);
    assert.equal(client.getCircuitBreakerState().state, 'HALF_OPEN');

    releaseProbe();
    const probeResult = await probePromise;
    assert.equal(probeResult.ok, true);
    assert.equal(probeResult.status, 202);
    assert.equal(client.getCircuitBreakerState().state, 'CLOSED');
    assert.equal(mockServer.requests.length, 6);

    const recoveredResult = await captureAlert({ message: 'Post-recovery call', severity: 'INFO' });
    assert.equal(recoveredResult.ok, true);
    assert.equal(mockServer.requests.length, 7);
  });

  it('wraps async handlers with duration measurement, breadcrumbs, flushOnError, and untouched rethrow', async () => {
    initAegisOps({
      apiKey: 'aegis_live_wrapper',
      baseUrl: mockServer.url,
      service: 'billing-cron',
      coalesceWindowMs: 0,
    });

    const successHandler = wrapHandler(
      async (multiplier) => {
        await delay(5);
        return multiplier * 7;
      },
      { name: 'multiplyJob', tags: { jobType: 'math' } }
    );

    const computed = await successHandler(6);
    assert.equal(computed, 42);
    assert.equal(mockServer.requests.length, 0);

    const originalError = new TypeError('Invalid invoice payload');
    originalError.code = 'E_INVOICE';

    const failingHandler = wrapHandler(
      async () => {
        addBreadcrumb({ category: 'billing', message: 'validating invoice' });
        await delay(15);
        throw originalError;
      },
      {
        name: 'chargeInvoice',
        flushOnError: true,
        flushTimeoutMs: 2_000,
        tags: { queue: 'critical' },
        extra: { batch: 'b-9' },
      }
    );

    await assert.rejects(failingHandler, (err) => err === originalError);

    assert.equal(mockServer.requests.length, 1);
    const captured = mockServer.requests[0].body;
    assert.equal(captured.severity, 'CRITICAL');
    assert.equal(captured.message, 'TypeError: Invalid invoice payload');
    assert.equal(captured.metadata.errorCode, 'E_INVOICE');
    assert.equal(captured.metadata.handlerName, 'chargeInvoice');
    assert.equal(typeof captured.metadata.durationMs, 'number');
    assert.ok(captured.metadata.durationMs >= 10);
    assert.equal(captured.metadata.tags.handler, 'chargeInvoice');
    assert.equal(captured.metadata.tags.queue, 'critical');
    assert.equal(captured.metadata.extra.batch, 'b-9');
    assert.equal(captured.metadata.breadcrumbs[0].message, 'validating invoice');
  });

  it('preserves expressErrorHandler, retry idempotency headers, and flush() compatibility', async () => {
    let attempts = 0;
    mockServer.setHandler((_req, _body, res) => {
      attempts += 1;
      if (attempts < 2) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ message: 'Transient error' }));
        return;
      }
      res.writeHead(202, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ jobId: 'job-retried', deduplicated: false }));
    });

    initAegisOps({
      apiKey: 'aegis_live_express',
      baseUrl: mockServer.url,
      service: 'checkout-api',
      maxRetries: 2,
      baseRetryDelayMs: 25,
      coalesceWindowMs: 0,
    });

    const middleware = expressErrorHandler({ minStatus: 500 });
    const httpErr = new Error('Redis read timed out');
    httpErr.statusCode = 502;

    let nextArg = null;
    middleware(
      httpErr,
      { method: 'POST', originalUrl: '/api/pay?v=1', route: { path: '/api/pay' } },
      { statusCode: 200 },
      (forwarded) => {
        nextArg = forwarded;
      }
    );

    assert.equal(nextArg, httpErr);
    const flushReport = await flush(3_000);
    assert.equal(flushReport.flushed, true);
    assert.equal(flushReport.drained, 1);
    assert.equal(flushReport.remaining, 0);

    assert.equal(mockServer.requests.length, 2);
    const key1 = mockServer.requests[0].headers['idempotency-key'];
    const key2 = mockServer.requests[1].headers['idempotency-key'];
    assert.equal(key1, key2);
    assert.match(key1, /^sdk_[0-9a-f]{64}$/);
    assert.equal(mockServer.requests[1].headers['x-api-key'], 'aegis_live_express');
    assert.equal(mockServer.requests[1].body.metadata.source, 'express');
    assert.equal(mockServer.requests[1].body.metadata.method, 'POST');
    assert.equal(mockServer.requests[1].body.metadata.statusCode, 502);
  });

  it('registers process hooks without duplicates across re-inits and captures fatal crashes cleanly', async () => {
    const baseUncaughtCount = process.listenerCount('uncaughtException');
    const baseRejectionCount = process.listenerCount('unhandledRejection');

    initAegisOps({
      apiKey: 'aegis_live_hooks_off',
      baseUrl: mockServer.url,
      autoCaptureProcessErrors: false,
    });
    assert.equal(process.listenerCount('uncaughtException'), baseUncaughtCount);
    assert.equal(process.listenerCount('unhandledRejection'), baseRejectionCount);

    initAegisOps({
      apiKey: 'aegis_live_hooks_1',
      baseUrl: mockServer.url,
      autoCaptureProcessErrors: true,
    });
    const c2 = initAegisOps({
      apiKey: 'aegis_live_hooks_2',
      baseUrl: mockServer.url,
      autoCaptureProcessErrors: true,
    });

    assert.equal(process.listenerCount('uncaughtException'), baseUncaughtCount + 1);
    assert.equal(process.listenerCount('unhandledRejection'), baseRejectionCount + 1);

    c2.unhookGlobalHandlers();
    assert.equal(process.listenerCount('uncaughtException'), baseUncaughtCount);
    assert.equal(process.listenerCount('unhandledRejection'), baseRejectionCount);

    const scriptUrl = new URL('../src/index.js', import.meta.url).href;
    const childCode = `
      import { initAegisOps } from ${JSON.stringify(scriptUrl)};
      initAegisOps({
        apiKey: 'aegis_live_crash_child',
        baseUrl: ${JSON.stringify(mockServer.url)},
        service: 'crash-worker',
        autoCaptureProcessErrors: true,
        coalesceWindowMs: 0,
      });
      setTimeout(() => {
        throw new Error('FATAL_KERNEL_PANIC');
      }, 10);
    `;

    const exitResult = await new Promise((resolve) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('exit', (code) => {
        resolve({ code, stderr });
      });
    });

    assert.notEqual(exitResult.code, 0);
    assert.match(exitResult.stderr, /FATAL_KERNEL_PANIC/);
    assert.equal(mockServer.requests.length, 1);
    assert.equal(mockServer.requests[0].body.severity, 'CRITICAL');
    assert.equal(mockServer.requests[0].body.service, 'crash-worker');
    assert.equal(mockServer.requests[0].body.metadata.hook, 'uncaughtException');
    assert.match(mockServer.requests[0].body.message, /FATAL_KERNEL_PANIC/);
  });
});
