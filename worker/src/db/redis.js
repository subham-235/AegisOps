import Redis from 'ioredis';
import { env, requireEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';

export const REDIS_KEY_PREFIX = env.REDIS_KEY_PREFIX;
export const REALTIME_EVENTS_CHANNEL = `${REDIS_KEY_PREFIX}realtime:events`;

export function prefixKey(key) {
  const normalizedKey = String(key).replace(/^:+/, '');
  if (normalizedKey.startsWith(REDIS_KEY_PREFIX)) {
    return normalizedKey;
  }
  return `${REDIS_KEY_PREFIX}${normalizedKey}`;
}

const redisUrl = requireEnv('REDIS_URL');

function buildRedisOptions() {
  return {
    // BullMQ strictly requires maxRetriesPerRequest: null so blocking queue
    // polling commands never abort during brief network blips.
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(times * 200, 5_000);
    },
  };
}

/**
 * Primary Redis connection used by the BullMQ Worker consumer.
 */
export const redis = new Redis(redisUrl, buildRedisOptions());

/**
 * Lightweight Redis Pub/Sub publisher (also reused by the Dead-Letter Queue
 * producer since neither `PUBLISH` nor `Queue.add` runs blocking reads).
 * Keeping it separate from the Worker's blocking socket prevents event delivery
 * from waiting behind queue polling.
 */
export const pubRedis = new Redis(redisUrl, buildRedisOptions());

for (const [label, client] of [
  ['worker:redis', redis],
  ['worker:pubRedis', pubRedis],
]) {
  client.on('ready', () => {
    logger.info(label, 'Redis Cloud connection ready', {
      keyPrefix: REDIS_KEY_PREFIX,
    });
  });

  client.on('error', (err) => {
    logger.error(label, 'Redis Cloud error', { message: err.message });
  });
}

async function safeCloseClient(client) {
  if (client.status === 'end') {
    return;
  }
  if (client.status === 'ready' || client.status === 'connect') {
    await client.quit();
  } else {
    client.disconnect();
  }
}

export async function closeRedisConnections() {
  await Promise.allSettled([safeCloseClient(redis), safeCloseClient(pubRedis)]);
  logger.info('worker:redis', 'Worker Redis connections closed');
}
