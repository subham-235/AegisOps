import os from 'node:os';
import { Router } from 'express';
import { query } from '../db/pool.js';
import { prefixKey, redis, REDIS_KEY_PREFIX } from '../db/redis.js';

const router = Router();

/**
 * Races an async health probe against a short timeout so /api/v1/health responds
 * quickly with a clear 503 error instead of hanging if a dependency is unreachable
 * (especially important because ioredis uses maxRetriesPerRequest: null for BullMQ).
 */
async function withTimeout(promise, timeoutMs, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function checkPostgres() {
  const start = process.hrtime.bigint();
  const result = await query('SELECT NOW() AS db_time, version() AS pg_version;');
  const latencyMs = Number(process.hrtime.bigint() - start) / 1_000_000;
  const row = result.rows[0];

  return {
    status: 'connected',
    latencyMs: Number(latencyMs.toFixed(2)),
    dbTime: row.db_time,
    version: row.pg_version,
  };
}

async function checkRedis() {
  const start = process.hrtime.bigint();
  const healthKey = prefixKey('health:ping');
  const expectedValue = new Date().toISOString();

  const redisResult = await withTimeout(
    (async () => {
      const pong = await redis.ping();
      // Verify both write + TTL expiration + read using the mandatory aegisops: prefix
      await redis.set(healthKey, expectedValue, 'EX', 10);
      const actualValue = await redis.get(healthKey);
      return { pong, actualValue };
    })(),
    3_000,
    'Redis Cloud check'
  );

  const latencyMs = Number(process.hrtime.bigint() - start) / 1_000_000;

  return {
    status: 'connected',
    latencyMs: Number(latencyMs.toFixed(2)),
    ping: redisResult.pong,
    keyPrefix: REDIS_KEY_PREFIX,
    testKey: healthKey,
    ttlSeconds: 10,
    roundTripMatch: redisResult.actualValue === expectedValue,
  };
}

/**
 * GET /api/v1/health
 * Verifies live connectivity to local PostgreSQL and Redis Cloud.
 */
router.get('/', async (_req, res) => {
  const [pgCheck, redisCheck] = await Promise.allSettled([
    checkPostgres(),
    checkRedis(),
  ]);

  const postgresql =
    pgCheck.status === 'fulfilled'
      ? pgCheck.value
      : { status: 'disconnected', error: pgCheck.reason.message };

  const redisStatus =
    redisCheck.status === 'fulfilled'
      ? redisCheck.value
      : {
          status: 'disconnected',
          error: redisCheck.reason.message,
          redisClientStatus: redis.status,
        };

  const allHealthy =
    postgresql.status === 'connected' && redisStatus.status === 'connected';

  return res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'ok' : 'degraded',
    service: 'aegisops-api',
    instanceId: os.hostname(),
    timestamp: new Date().toISOString(),
    dependencies: {
      postgresql,
      redis: redisStatus,
    },
  });
});

export default router;
