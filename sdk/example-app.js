import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  expressErrorHandler,
  flush,
  initAegisOps,
} from './src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiKey = process.env.AEGISOPS_API_KEY?.trim();
const baseUrl = process.env.AEGISOPS_URL?.trim() || 'http://localhost:8080';
const port = Number(process.env.PORT || 4000);

if (!apiKey) {
  console.error(
    'Missing AEGISOPS_API_KEY.\nRun with:\n  AEGISOPS_API_KEY=aegis_live_... node example-app.js'
  );
  process.exit(1);
}

initAegisOps({
  apiKey,
  baseUrl,
  service: 'external-checkout-api',
  captureUncaught: true,
  debug: true,
});

/**
 * Resolves `express` if available locally or in `../server/node_modules`, otherwise returns
 * null so `sdk/` still operates with zero installed dependencies.
 */
async function tryLoadExpress() {
  try {
    const mod = await import('express');
    return mod.default || mod;
  } catch {
    try {
      const require = createRequire(import.meta.url);
      const serverExpressPath = path.resolve(
        __dirname,
        '..',
        'server',
        'node_modules',
        'express',
        'index.js'
      );
      return require(serverExpressPath);
    } catch {
      return null;
    }
  }
}

function createSimulatedDbPoolError() {
  const err = new Error(
    'FATAL: remaining connection slots are reserved for non-replication superuser connections'
  );
  err.code = '53300';
  err.statusCode = 500;
  return err;
}

const express = await tryLoadExpress();
let server = null;
let mode = 'express';

if (express) {
  const app = express();
  app.use(express.json());

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'external-checkout-api',
      aegisopsTarget: baseUrl,
      mode: 'express',
    });
  });

  app.post('/checkout', (_req, _res, next) => {
    next(createSimulatedDbPoolError());
  });

  // Drop-in AegisOps 5xx capture middleware (must precede final JSON error handler).
  app.use(expressErrorHandler());

  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({
      success: false,
      error: err.message,
      reportedToAegisOps: true,
    });
  });

  server = app.listen(port, () => {
    console.log(
      `[external-checkout-api] Listening on http://localhost:${port} (express mode -> ${baseUrl})`
    );
  });
} else {
  mode = 'node:http';
  const aegisErrorMiddleware = expressErrorHandler();

  server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'external-checkout-api',
          aegisopsTarget: baseUrl,
          mode,
        })
      );
      return;
    }

    if (req.method === 'POST' && urlPath === '/checkout') {
      const simulatedErr = createSimulatedDbPoolError();
      aegisErrorMiddleware(simulatedErr, req, res, (err) => {
        res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: false,
            error: err.message,
            reportedToAegisOps: true,
          })
        );
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: false, error: 'Route not found' }));
  });

  server.listen(port, () => {
    console.log(
      `[external-checkout-api] Listening on http://localhost:${port} (node:http fallback -> ${baseUrl})`
    );
  });
}

async function shutdown(signal) {
  console.log(`[external-checkout-api] ${signal} received; flushing AegisOps SDK queue...`);
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await flush(3_000);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
