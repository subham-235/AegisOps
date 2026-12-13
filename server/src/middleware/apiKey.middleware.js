import { query } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { hashApiKey } from '../utils/apiKey.js';
import { logger } from '../utils/logger.js';
import { AppError } from './error.middleware.js';

// Cache active API key metadata in Redis for 60 seconds so high-throughput
// alert ingestion doesn't query PostgreSQL on every single incoming HTTP request.
const API_KEY_CACHE_TTL_SECONDS = 60;

/**
 * Authenticates machine-to-machine requests using the `x-api-key` header.
 * We will attach this middleware to `POST /api/v1/ingest` on Day 5.
 *
 * Flow:
 *   1. Extract `x-api-key` header (401 if missing).
 *   2. Compute SHA-256 `keyHash` and check Redis at `aegisops:apikey:<keyHash>`.
 *   3. On cache hit, attach `req.orgId` & `req.apiKeyId` immediately (<2ms).
 *   4. On cache miss, query PostgreSQL `api_keys`, cache active keys for 60s,
 *      attach tenant context, and fire a non-blocking `last_used_at` update.
 */
export async function requireApiKey(req, _res, next) {
  const rawHeader = req.headers['x-api-key'];
  const rawKey = typeof rawHeader === 'string' ? rawHeader.trim() : '';

  if (!rawKey) {
    return next(new AppError(401, 'Missing x-api-key header'));
  }

  const keyHash = hashApiKey(rawKey);
  const cacheKey = prefixKey(`apikey:${keyHash}`);

  // 1. Fast path: check Redis Cloud cache first
  try {
    const cachedRaw = await redis.get(cacheKey);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      req.orgId = cached.orgId;
      req.apiKeyId = cached.id;
      return next();
    }
  } catch (cacheErr) {
    // Graceful degradation: if Redis briefly hiccups, fall back to PostgreSQL
    logger.warn('apiKey', 'Redis cache lookup failed; falling back to PostgreSQL', {
      message: cacheErr.message,
    });
  }

  // 2. Cache miss: verify against PostgreSQL
  const result = await query(
    `SELECT id, org_id, is_active
     FROM api_keys
     WHERE key_hash = $1
     LIMIT 1;`,
    [keyHash]
  );

  const keyRow = result.rows[0];
  if (!keyRow || !keyRow.is_active) {
    return next(new AppError(401, 'Invalid or revoked API key'));
  }

  // 3. Populate Redis cache for 60s so subsequent bursts avoid Postgres
  try {
    await redis.set(
      cacheKey,
      JSON.stringify({ id: keyRow.id, orgId: keyRow.org_id }),
      'EX',
      API_KEY_CACHE_TTL_SECONDS
    );
  } catch (cacheErr) {
    logger.warn('apiKey', 'Failed to cache API key in Redis', {
      message: cacheErr.message,
    });
  }

  req.orgId = keyRow.org_id;
  req.apiKeyId = keyRow.id;

  // 4. Fire-and-forget audit timestamp update (non-blocking, bounded to once per
  //    60-second cache miss window so ingestion latency stays flat).
  query('UPDATE api_keys SET last_used_at = NOW() WHERE id = $1;', [keyRow.id]).catch(
    (err) => {
      logger.warn('apiKey', 'Failed to update last_used_at timestamp', {
        apiKeyId: keyRow.id,
        message: err.message,
      });
    }
  );

  return next();
}
