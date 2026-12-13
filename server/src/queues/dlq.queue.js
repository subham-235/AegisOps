import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const DLQ_QUEUE_NAME = 'dead-letter-alerts';
export const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

/**
 * Lightweight read-only BullMQ Queue handle for `dead-letter-alerts` telemetry.
 * Reuses the existing `redis` connection without opening an extra Redis socket.
 */
export const dlqQueue = new Queue(DLQ_QUEUE_NAME, {
  connection: redis,
  prefix: BULLMQ_PREFIX,
});

dlqQueue.on('error', (err) => {
  logger.error('bullmq:dlq', 'DLQ telemetry queue error', { message: err.message });
});

export async function closeDlqQueue() {
  await dlqQueue.close();
}
