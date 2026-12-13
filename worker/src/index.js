import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Queue, Worker } from 'bullmq';
import { env } from './config/env.js';
import { runInvestigationAgent } from './ai/investigationAgent.js';
import { runPostmortemGenerator } from './ai/postmortemGenerator.js';
import { closePool } from './db/pool.js';
import {
  closeRedisConnections,
  pubRedis,
  redis,
  REDIS_KEY_PREFIX,
} from './db/redis.js';
import { processAlertJob } from './processors/alert.processor.js';
import {
  AI_TRIAGE_QUEUE_NAME,
  closeWorkerAiTriageQueue,
} from './queues/aiTriage.queue.js';
import { closeEmailQueue } from './queues/emailQueue.js';
import { createEmailWorker } from './workers/emailWorker.js';
import { logger } from './utils/logger.js';

export const INGEST_QUEUE_NAME = 'ingest-alerts';
export const AI_POSTMORTEM_QUEUE_NAME = 'ai-postmortem';
export const DLQ_QUEUE_NAME = 'dead-letter-alerts';
export const BULLMQ_PREFIX = `${REDIS_KEY_PREFIX}bull`;

const WORKER_INSTANCE_ID = os.hostname();

let runtimeState = null;

/**
 * Starts all BullMQ workers (`ingest-alerts`, `ai-triage`, `ai-postmortem`,
 * `notify-email`) and the Dead-Letter Queue producer. Safe to invoke either
 * standalone (`node worker/src/index.js`) or embedded inside `server/` when
 * `RUN_EMBEDDED_WORKER=true` (e.g. Render single-service free tier).
 */
export async function startWorkers() {
  if (runtimeState) {
    return runtimeState;
  }

  /**
   * Dead-Letter Queue (DLQ) storing jobs that exhausted all retry attempts.
   * Keeps failed payloads inspectable under `aegisops:bull:dead-letter-alerts:*`
   * for debugging and manual replay instead of silently dropping crashes.
   */
  const dlq = new Queue(DLQ_QUEUE_NAME, {
    connection: pubRedis,
    prefix: BULLMQ_PREFIX,
    defaultJobOptions: {
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 1_000 },
    },
  });

  dlq.on('error', (err) => {
    logger.error('worker:dlq', 'Dead-letter queue error', { message: err.message });
  });

  /**
   * BullMQ Worker consuming prioritized alert jobs from `ingest-alerts`.
   * Caps burst processing at 50 jobs/sec to protect managed PostgreSQL and Redis
   * Cloud free-tier throughput limits.
   */
  const worker = new Worker(INGEST_QUEUE_NAME, processAlertJob, {
    connection: redis,
    prefix: BULLMQ_PREFIX,
    concurrency: env.WORKER_CONCURRENCY,
    limiter: {
      max: 50,
      duration: 1_000,
    },
  });

  /**
   * BullMQ Worker consuming autonomous AI SRE investigation jobs (`ai-triage`).
   * Uses `concurrency: 1` so parallel storms do not exceed Groq free-tier TPM caps.
   */
  const aiTriageWorker = new Worker(AI_TRIAGE_QUEUE_NAME, runInvestigationAgent, {
    connection: redis,
    prefix: BULLMQ_PREFIX,
    concurrency: 1,
    limiter: {
      max: 2,
      duration: 15_000,
    },
  });

  aiTriageWorker.on('ready', () => {
    logger.info('worker:ai-triage', 'BullMQ AI triage worker ready and listening', {
      queue: AI_TRIAGE_QUEUE_NAME,
      prefix: BULLMQ_PREFIX,
      concurrency: 1,
    });
  });

  aiTriageWorker.on('completed', (job, result) => {
    logger.info('worker:ai-triage', 'AI investigation job completed', {
      jobId: job.id,
      incidentId: result?.incidentId,
      cached: result?.cached,
      confidence: result?.confidence,
      durationMs: result?.durationMs,
    });
  });

  aiTriageWorker.on('failed', (job, err) => {
    logger.warn('worker:ai-triage', 'AI investigation job failed', {
      jobId: job?.id,
      incidentId: job?.data?.incidentId,
      message: err.message,
    });
  });

  aiTriageWorker.on('error', (err) => {
    logger.error('worker:ai-triage', 'AI triage worker error', { message: err.message });
  });

  /**
   * BullMQ Worker consuming Closed-Loop Postmortem generation jobs (`ai-postmortem`).
   */
  const aiPostmortemWorker = new Worker(AI_POSTMORTEM_QUEUE_NAME, runPostmortemGenerator, {
    connection: redis,
    prefix: BULLMQ_PREFIX,
    concurrency: 2,
  });

  const emailWorker = createEmailWorker();

  aiPostmortemWorker.on('ready', () => {
    logger.info('worker:ai-postmortem', 'BullMQ AI postmortem worker ready and listening', {
      queue: AI_POSTMORTEM_QUEUE_NAME,
      prefix: BULLMQ_PREFIX,
      concurrency: 2,
    });
  });

  aiPostmortemWorker.on('completed', (job, result) => {
    logger.info('worker:ai-postmortem', 'Postmortem job completed', {
      jobId: job.id,
      incidentId: result?.incidentId,
      chunkCount: result?.chunkCount,
      model: result?.model,
      durationMs: result?.durationMs,
    });
  });

  aiPostmortemWorker.on('failed', (job, err) => {
    logger.warn('worker:ai-postmortem', 'Postmortem job failed', {
      jobId: job?.id,
      incidentId: job?.data?.incidentId,
      message: err.message,
    });
  });

  aiPostmortemWorker.on('error', (err) => {
    logger.error('worker:ai-postmortem', 'AI postmortem worker error', {
      message: err.message,
    });
  });

  worker.on('ready', () => {
    logger.info('worker', 'BullMQ alert worker ready and listening', {
      instanceId: WORKER_INSTANCE_ID,
      queue: INGEST_QUEUE_NAME,
      prefix: BULLMQ_PREFIX,
      concurrency: env.WORKER_CONCURRENCY,
    });
  });

  worker.on('completed', (job, result) => {
    const durationMs =
      job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : null;
    logger.info('worker', 'Job completed', {
      instanceId: WORKER_INSTANCE_ID,
      jobId: job.id,
      durationMs,
      incidentId: result?.incidentId,
      alertCount: result?.alertCount,
      isNewIncident: result?.isNewIncident,
      deduplicated: result?.deduplicated,
    });
  });

  worker.on('failed', async (job, err) => {
    const maxAttempts = job?.opts?.attempts || 3;
    const attemptsMade = job?.attemptsMade ?? 0;

    logger.warn('worker', 'Job failed', {
      jobId: job?.id,
      attemptsMade,
      maxAttempts,
      message: err.message,
    });

    // Once all retry attempts are exhausted, move the poisoned job into the DLQ.
    if (job && attemptsMade >= maxAttempts) {
      try {
        const dlqJob = await dlq.add('failed-alert', {
          originalJobId: job.id,
          queue: INGEST_QUEUE_NAME,
          data: job.data,
          failedReason: err.message,
          stacktrace: job.stacktrace || [],
          attemptsMade,
          failedAt: new Date().toISOString(),
        });

        logger.error('worker:dlq', 'Moved exhausted job to dead-letter-alerts', {
          originalJobId: job.id,
          dlqJobId: dlqJob.id,
          reason: err.message,
        });
      } catch (dlqErr) {
        logger.error('worker:dlq', 'Failed to push job into DLQ', {
          originalJobId: job.id,
          message: dlqErr.message,
        });
      }
    }
  });

  worker.on('error', (err) => {
    logger.error('worker', 'BullMQ worker error', { message: err.message });
  });

  runtimeState = {
    dlq,
    worker,
    aiTriageWorker,
    aiPostmortemWorker,
    emailWorker,
  };

  return runtimeState;
}

