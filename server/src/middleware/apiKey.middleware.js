import { query } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { hashApiKey } from '../utils/apiKey.js';
import { logger } from '../utils/logger.js';
import { AppError } from './error.middleware.js';

// Cache active API key metadata in Redis for 60 seconds so high-throughput
// alert ingestion doesn't query PostgreSQL on every single incoming HTTP request.
const API_KEY_CACHE_TTL_SECONDS = 60;

async function isOrgSuspendedCached(orgId) {
  if (redis.status !== 'ready') return false;
  try {
    const flag = await redis.get(prefixKey(`org:suspended:${orgId}`));
    return flag === '1';
  } catch {
    return false;
  }
}

function sendSuspendedResponse(res) {
  return res.status(403).json({
    success: false,
    code: 'WORKSPACE_SUSPENDED',
    error: 'Workspace suspended by platform administrator',
    message: 'Workspace suspended by platform administrator',
  });
}

/**
 * Authenticates machine-to-machine requests using the `x-api-key` header.
 *
 * Flow:
 *   1. Extract `x-api-key` header (401 if missing).
 *   2. Compute SHA-256 `keyHash` and check Redis at `aegisops:apikey:<keyHash>`.
 *   3. On cache hit, verify `aegisops:org:suspended:<orgId>` is not active; return 403 if suspended.
 *   4. On cache miss, query PostgreSQL `api_keys` joined with `organizations` (`is_suspended`),
 *      reject suspended tenants immediately with HTTP 403, cache active keys for 60s,
 *      attach tenant context, and fire a non-blocking `last_used_at` update.
 */
export async function requireApiKey(req, res, next) {
  const rawHeader = req.headers['x-api-key'];
  const rawKey = typeof rawHeader === 'string' ? rawHeader.trim() : '';

  if (!rawKey) {
    return next(new AppError(401, 'Missing x-api-key header'));
  }

  const keyHash = hashApiKey(rawKey);
  const cacheKey = prefixKey(`apikey:${keyHash}`);

  // 1. Fast path: check Redis Cloud cache first when client is ready
  if (redis.status === 'ready') {
    try {
      const cachedRaw = await redis.get(cacheKey);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (await isOrgSuspendedCached(cached.orgId)) {
          return sendSuspendedResponse(res);
        }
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
  }

  // 2. Cache miss: verify key and workspace suspension status in PostgreSQL
  const result = await query(
    `SELECT k.id, k.org_id, k.is_active, o.is_suspended
     FROM api_keys k
     INNER JOIN organizations o ON o.id = k.org_id
     WHERE k.key_hash = $1
     LIMIT 1;`,
    [keyHash]
  );

  const keyRow = result.rows[0];
  if (!keyRow || !keyRow.is_active) {
    return next(new AppError(401, 'Invalid or revoked API key'));
  }

  if (keyRow.is_suspended) {
    if (redis.status === 'ready') {
      try {
        await redis.set(prefixKey(`org:suspended:${keyRow.org_id}`), '1', 'EX', 300);
      } catch {
        // Ignore cache failure; PostgreSQL source of truth already enforced 403 below
      }
    }
    return sendSuspendedResponse(res);
  }

  // 3. Populate Redis cache for 60s so subsequent bursts avoid Postgres
  if (redis.status === 'ready') {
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
