import Redis from 'ioredis';
import { env, requireEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';

/**
 * Mandatory key prefix for ALL AegisOps data stored in Redis Cloud.
 * Because the free-tier Redis Cloud instance is shared with another project,
 * every key, cache entry, rate limiter, adapter channel, and queue uses this namespace.
 */
export const REDIS_KEY_PREFIX = env.REDIS_KEY_PREFIX;

/**
 * Prepends "aegisops:" to any Redis key cleanly without double-prefixing.
 */
export function prefixKey(key) {
  const normalizedKey = String(key).replace(/^:+/, '');
  if (normalizedKey.startsWith(REDIS_KEY_PREFIX)) {
    return normalizedKey;
  }
  return `${REDIS_KEY_PREFIX}${normalizedKey}`;
}

const redisUrl = requireEnv('REDIS_URL');

/**
 * Shared Redis Cloud client for the Express API server.
 *
 * WHY REUSE ONE SHARED CLIENT?
 * Redis Cloud's free tier enforces a strict 30-connection cap across all apps.
 * ioredis multiplexes commands over a single persistent TCP connection, so reusing
 * one shared client for health checks, caching, and rate limiting leaves plenty
 * of connections available for BullMQ and Socket.io pub/sub later.
 *
 * WHY maxRetriesPerRequest: null?
 * BullMQ requires `maxRetriesPerRequest: null` on ioredis connections so blocking
 * worker commands do not throw MaxRetriesPerRequestError during brief network blips.
 *
 * WHY NOT ioredis's built-in `keyPrefix` option?
 * BullMQ Lua scripts manage key names internally and reject clients that set
 * ioredis's `keyPrefix` option. Instead, we prefix app keys explicitly via `prefixKey()`
 * and pass BullMQ's own `prefix` option when we add queues on Day 6.
 */
export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  retryStrategy(times) {
    // Exponential backoff capped at 5 seconds to avoid hammering Redis Cloud
    // during transient outages.
    const delayMs = Math.min(times * 200, 5_000);
    return delayMs;
  },
});

redis.on('connect', () => {
  logger.info('redis', 'Connecting to Redis Cloud...');
});

redis.on('ready', () => {
  logger.info('redis', 'Redis Cloud connection ready', {
    keyPrefix: REDIS_KEY_PREFIX,
  });
});

redis.on('error', (err) => {
  logger.error('redis', 'Redis Cloud error', { message: err.message });
});

redis.on('reconnecting', (delayMs) => {
  logger.warn('redis', 'Reconnecting to Redis Cloud', { delayMs });
});

redis.on('close', () => {
  logger.info('redis', 'Redis Cloud connection closed');
});

/**
 * Executes a Redis operation on latency-sensitive HTTP request paths with an
 * immediate readiness check and bounded timeout.
 *
 * WHY THIS HELPER EXISTS:
 * BullMQ requires `enableOfflineQueue: true` and `maxRetriesPerRequest: null` on
 * the shared `ioredis` client so background queue calls survive transient drops.
 * Without a timeout guard, HTTP handlers (like `/auth/login`, `/auth/logout`, or
 * `/ingest`) would wait indefinitely inside `ioredis` until NGINX hits a 504.
 */
export async function runRedisCommand(fn, timeoutMs = 1500) {
  if (redis.status !== 'ready') {
    throw new Error(`Redis not ready (status: ${redis.status})`);
  }

  let timerId = null;
  try {
    return await Promise.race([
      Promise.resolve().then(() => fn(redis)),
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          reject(new Error(`Redis command timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Gracefully closes the Redis connection during server shutdown without hanging
 * if the socket is already disconnected.
 */
export async function closeRedis() {
  if (redis.status === 'end') {
    return;
  }

  if (redis.status === 'ready' || redis.status === 'connect') {
    await redis.quit();
  } else {
    redis.disconnect();
  }
}
