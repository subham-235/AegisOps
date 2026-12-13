import { query } from '../db/pool.js';
import { prefixKey, pubRedis } from '../db/redis.js';
import { logger } from '../utils/logger.js';
import { toPgVector } from './embeddings.js';

// High cosine similarity threshold so only near-identical error patterns reuse
// a previous incident's LLM diagnosis without masking subtle new root causes.
export const SEMANTIC_CACHE_THRESHOLD = 0.9;

const CACHE_HITS_KEY = prefixKey('metrics:ai_cache_hits');
const CACHE_MISSES_KEY = prefixKey('metrics:ai_cache_misses');

async function incrementCacheMetric(key) {
  try {
    await pubRedis.incr(key);
  } catch (err) {
    logger.warn('ai:cache', 'Failed to increment Redis AI cache counter', {
      key,
      message: err.message,
    });
  }
}

/**
 * Checks whether a near-identical incident (`cosine similarity >= 0.90`) in the
 * same org and service was already diagnosed within the last 7 days.
 *
 * WHY NEON `pgvector` INSTEAD OF STORING EMBEDDINGS IN REDIS?
 * Storing thousands of 384d float arrays inside Redis Cloud's 30 MB free-tier
 * RAM would quickly exhaust memory. Because every incident already persists its
 * `VECTOR(384)` HNSW-indexed column in PostgreSQL, we perform sub-50ms nearest-
 * neighbor cache lookups directly in Postgres and store only tiny integer hit/miss
 * telemetry counters (`aegisops:metrics:ai_cache_*`) in Redis.
 */
export async function findCachedDiagnosis({
  orgId,
  serviceId,
  embedding,
  excludeIncidentId = null,
}) {
  if (!orgId || !serviceId || !embedding) {
    await incrementCacheMetric(CACHE_MISSES_KEY);
    return null;
  }

  const vectorLiteral =
    typeof embedding === 'string' ? embedding : toPgVector(embedding);

  const res = await query(
    `SELECT
       id,
       title,
       ai_diagnosis,
       (1 - (embedding <=> $3::vector))::float8 AS similarity
     FROM incidents
     WHERE org_id = $1
       AND service_id = $2
       AND ($4::uuid IS NULL OR id != $4::uuid)
       AND ai_diagnosis IS NOT NULL
       AND embedding IS NOT NULL
       AND updated_at > NOW() - INTERVAL '7 days'
     ORDER BY embedding <=> $3::vector ASC
     LIMIT 1;`,
    [orgId, serviceId, vectorLiteral, excludeIncidentId]
  );

  const candidate = res.rows[0];
  const similarity = candidate ? Number(candidate.similarity) : 0;

  if (!candidate || similarity < SEMANTIC_CACHE_THRESHOLD) {
    await incrementCacheMetric(CACHE_MISSES_KEY);
    return null;
  }

  await incrementCacheMetric(CACHE_HITS_KEY);
  const roundedSim = Number(similarity.toFixed(4));

  return {
    ...candidate.ai_diagnosis,
    cached: true,
    cacheSimilarity: roundedSim,
    cacheSourceIncidentId: candidate.id,
    cacheSourceTitle: candidate.title,
  };
}
