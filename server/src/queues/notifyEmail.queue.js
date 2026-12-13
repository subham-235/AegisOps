import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const NOTIFY_EMAIL_QUEUE_NAME = 'notify-email';
export const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

/**
 * Shared read/inspect queue handle for `aegisops:bull:notify-email:*` inside the API process.
 * Reuses the existing ioredis client so no extra Redis TCP sockets are opened.
 */
export const notifyEmailQueue = new Queue(NOTIFY_EMAIL_QUEUE_NAME, {
  connection: redis,
  prefix: BULLMQ_PREFIX,
});

notifyEmailQueue.on('error', (err) => {
  logger.error('bullmq:notify-email', 'Notify email queue error', { message: err.message });
});

export async function closeNotifyEmailQueue() {
  await notifyEmailQueue.close();
  logger.info('bullmq:notify-email', 'Notify email BullMQ queue closed');
}
