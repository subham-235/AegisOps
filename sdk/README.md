# `aegisops-sdk`

Zero-dependency Node.js (>=22.0.0) ESM SDK for streaming application exceptions and operational alerts to AegisOps (`POST /api/v1/ingest`). Uses only Node's native `fetch`, `AbortSignal.timeout`, and `node:crypto`, and avoids top-level `await` so both ESM `import` and Node 22+ `require()` consumers work seamlessly.

## Quick Start

```js
import express from 'express';
import {
  initAegisOps,
  captureAlert,
  captureException,
  expressErrorHandler,
  flush,
} from 'aegisops-sdk';

initAegisOps({
  apiKey: process.env.AEGISOPS_API_KEY, // aegis_live_...
  baseUrl: '[http://localhost:8080](https://aegisops-gold.vercel.app/)',
  service: 'checkout-service',
  captureUncaught: true,
});

const app = express();

app.post('/checkout', async (req, res, next) => {
  try {
    throw new Error('PG_POOL_EXHAUSTED: timeout acquiring client');
  } catch (err) {
    next(err);
  }
});

// Must be registered after routes and before your final fallback handler.
app.use(expressErrorHandler());

process.on('SIGTERM', async () => {
  await flush(3000);
  process.exit(0);
});
```

### Node 22+ CommonJS (`require()`)

```js
const { initAegisOps, captureException, flush } = require('aegisops-sdk');
```

## API

- `initAegisOps({ apiKey, baseUrl, service, environment, timeoutMs, maxRetries, captureUncaught, debug, onError })` — Initializes the singleton client (`AegisOpsClient`).
- `captureException(error, { service, severity, metadata, idempotencyKey })` — Captures an `Error` (name, message, stack trace, optional `error.code`) with default `CRITICAL` severity.
- `captureAlert({ message, severity, stack, metadata, service, idempotencyKey })` — Reports a structured `CRITICAL`, `WARNING`, or `INFO` alert.
- `expressErrorHandler({ minStatus = 500 })` — 4-argument Express error middleware that captures `>= 500` failures (with HTTP method, path, route, and status code) non-blockingly and delegates via `next(err)`.
- `flush(timeoutMs = 5000)` — Waits for in-flight dispatches to settle during graceful shutdown.

## Reliability Guarantees

- **Idempotent Retries (`sdk_<sha256>`):** Every event derives a deterministic `sdk_<sha256>` key once before the retry loop and sends it in both the JSON payload and the `Idempotency-Key` header.
- **Transient Backoff:** Retries network errors, timeouts (`AbortSignal.timeout`), and HTTP `408`, `429`, `500`, `502`, `503`, `504` with jittered exponential backoff; skips retries immediately on permanent `4xx` errors (`400`, `401`, `403`).

## Running Integration Tests & Demo Service

```bash
# 1. Verify captureException, captureAlert, flush(), and HTTP 202 jobId
AEGISOPS_API_KEY=aegis_live_... npm test

# 2. Run the sample microservice on port 4000
AEGISOPS_API_KEY=aegis_live_... npm run demo
```
