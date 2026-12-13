import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { prefixKey, runRedisCommand } from '../db/redis.js';
import { logger } from '../utils/logger.js';

/**
 * Atomic Redis Sorted-Set (ZSET) Sliding-Window Log rate limiter.
 *
 * WHY SLIDING-WINDOW LOG INSTEAD OF A FIXED-WINDOW COUNTER?
 * A basic fixed-window counter (e.g. `INCR ratelimit:org:minute_12`) suffers
 * from the "boundary burst" flaw: if the limit is 120 req/min, a client can send
 * 120 requests at 12:00:59 and another 120 requests at 12:01:01 — pushing 240
 * requests in 2 seconds!
 *
 * By storing each request's exact millisecond timestamp inside a Redis Sorted Set
 * (score = timestamp, member = `<timestamp>-<uuid>`), `zremrangebyscore` + `zcard`
 * always measures the TRUE rolling 60-second window `[now - windowMs, now]` with
 * zero boundary spikes.
 *
 * Running all 4 commands inside `redis.multi()` executes them atomically in one
 * Redis network round-trip.
 */
export async function ingestRateLimiter(req, res, next) {
  const maxRequests = env.INGEST_RATE_LIMIT_MAX;
  const windowMs = env.INGEST_RATE_LIMIT_WINDOW_MS;
  const orgId = req.orgId;

  if (!orgId) {
    return next(new Error('ingestRateLimiter must run after requireApiKey'));
  }

  const key = prefixKey(`ratelimit:ingest:${orgId}`);
  const now = Date.now();
  const windowStart = now - windowMs;
  const member = `${now}-${crypto.randomUUID()}`;

  try {
    const results = await runRedisCommand(
      (client) =>
        client
          .multi()
          .zremrangebyscore(key, 0, windowStart)
          .zadd(key, now, member)
          .zcard(key)
          .pexpire(key, windowMs)
          .exec(),
      1500
    );

    // ioredis multi().exec() returns [[err, value], ...] for each queued command.
    const zcardResult = results?.[2];
    if (zcardResult?.[0]) {
      throw zcardResult[0];
    }

    const requestCount = Number(zcardResult?.[1] ?? 0);
    const remaining = Math.max(0, maxRequests - requestCount);

    res.set('X-RateLimit-Limit', String(maxRequests));
    res.set('X-RateLimit-Remaining', String(remaining));

    if (requestCount > maxRequests) {
      // Compute accurate Retry-After seconds from the oldest timestamp in the window.
      let retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
      const oldest = await runRedisCommand(
        (client) => client.zrange(key, 0, 0, 'WITHSCORES'),
        1000
      );
      if (oldest.length >= 2) {
        const oldestTs = Number(oldest[1]);
        const msUntilReset = oldestTs + windowMs - now;
        retryAfterSeconds = Math.max(1, Math.ceil(msUntilReset / 1000));
      }

      res.set('Retry-After', String(retryAfterSeconds));

      return res.status(429).json({
        success: false,
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Ingestion rate limit exceeded (${maxRequests} requests per ${Math.round(
          windowMs / 1000
        )}s window). Retry after ${retryAfterSeconds}s.`,
      });
    }

    return next();
  } catch (err) {
    // Fail-open warning: if Redis temporarily drops during ingestion, log and let
    // the request proceed or surface downstream rather than silently hanging.
    logger.warn('rateLimit', 'Redis sliding-window check failed', {
      orgId,
      message: err.message,
    });
    return next();
  }
}
