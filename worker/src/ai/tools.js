import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { prefixKey, pubRedis } from '../db/redis.js';
import { hybridSearchRunbooks } from './hybridSearch.js';

async function runSearchRunbooks({ query: searchText }, context) {
  const cleanedQuery = String(searchText || '').trim();
  if (!cleanedQuery) {
    return { count: 0, results: [], note: 'Empty search query provided' };
  }

  const hits = await hybridSearchRunbooks({
    orgId: context.orgId,
    queryText: cleanedQuery,
    serviceId: context.serviceId || null,
    limit: 4,
    mode: 'hybrid',
  });

  return {
    count: hits.length,
    results: hits.map((hit) => ({
      sourceTitle: hit.sourceTitle,
      sourceType: hit.sourceType,
      rrfScore: hit.rrfScore,
      semanticSimilarity: hit.semanticSimilarity,
      keywordRank: hit.keywordRank,
      excerpt: hit.content.slice(0, 600),
    })),
  };
}

async function runGetRecentDeployments({ minutesBack: rawMinutes }, context) {
  const parsed = Number(rawMinutes);
  const minutesBack =
    Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.round(parsed), 1_440) : 180;

  const res = await query(
    `SELECT
       d.id,
       d.version_tag,
       d.commit_message,
       d.deployed_by,
       d.deployed_at,
       s.id   AS service_id,
       s.name AS service_name
     FROM deployments d
     INNER JOIN services s ON d.service_id = s.id
     WHERE d.org_id = $1
       AND d.deployed_at > NOW() - ($2::int * INTERVAL '1 minute')
     ORDER BY d.deployed_at DESC
     LIMIT 10;`,
    [context.orgId, minutesBack]
  );

  return {
    minutesBack,
    count: res.rowCount,
    deployments: res.rows.map((row) => ({
      id: row.id,
      serviceId: row.service_id,
      serviceName: row.service_name,
      isCurrentService: row.service_id === context.serviceId,
      versionTag: row.version_tag,
      commitMessage: row.commit_message,
      deployedBy: row.deployed_by,
      deployedAt: row.deployed_at,
    })),
  };
}

async function runGetCorrelatedErrors({ minutesBack: rawMinutes }, context) {
  const parsed = Number(rawMinutes);
  const minutesBack =
    Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.round(parsed), 720) : 30;

  const res = await query(
    `SELECT
       i.id,
       i.title,
       i.status,
       i.severity,
       i.alert_count,
       i.created_at,
       i.updated_at,
       s.id   AS service_id,
       s.name AS service_name
     FROM incidents i
     INNER JOIN services s ON i.service_id = s.id
     WHERE i.org_id = $1
       AND i.updated_at > NOW() - ($2::int * INTERVAL '1 minute')
     ORDER BY i.updated_at DESC
     LIMIT 15;`,
    [context.orgId, minutesBack]
  );

  return {
    minutesBack,
    count: res.rowCount,
    incidents: res.rows.map((row) => ({
      id: row.id,
      serviceName: row.service_name,
      isCurrentIncident: row.id === context.incidentId,
      title: row.title,
      status: row.status,
      severity: row.severity,
      alertCount: row.alert_count,
      updatedAt: row.updated_at,
    })),
  };
}

async function runGetErrorVelocity({ serviceName }, context) {
  const targetService = String(serviceName || context.serviceName || '').trim();
  if (!targetService) {
    return { serviceName: null, total15mErrors: 0, buckets: [] };
  }

  const currentBucket = Math.floor(Date.now() / 60_000);
  const bucketIds = Array.from({ length: 15 }, (_, idx) => currentBucket - (14 - idx));
  const redisKeys = bucketIds.map((bucket) =>
    prefixKey(`velocity:${context.orgId}:${targetService}:${bucket}`)
  );

  // Single atomic MGET retrieves all 15 rolling 1-minute Redis buckets without blocking.
  const rawCounts = await pubRedis.mget(...redisKeys);

  let total15mErrors = 0;
  let peakPerMinute = 0;
  const buckets = bucketIds.map((bucket, idx) => {
    const count = Number(rawCounts[idx] || 0);
    total15mErrors += count;
    if (count > peakPerMinute) peakPerMinute = count;
    return {
      minuteIso: new Date(bucket * 60_000).toISOString(),
      count,
    };
  });

  const activeBuckets = buckets.filter((b) => b.count > 0);
  const recentBuckets =
    activeBuckets.length > 0 ? activeBuckets.slice(-6) : buckets.slice(-3);

  return {
    serviceName: targetService,
    windowMinutes: 15,
    total15mErrors,
    peakPerMinute,
    latestMinuteErrors: buckets[buckets.length - 1]?.count ?? 0,
    recentBuckets,
  };
}

/**
 * Creates 4 organization-scoped read-only LangChain investigation tools
 * bound to `context = { orgId, serviceId, serviceName, incidentId }`.
 */
export function createInvestigationTools(context) {
  return [
    tool(
      async (args) => JSON.stringify(await runSearchRunbooks(args, context)),
      {
        name: 'search_runbooks_and_postmortems',
        description:
          'Searches internal Markdown troubleshooting runbooks and historical postmortems using Hybrid RAG (keyword FTS + vector semantic similarity + Reciprocal Rank Fusion).',
        schema: z.object({
          query: z
            .string()
            .describe(
              'Error code, symptom description, or component name to search for in runbooks.'
            ),
        }),
      }
    ),
    tool(
      async (args) => JSON.stringify(await runGetRecentDeployments(args, context)),
      {
        name: 'get_recent_deployments',
        description:
          'Lists recent microservice deployments in the organization over the last N minutes so you can inspect whether a code release triggered the outage.',
        schema: z.object({
          minutesBack: z
            .number()
            .default(180)
            .describe('Lookback window in minutes (default 180, max 1440).'),
        }),
      }
    ),
    tool(
      async (args) => JSON.stringify(await runGetCorrelatedErrors(args, context)),
      {
        name: 'get_correlated_service_errors',
        description:
          'Queries recent and active incidents across ALL microservices in the organization to determine whether failures are isolated or cascading.',
        schema: z.object({
          minutesBack: z
            .number()
            .default(30)
            .describe('Lookback window in minutes (default 30, max 720).'),
        }),
      }
    ),
    tool(
      async (args) => JSON.stringify(await runGetErrorVelocity(args, context)),
      {
        name: 'get_error_velocity',
        description:
          'Reads the last 15 one-minute Redis error velocity counters for a microservice to inspect crash spikes and 15-minute error volume.',
        schema: z.object({
          serviceName: z
            .string()
            .optional()
            .describe('Exact microservice name (e.g. payment-service).'),
        }),
      }
    ),
  ];
}
