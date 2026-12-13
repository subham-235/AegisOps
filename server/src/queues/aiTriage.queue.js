import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { redis } from '../db/redis.js';
import { logger } from '../utils/logger.js';

export const AI_TRIAGE_QUEUE_NAME = 'ai-triage';
export const BULLMQ_PREFIX = `${env.REDIS_KEY_PREFIX}bull`;

/**
 * BullMQ Queue Producer for autonomous AI SRE triage jobs (`aegisops:bull:ai-triage:*`).
 * Reuses the existing non-blocking `redis` connection so zero extra TCP sockets are opened.
 */
export const aiTriageQueue = new Queue(AI_TRIAGE_QUEUE_NAME, {
  connection: redis,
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
  logger.error('bullmq:ai-triage', 'AI triage queue error', { message: err.message });
});

/**
 * Enqueues an AI investigation job for an incident.
 * When `forceRefresh` is false (auto-trigger on new incident), deduplicates by deterministic `jobId`.
 * When `forceRefresh` is true (manual War Room "Re-run Analysis"), uses a timestamp suffix.
 */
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

export async function closeAiTriageQueue() {
  await aiTriageQueue.close();
  logger.info('bullmq:ai-triage', 'AI triage BullMQ queue closed');
}