/**
 * Gracefully drains active BullMQ worker jobs and closes dedicated worker queues,
 * Redis sockets, and PostgreSQL connections without terminating the parent process.
 */
export async function stopWorkers() {
  if (!runtimeState) {
    return;
  }

  const state = runtimeState;
  runtimeState = null;

  await Promise.allSettled([
    state.worker.close(),
    state.aiTriageWorker.close(),
    state.aiPostmortemWorker.close(),
    state.emailWorker.close(),
  ]);
  await Promise.allSettled([
    state.dlq.close(),
    closeWorkerAiTriageQueue(),
    closeEmailQueue(),
  ]);
  await Promise.allSettled([closeRedisConnections(), closePool()]);
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  const entryPath = path.resolve(process.argv[1]);
  const selfPath = path.resolve(fileURLToPath(import.meta.url));
  if (process.platform === 'win32') {
    return entryPath.toLowerCase() === selfPath.toLowerCase();
  }
  return entryPath === selfPath;
}

if (isExecutedDirectly()) {
  let isShuttingDown = false;
  let healthServer = null;

  const gracefulShutdown = async (signal) => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;

    logger.info('worker', `Received ${signal}. Draining active jobs...`);

    const forceExitTimer = setTimeout(() => {
      logger.error('worker', 'Worker shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    try {
      if (healthServer) {
        await new Promise((resolve) => healthServer.close(resolve));
      }
      await stopWorkers();
      clearTimeout(forceExitTimer);
      logger.info('worker', 'Worker shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error('worker', 'Error during worker shutdown', { message: err.message });
      process.exit(1);
    }
  };

  await startWorkers();

  const port = Number(process.env.PORT) || 10000;
  healthServer = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        status: 'ok',
        service: 'aegisops-worker',
        instanceId: WORKER_INSTANCE_ID,
      })
    );
  });

  healthServer.listen(port, '0.0.0.0', () => {
    logger.info('worker', 'Worker healthcheck server listening', {
      port,
      instanceId: WORKER_INSTANCE_ID,
    });
  });

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}