import { Queue } from 'bullmq';
import { pubRedis, REDIS_KEY_PREFIX } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const AI_TRIAGE_QUEUE_NAME = 'ai-triage';
export const BULLMQ_PREFIX = `${REDIS_KEY_PREFIX}bull`;

/**
 * Worker-side BullMQ Queue Producer for `ai-triage` (reuses `pubRedis` so zero
 * extra Redis connections are opened when a new incident triggers triage).
 */
export const aiTriageQueue = new Queue(AI_TRIAGE_QUEUE_NAME, {
  connection: pubRedis,
  prefix: BULLMQ_PREFIX,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5_000,
    },
    removeOnComplete: { count: 200 },
    removeOnFail: { count: 500 },
  },
});

aiTriageQueue.on('error', (err) => {
  logger.error('worker:ai-triage-q', 'Worker AI triage queue error', {
    message: err.message,
  });
});

export async function enqueueAiTriageJob({ incidentId, orgId, forceRefresh = false }) {
  const jobId = forceRefresh
    ? `triage-${incidentId}-${Date.now()}`
    : `triage-${incidentId}`;

  return aiTriageQueue.add(
    'investigate-incident',
    { incidentId, orgId, forceRefresh },
    { jobId }
  );
}

export async function closeWorkerAiTriageQueue() {
  await aiTriageQueue.close();
}
