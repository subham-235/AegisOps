import { prefixKey, runRedisCommand } from '../db/redis.js';
import { AppError } from './error.middleware.js';
import { logger } from '../utils/logger.js';

// Keep idempotency keys for 24 hours so duplicate webhook retries are ignored.
const IDEMPOTENCY_TTL_SECONDS = 86_400;

/**
 * Atomic webhook/alert deduplication middleware using Redis `SET ... NX EX`.
 *
 * WHY `SET ... NX EX` INSTEAD OF `GET` THEN `SET`?
 * If two identical webhook retries arrive at the exact same millisecond:
 *   - A naive `GET` followed by `SET` has a race condition: both requests see
 *     `GET === null`, both enqueue duplicate alerts, and both write `SET`.
 *   - Redis `SET <key> "1" NX EX 86400` ("Set only if Not eXists") is a SINGLE
 *     atomic server-side instruction. Exactly ONE request receives `'OK'` and
 *     continues to BullMQ; the duplicate immediately receives `null` and gets
 *     a clean `202 Accepted` with `deduplicated: true`.
 */
export async function checkIdempotency(req, res, next) {
  const rawHeader =
    req.headers['x-idempotency-key'] ?? req.headers['idempotency-key'];

  if (rawHeader === undefined || rawHeader === '') {
    return next();
  }

  if (typeof rawHeader !== 'string') {
    return next(
      new AppError(
        400,
        'Idempotency key header must be a single string',
        'INVALID_IDEMPOTENCY_KEY'
      )
    );
  }

  const idempotencyKey = rawHeader.trim();
  if (idempotencyKey.length === 0) {
    return next();
  }

  if (idempotencyKey.length > 128) {
    return next(
      new AppError(
        400,
        'Idempotency key cannot exceed 128 characters',
        'INVALID_IDEMPOTENCY_KEY'
      )
    );
  }

  const redisKey = prefixKey(`idempotency:${req.orgId}:${idempotencyKey}`);
  try {
    const acquired = await runRedisCommand(
      (client) => client.set(redisKey, '1', 'NX', 'EX', IDEMPOTENCY_TTL_SECONDS),
      1500
    );

    if (acquired === null) {
      return res.status(202).json({
        success: true,
        deduplicated: true,
        message: 'Duplicate alert already accepted',
      });
    }
  } catch (err) {
    // Fail open if Redis Cloud is briefly reconnecting so log ingestion still
    // returns 202 Accepted without timing out at the gateway.
    logger.warn('idempotency', 'Redis idempotency check unavailable; accepting event', {
      orgId: req.orgId,
      message: err.message,
    });
  }

  req.idempotencyKey = idempotencyKey;
  return next();
}
