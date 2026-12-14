# `aegisops-sdk`

Zero-dependency Node.js (>=20.0.0) ESM SDK for streaming application exceptions, operational alerts, and execution context to AegisOps (`POST /api/v1/ingest`). Built strictly on native Node APIs (`fetch`, `AbortSignal.timeout`, `node:crypto`, `node:async_hooks`, `node:perf_hooks`) with zero external runtime dependencies.

## Installation

```bash
npm install aegisops-sdk
```

## Environment Variables

Configure runtime defaults cleanly without hardcoding secrets:

| Variable | Description | Default |
| --- | --- | --- |
| `AEGISOPS_API_KEY` | Organization-scoped ingestion API key (`aegis_live_...`) | Required unless passed via `options.apiKey` |
| `AEGISOPS_BASE_URL` | Target AegisOps server origin | `https://aegisops-6mcp.onrender.com` |
| `AEGISOPS_SERVICE` | Logical microservice name | `'unknown-service'` |
| `AEGISOPS_ENVIRONMENT` | Runtime environment label | `process.env.NODE_ENV \|\| 'development'` |

URL resolution order: `options.baseUrl` → `process.env.AEGISOPS_BASE_URL` → `https://aegisops-6mcp.onrender.com`.

## Quick Start

```js
import {
  initAegisOps,
  captureException,
  captureAlert,
  flush,
} from 'aegisops-sdk';

initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY,
  service: 'checkout-service',
  environment: 'production',
});

try {
  await processPayment();
} catch (err) {
  await captureException(err, {
    metadata: { route: '/checkout', orderId: 'ord_9182' },
  });
}

await captureAlert({
  message: 'Payment gateway p99 latency exceeded 1800ms',
  severity: 'WARNING',
  metadata: { p99Ms: 1840 },
});

await flush(3000);
```

### Node 20+/22+ CommonJS Interop (`require()`)

Because `sdk/src/index.js` avoids top-level `await`, Node runtimes that support ESM `require()` can also load the module synchronously:

```js
const { initAegisOps, captureException, flush } = require('aegisops-sdk');
```

## Express & Universal Handler Wrapping

### Express Middleware (`expressErrorHandler`)

Attach `expressErrorHandler()` after application routes and before your final error serializer to capture HTTP `5xx` errors asynchronously without blocking responses:

```js
import express from 'express';
import { initAegisOps, expressErrorHandler, flush } from 'aegisops-sdk';

initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY,
  service: 'orders-api',
});

const app = express();

app.post('/orders', async (req, res, next) => {
  try {
    throw new Error('PG_POOL_EXHAUSTED: timeout acquiring connection');
  } catch (err) {
    next(err);
  }
});

app.use(expressErrorHandler({ minStatus: 500 }));
app.use((err, _req, res, _next) => {
  res.status(err.statusCode || 500).json({ error: err.message });
});

process.on('SIGTERM', async () => {
  await flush(3000);
  process.exit(0);
});
```

### Universal Wrapper (`wrapHandler`)

Wrap serverless handlers, queue consumers, cron tasks, or native `node:http` / Fastify route handlers inside an isolated scope with execution duration timing (`performance.now()`) and automatic error capture:

```js
import { wrapHandler } from 'aegisops-sdk';

export const runBillingJob = wrapHandler(
  async (job) => {
    await chargeInvoice(job.invoiceId);
  },
  {
    name: 'runBillingJob',
    flushOnError: true,
    flushTimeoutMs: 2000,
    tags: { queue: 'billing' },
  }
);
```

## Execution Breadcrumbs & Async Scoping (`addBreadcrumb` & `withScope`)

Use `AsyncLocalStorage` isolation to track per-request breadcrumbs, tags, and extra context cleanly across concurrent async operations without cross-request leakage. Outside `withScope`, breadcrumbs fall back to a global FIFO ring buffer (`maxBreadcrumbs = 15` by default).

```js
import { withScope, addBreadcrumb, captureException } from 'aegisops-sdk';

await withScope(
  {
    tags: { tenantId: 'org_42', region: 'us-east' },
    extra: { requestId: 'req_abc123' },
  },
  async () => {
    addBreadcrumb({
      category: 'http',
      message: 'POST /api/charge started',
      level: 'info',
      data: { attempt: 1 },
    });

    try {
      await executeCharge();
    } catch (err) {
      await captureException(err);
    }
  }
);
```

## Automatic Secret Scrubbing & `beforeSend`

Before serialization, the SDK recursively walks `metadata` and `breadcrumbs` (safely guarding against circular references with a `WeakSet`) and masks matching sensitive keys with `'[REDACTED]'`.

Default case-insensitive blocklist:
`authorization`, `cookie`, `set-cookie`, `password`, `passwd`, `secret`, `token`, `apikey`, `api_key`, `access_token`, `refresh_token`, `client_secret`, `credit_card`, `ssn`.

Extend the blocklist via `redactKeys` or inspect/drop events via `beforeSend`:

```js
initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY,
  redactKeys: ['x-internal-key', 'cardCvv'],
  beforeSend(event) {
    if (event.metadata?.ignoreNoise) {
      return null;
    }
    event.metadata.cluster = 'prod-us-east-1';
    return event;
  },
});
```

Returning `null` or `false` from `beforeSend(event)` drops the event silently without triggering network retries.

## Reliability Guarantees

### Client-Side Burst Coalescing
Identical exceptions fired in tight loops are fingerprinted deterministically using SHA-256 over `(service, severity, message)` inside a bounded in-memory `Map` (max `500` keys, default `coalesceWindowMs: 5000`). Duplicate spikes inside the active window are dropped locally before saturating outbound sockets. Set `coalesceWindowMs: 0` to disable client-side coalescing.

### Circuit Breaker
Consecutive transport failures (`429`, `502`, `503`, `504`, or network/timeout errors) are tracked against `circuitBreakerThreshold` (default `5`). Once tripped, the breaker switches to `OPEN` for `circuitBreakerCooldownMs` (default `30000`) and short-circuits outbound calls immediately so your host service stays fast under downstream pressure. After cooldown expires, a single `HALF_OPEN` probe request is permitted to close the breaker on a `2xx` response.

### Idempotent Retries (`sdk_<sha256>`)
Each dispatched event builds a deterministic `sdk_<sha256>` key once prior to entering exponential backoff retries (`attempts` bounded by `maxRetries`, default `3`), transmitting it in both the JSON body and the `Idempotency-Key` header.

### Process Crash Hooks (`autoCaptureProcessErrors`)
Pass `autoCaptureProcessErrors: true` (opt-in, default `false`) to attach guarded `uncaughtException` and `unhandledRejection` hooks without duplicate listener registration on re-init. On a fatal uncaught exception, the SDK captures the crash with `severity: 'CRITICAL'`, awaits `flush(2500)`, removes its listener, and rethrows so standard Node crash semantics remain intact.

### Graceful Shutdown (`flush`)
Call `await flush(timeoutMs = 5000)` on `SIGTERM` or before serverless function freeze to drain active outbound ingestion requests cleanly.

## Testing

```bash
npm test
```

Verify package contents prior to publishing:

```bash
npm pack --dry-run
```

## License & Disclaimer

Released under the [MIT License](LICENSE). This beta SDK is provided `"as-is"` without warranty, SLA, or uptime guarantees. Do not transmit regulated or sensitive personal data (such as payment card details, government identification numbers, or medical records) inside telemetry events, metadata, or breadcrumbs.
