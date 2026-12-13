import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const INGEST_QUEUE_NAME = 'ingest-alerts';

// BullMQ stores all queue metadata under `${prefix}:${queueName}:*`.
// Using "aegisops:bull" keeps every BullMQ key isolated inside our shared
// Redis Cloud instance (`aegisops:bull:ingest-alerts:*`).
export const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

/**
 * In BullMQ, LOWER numeric priority runs FIRST (1 = highest urgency).
 * Critical crashes always jump ahead of noisy INFO/WARNING alerts.
 */
const SEVERITY_PRIORITY = Object.freeze({
  CRITICAL: 1,
  WARNING: 2,
  INFO: 3,
});

/**
 * BullMQ Queue Producer for incoming alerts.
 *
 * WHY REUSE OUR SHARED `redis` INSTANCE?
 * Redis Cloud's free tier caps total connections at 30. A BullMQ Queue
 * (producer-only) does not issue blocking commands, so passing our existing
 * `ioredis` client (`maxRetriesPerRequest: null`) opens ZERO extra TCP sockets.
 *
 * WHY `removeOnComplete` / `removeOnFail` CAPS?
 * Redis Cloud free tier has 30 MB of RAM. Capping retained completed/failed
 * job records prevents Redis memory exhaustion over long runs while still
 * preserving recent failures for debugging.
 */
export const ingestQueue = new Queue(INGEST_QUEUE_NAME, {
  connection: redis,
  prefix: BULLMQ_PREFIX,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 1_000,
    },
    removeOnComplete: {
      count: 500,
    },
    removeOnFail: {
      count: 1_000,
    },
  },
});

ingestQueue.on('error', (err) => {
  logger.error('bullmq', 'Ingest queue error', { message: err.message });
});

/**
 * Enqueues a validated alert payload into BullMQ with severity-based priority.
 */
export async function enqueueAlertJob(alertPayload) {
  const priority = SEVERITY_PRIORITY[alertPayload.severity] ?? SEVERITY_PRIORITY.WARNING;

  return ingestQueue.add('process-alert', alertPayload, {
    priority,
  });
}

/**
 * Closes the BullMQ Queue producer cleanly during graceful server shutdown.
 */
export async function closeIngestQueue() {
  await ingestQueue.close();
  logger.info('bullmq', 'Ingest BullMQ queue closed');
}
