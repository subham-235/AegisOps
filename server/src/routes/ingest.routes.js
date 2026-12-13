import { Router } from 'express';
import { z } from 'zod';

import { prefixKey, redis } from '../db/redis.js';
import { requireApiKey } from '../middleware/apiKey.middleware.js';
import { checkIdempotency } from '../middleware/idempotency.middleware.js';
import { ingestRateLimiter } from '../middleware/rateLimit.middleware.js';
import { enqueueAlertJob } from '../queues/ingest.queue.js';
import { logger } from '../utils/logger.js';

const router = Router();

// Keep 1-minute error-velocity counters for 1 hour so Day 11's AI Agent tool
// (`get_error_velocity`) can detect sudden alert spikes per service.
const VELOCITY_BUCKET_TTL_SECONDS = 3_600;

const ingestPayloadSchema = z.object({
  service: z.string().trim().min(1, 'service is required').max(80),
  severity: z.enum(['CRITICAL', 'WARNING', 'INFO']).default('CRITICAL'),
  message: z.string().trim().min(1, 'message is required').max(2000),
  // Support both `stack` and `stackTrace` so any client SDK integrates cleanly.
  stack: z.string().max(15_000).optional(),
  stackTrace: z.string().max(15_000).optional(),
  metadata: z.record(z.string(), z.unknown()).optional().default({}),
  timestamp: z.iso.datetime({ offset: true }).optional(),
});

/**
 * POST /api/v1/ingest
 *
 * High-speed asynchronous ingestion gate:
 *   1. requireApiKey     -> Validates `x-api-key` via Redis 60s cache (no PG on warm hits)
 *   2. ingestRateLimiter -> Atomic Redis ZSET sliding-window check (429 if exceeded)
 *   3. checkIdempotency  -> Atomic Redis `SET NX EX` deduplication (202 deduplicated if retry)
 *   4. Velocity counter  -> `INCR aegisops:velocity:<orgId>:<service>:<minuteBucket>`
 *   5. BullMQ enqueue    -> Pushes priority job onto `aegisops:bull:ingest-alerts`
 *
 * Notice there are ZERO PostgreSQL INSERTs or heavy LLM/embedding calls on this
 * HTTP path—returning `202 Accepted` in milliseconds even during huge crash storms.
 */
router.post(
  '/',
  requireApiKey,
  ingestRateLimiter,
  checkIdempotency,
  async (req, res) => {
    const payload = ingestPayloadSchema.parse(req.body);

    const stackTrace = payload.stackTrace ?? payload.stack ?? null;
    const receivedAt = payload.timestamp || new Date().toISOString();
    const minuteBucket = Math.floor(Date.now() / 60_000);
    const velocityKey = prefixKey(
      `velocity:${req.orgId}:${payload.service}:${minuteBucket}`
    );

    // Record 1-minute error velocity counter atomically in Redis.
    try {
      await redis
        .multi()
        .incr(velocityKey)
        .expire(velocityKey, VELOCITY_BUCKET_TTL_SECONDS)
        .exec();
    } catch (err) {
      logger.warn('ingest', 'Failed to increment Redis error velocity counter', {
        orgId: req.orgId,
        service: payload.service,
        message: err.message,
      });
    }

    const job = await enqueueAlertJob({
      orgId: req.orgId,
      apiKeyId: req.apiKeyId,
      idempotencyKey: req.idempotencyKey || null,
      service: payload.service,
      severity: payload.severity,
      message: payload.message,
      stackTrace,
      metadata: payload.metadata,
      receivedAt,
    });

    return res.status(202).json({
      success: true,
      status: 'QUEUED',
      jobId: job.id,
      receivedAt,
    });
  }
);

export default router;
