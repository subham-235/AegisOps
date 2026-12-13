import { Queue } from 'bullmq';
import { pubRedis, REDIS_KEY_PREFIX } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const EMAIL_QUEUE_NAME = 'notify-email';
export const BULLMQ_PREFIX = `${REDIS_KEY_PREFIX}bull`;

/**
 * Worker-side BullMQ Queue Producer for `notify-email` (`aegisops:bull:notify-email:*`).
 * Reuses `pubRedis` so queueing notifications opens ZERO extra Redis TCP sockets.
 */
export const emailQueue = new Queue(EMAIL_QUEUE_NAME, {
  connection: pubRedis,
  prefix: BULLMQ_PREFIX,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 3_000,
    },
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 200 },
  },
});

emailQueue.on('error', (err) => {
  logger.error('worker:email-q', 'Email notification queue error', {
    message: err.message,
  });
});

/**
 * Enqueues a deduplicated incident email notification job.
 * Deterministic `jobId` prevents queuing duplicates for the same incident event.
 */
export async function enqueueEmailNotification({
  orgId,
  incidentId,
  eventType = 'INCIDENT_OPENED',
  initialMessage = '',
}) {
  if (!orgId || !incidentId) {
    return null;
  }

  return emailQueue.add(
    'send-incident-email',
    {
      orgId,
      incidentId,
      eventType,
      initialMessage: initialMessage ? String(initialMessage).slice(0, 600) : '',
    },
    {
      jobId: `email-${incidentId}-${eventType}`,
    }
  );
}

export async function closeEmailQueue() {
  await emailQueue.close();
}
