import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const AI_POSTMORTEM_QUEUE_NAME = 'ai-postmortem';
export const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

/**
 * BullMQ Queue Producer for Closed-Loop AI Postmortem generation (`aegisops:bull:ai-postmortem:*`).
 * Reuses the existing shared `redis` socket without opening additional TCP connections.
 */
export const aiPostmortemQueue = new Queue(AI_POSTMORTEM_QUEUE_NAME, {
  connection: redis,
  prefix: BULLMQ_PREFIX,
  defaultJobOptions: {
    attempts: 2,
    backoff: {
      type: 'exponential',
      delay: 2_000,
    },
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 500 },
  },
});

aiPostmortemQueue.on('error', (err) => {
  logger.error('bullmq:ai-postmortem', 'AI postmortem queue error', {
    message: err.message,
  });
});

export async function enqueueAiPostmortemJob({
  incidentId,
  orgId,
  forceRefresh = false,
}) {
  const jobId = forceRefresh
    ? `postmortem-${incidentId}-${Date.now()}`
    : `postmortem-${incidentId}`;

  return aiPostmortemQueue.add(
    'generate-postmortem',
    { incidentId, orgId, forceRefresh },
    { jobId }
  );
}

export async function closeAiPostmortemQueue() {
  await aiPostmortemQueue.close();
  logger.info('bullmq:ai-postmortem', 'AI postmortem BullMQ queue closed');
}
