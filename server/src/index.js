import http from 'node:http';
import os from 'node:os';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';

import { env } from './config/env.js';
import { closePool, ensureCoreSchemaColumns } from './db/pool.js';
import { closeRedis } from './db/redis.js';
import { closeAiPostmortemQueue } from './queues/aiPostmortem.queue.js';
import { closeAiTriageQueue } from './queues/aiTriage.queue.js';
import { closeDlqQueue } from './queues/dlq.queue.js';
import { closeIngestQueue } from './queues/ingest.queue.js';
import { closeNotifyEmailQueue } from './queues/notifyEmail.queue.js';
import { closeSocketServer, initSocketServer } from './realtime/socket.js';
import healthRouter from './routes/health.routes.js';
import authRouter from './routes/auth.routes.js';
import usersRouter from './routes/users.routes.js';
import apiKeysRouter from './routes/apiKeys.routes.js';
import servicesRouter from './routes/services.routes.js';
import runbooksRouter from './routes/runbooks.routes.js';
import incidentsRouter from './routes/incidents.routes.js';
import ingestRouter from './routes/ingest.routes.js';
import chaosRouter from './routes/chaos.routes.js';
import dlqRouter from './routes/dlq.routes.js';
import orgRouter from './routes/org.routes.js';
import superAdminRouter from './routes/superAdmin.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { logger } from './utils/logger.js';

const app = express();
const INSTANCE_ID = os.hostname();

// Attach container/host identity header so NGINX round-robin balancing across
// `api-1` and `api-2` is directly observable on every HTTP response.
app.use((_req, res, next) => {
  res.setHeader('X-AegisOps-Instance', INSTANCE_ID);
  next();
});

// Security headers & CORS (allows configured origins when CORS_ORIGIN is set)
app.use(helmet());
app.use(
  cors(
    env.CORS_ORIGINS.length > 0
      ? { origin: env.CORS_ORIGINS, credentials: true }
      : undefined
  )
);

// Request body parsing & HTTP request logging
app.use(express.json({ limit: '1mb' }));
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Root info endpoint for quick manual sanity checks
app.get('/', (_req, res) => {
  res.json({
    service: 'AegisOps API',
    version: '0.7.0',
    instanceId: INSTANCE_ID,
    health: '/api/v1/health',
  });
});

// Day 01 Health Check route
app.use('/api/v1/health', healthRouter);

// Day 02 Multi-Tenant Auth & RBAC Team routes
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/users', usersRouter);
app.use('/api/v1/org', orgRouter);

// Day 03 API Keys, Services/Deployments & Runbooks Full-Text Search
app.use('/api/v1/api-keys', apiKeysRouter);
app.use('/api/v1/services', servicesRouter);
app.use('/api/v1/runbooks', runbooksRouter);

// Day 04 Incident Lifecycle, State Machine & War Room
app.use('/api/v1/incidents', incidentsRouter);

// Day 05 High-Speed Asynchronous Ingestion Gate
app.use('/api/v1/ingest', ingestRouter);

// Day 13 Interactive Chaos Engineering & Pipeline Telemetry
app.use('/api/v1/chaos', chaosRouter);

// Day 14 Dead-Letter Queue (DLQ) Inspection & Replay Studio
app.use('/api/v1/dlq', dlqRouter);

// Platform Super Admin Control Plane
app.use('/api/v1/super-admin', superAdminRouter);

// 404 + Centralized Error Handler (must stay after all routes)
app.use(notFoundHandler);
app.use(errorHandler);

try {
  await ensureCoreSchemaColumns();
} catch (err) {
  logger.error('postgres', 'Startup schema column check warning', {
    message: err.message,
  });
}

// Wrap Express in a raw Node HTTP server so REST APIs and Socket.io WebSockets
// share the same listening port (default 5000).
const httpServer = http.createServer(app);

try {
  await initSocketServer(httpServer);
} catch (err) {
  logger.error('socket', 'Socket.io Redis Pub/Sub init warning (will retry)', {
    message: err.message,
  });
}

httpServer.listen(env.PORT, () => {
  logger.info('server', `AegisOps API + Socket.io listening on http://localhost:${env.PORT}`, {
    env: env.NODE_ENV,
    redisPrefix: env.REDIS_KEY_PREFIX,
    embeddedWorker: env.RUN_EMBEDDED_WORKER,
  });
});

let embeddedWorkerStopFn = null;
if (env.RUN_EMBEDDED_WORKER) {
  try {
    const workerModule = await import('../../worker/src/index.js');
    await workerModule.startWorkers();
    embeddedWorkerStopFn = workerModule.stopWorkers;
    logger.info('server', 'Embedded BullMQ workers started inside API process');
  } catch (err) {
    logger.error('server', 'Failed to start embedded BullMQ workers', {
      message: err.message,
    });
  }
}

let isShuttingDown = false;

/**
 * Gracefully stops accepting new HTTP/WebSocket connections, closes Socket.io,
 * embedded workers (when active), BullMQ producers, PostgreSQL pool, and Redis
 * clients without leaking connections.
 */
async function gracefulShutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  logger.info('server', `Received ${signal}. Starting graceful shutdown...`);

  const forceExitTimer = setTimeout(() => {
    logger.error('server', 'Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 10_000);
  forceExitTimer.unref();

  try {
    await closeSocketServer();

    await new Promise((resolve, reject) => {
      httpServer.close((err) => (err ? reject(err) : resolve()));
    });
    logger.info('server', 'HTTP server closed');

    if (embeddedWorkerStopFn) {
      await embeddedWorkerStopFn();
      logger.info('server', 'Embedded BullMQ workers closed');
    }

    await Promise.allSettled([
      closeIngestQueue(),
      closeAiTriageQueue(),
      closeAiPostmortemQueue(),
      closeDlqQueue(),
      closeNotifyEmailQueue(),
    ]);
    await Promise.allSettled([closePool(), closeRedis()]);
    clearTimeout(forceExitTimer);
    logger.info('server', 'Shutdown complete');
    process.exit(0);
  } catch (err) {
    logger.error('server', 'Error during shutdown', { message: err.message });
    process.exit(1);
  }
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
