import { Router } from 'express';
import { z } from 'zod';

import { pool, query } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { aiPostmortemQueue } from '../queues/aiPostmortem.queue.js';
import { aiTriageQueue } from '../queues/aiTriage.queue.js';
import { dlqQueue } from '../queues/dlq.queue.js';
import { ingestQueue } from '../queues/ingest.queue.js';
import {
  listChaosScenarios,
  triggerChaosScenario,
} from '../services/chaosEngine.js';

const router = Router();

// Protect all chaos simulator & telemetry endpoints behind JWT org isolation.
router.use(requireAuth);

const triggerSchema = z.object({
  scenarioId: z.enum([
    'BAD_DEPLOY_DB_EXHAUSTION',
    'CASCADING_GATEWAY_OUTAGE',
    'RECURRING_CACHE_HIT_TEST',
    'ALERT_STORM_BURST',
  ]),
});

/**
 * POST /api/v1/chaos/trigger (ADMIN or RESPONDER)
 * Launches one of the 4 fault-injection scenarios for the caller's organization,
 * records an audit log entry, and returns `202 Accepted`.
 */
router.post('/trigger', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const { scenarioId } = triggerSchema.parse(req.body);

  const outcome = await triggerChaosScenario({
    orgId: req.user.orgId,
    userId: req.user.userId,
    scenarioId,
  });

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'CHAOS_SCENARIO_TRIGGERED', 'CHAOS', NULL, $3::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      JSON.stringify({
        scenarioId: outcome.scenarioId,
        alertsScheduled: outcome.alertsScheduled,
        seededRunbook: outcome.seededRunbook,
      }),
    ]
  );

  return res.status(202).json({
    success: true,
    scenarioId: outcome.scenarioId,
    alertsScheduled: outcome.alertsScheduled,
    seededRunbook: outcome.seededRunbook,
    summary: outcome.summary,
  });
});

/**
 * Parses Redis `INFO memory` CRLF key-value output into clean human-readable fields.
 */
function parseRedisMemoryInfo(rawInfo) {
  const map = {};
  if (typeof rawInfo === 'string') {
    for (const line of rawInfo.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const sep = line.indexOf(':');
      if (sep > 0) {
        map[line.slice(0, sep).trim()] = line.slice(sep + 1).trim();
      }
    }
  }
  return {
    usedMemoryHuman: map.used_memory_human || 'N/A',
    usedMemoryPeakHuman: map.used_memory_peak_human || 'N/A',
    maxmemoryHuman: map.maxmemory_human || 'N/A',
  };
}

/**
 * GET /api/v1/chaos/telemetry
 * Aggregates live BullMQ queue counts (including DLQ), Redis Cloud memory &
 * Semantic LLM Cache hits/misses, pg.Pool utilization, and PostgreSQL KPIs
 * for `req.user.orgId`.
 */
router.get('/telemetry', async (req, res) => {
  const hitsKey = prefixKey('metrics:ai_cache_hits');
  const missesKey = prefixKey('metrics:ai_cache_misses');

  const [
    ingestCounts,
    aiTriageCounts,
    aiPostmortemCounts,
    dlqCounts,
    cacheRaw,
    redisMemoryRaw,
    pgStatsRes,
  ] = await Promise.all([
    ingestQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    aiTriageQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
    aiPostmortemQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
    dlqQueue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
    redis.mget(hitsKey, missesKey),
    redis.info('memory').catch(() => ''),
    query(
      `SELECT
         (SELECT COUNT(*)::int FROM incidents WHERE org_id = $1) AS total_incidents,
         (SELECT COUNT(*)::int FROM incidents WHERE org_id = $1 AND status != 'RESOLVED') AS active_incidents,
         (SELECT COALESCE(SUM(alert_count), 0)::int FROM incidents WHERE org_id = $1) AS total_alert_events,
         (SELECT COUNT(*)::int FROM incidents WHERE org_id = $1 AND ai_diagnosis IS NOT NULL) AS diagnosed_incidents,
         (SELECT COUNT(*)::int FROM alerts WHERE org_id = $1) AS stored_alerts,
         (SELECT COUNT(*)::int FROM runbook_chunks WHERE org_id = $1) AS total_runbook_chunks,
         (SELECT COUNT(*)::int FROM agent_actions aa
            INNER JOIN incidents i ON i.id = aa.incident_id
          WHERE i.org_id = $1) AS total_agent_actions,
         (SELECT COUNT(*)::int FROM agent_actions aa
            INNER JOIN incidents i ON i.id = aa.incident_id
          WHERE i.org_id = $1 AND aa.status = 'PENDING_APPROVAL') AS pending_agent_actions;`,
      [req.user.orgId]
    ),
  ]);

  const redisMemory = parseRedisMemoryInfo(redisMemoryRaw);
  const hits = Number(cacheRaw?.[0] || 0);
  const misses = Number(cacheRaw?.[1] || 0);
  const totalLookups = hits + misses;
  const hitRatePct = totalLookups > 0 ? Math.round((hits / totalLookups) * 100) : 0;

  const pgStats = pgStatsRes.rows[0] || {};
  const totalIncidents = Number(pgStats.total_incidents || 0);
  const activeIncidents = Number(pgStats.active_incidents || 0);
  const totalAlertEvents = Number(pgStats.total_alert_events || 0);
  const diagnosedIncidents = Number(pgStats.diagnosed_incidents || 0);
  const storedAlerts = Number(pgStats.stored_alerts || 0);
  const totalRunbookChunks = Number(pgStats.total_runbook_chunks || 0);
  const totalAgentActions = Number(pgStats.total_agent_actions || 0);
  const pendingAgentActions = Number(pgStats.pending_agent_actions || 0);

  const noiseSuppressionPct =
    totalAlertEvents > 0
      ? Math.max(
          0,
          Math.round(((totalAlertEvents - totalIncidents) / totalAlertEvents) * 100)
        )
      : 0;

  const dlqCount =
    (dlqCounts.waiting || 0) +
    (dlqCounts.active || 0) +
    (dlqCounts.delayed || 0) +
    (dlqCounts.failed || 0);

  return res.status(200).json({
    success: true,
    queues: {
      ingest: ingestCounts,
      aiTriage: aiTriageCounts,
      aiPostmortem: aiPostmortemCounts,
      dlq: {
        ...dlqCounts,
        total: dlqCount,
      },
    },
    pool: {
      totalCount: pool.totalCount,
      idleCount: pool.idleCount,
      waitingCount: pool.waitingCount,
      max: pool.options?.max ?? 15,
    },
    redis: {
      usedMemoryHuman: redisMemory.usedMemoryHuman,
      usedMemoryPeakHuman: redisMemory.usedMemoryPeakHuman,
      maxmemoryHuman: redisMemory.maxmemoryHuman,
      aiCacheHits: hits,
      aiCacheMisses: misses,
      cacheHitRatePct: hitRatePct,
    },
    semanticCache: {
      hits,
      misses,
      totalLookups,
      hitRatePct,
    },
    database: {
      totalIncidents,
      activeIncidents,
      totalAlertEvents,
      diagnosedIncidents,
      noiseSuppressionPct,
      storedAlerts,
      totalRunbookChunks,
      totalAgentActions,
      pendingAgentActions,
    },
    scenarios: listChaosScenarios(),
    timestamp: new Date().toISOString(),
  });
});

export default router;
