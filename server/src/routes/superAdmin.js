import { Router } from 'express';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { requireSuperAdmin } from '../middleware/requireSuperAdmin.js';
import { aiTriageQueue } from '../queues/aiTriage.queue.js';
import { ingestQueue } from '../queues/ingest.queue.js';
import { notifyEmailQueue } from '../queues/notifyEmail.queue.js';

const router = Router();

// Every control plane endpoint requires a valid JWT AND membership in SUPER_ADMIN_EMAILS.
router.use(requireAuth, requireSuperAdmin);

const QUEUE_REGISTRY = Object.freeze({
  'ingest-alerts': ingestQueue,
  'ai-triage': aiTriageQueue,
  'notify-email': notifyEmailQueue,
});

const uuidParamSchema = z.string().uuid('Invalid UUID parameter');
const suspendBodySchema = z.object({
  suspended: z.boolean(),
});

async function measureMs(fn) {
  const start = process.hrtime.bigint();
  try {
    await fn();
    const elapsed = Number(process.hrtime.bigint() - start) / 1_000_000;
    return { ok: true, ms: Number(elapsed.toFixed(1)) };
  } catch (err) {
    return { ok: false, ms: null, error: err.message };
  }
}

async function measureRedisLatency() {
  if (redis.status !== 'ready') {
    return { ok: false, ms: null, error: `Redis client status: ${redis.status}` };
  }
  return measureMs(async () => {
    await Promise.race([
      redis.ping(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('Redis ping timed out')), 1_500)
      ),
    ]);
  });
}

/**
 * GET /api/v1/super-admin/overview
 * Global cross-tenant KPI metrics, live DB/Redis ping latency, and BullMQ depths.
 */
router.get('/overview', async (_req, res) => {
  const [countsResult, pgPing, redisPing, queueEntries] = await Promise.all([
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM organizations) AS total_orgs,
        (SELECT COUNT(*)::int FROM organizations WHERE is_suspended = TRUE) AS suspended_orgs,
        (SELECT COUNT(*)::int FROM users) AS total_users,
        (SELECT COUNT(*)::int FROM api_keys WHERE is_active = TRUE) AS active_api_keys,
        (SELECT COUNT(*)::int FROM incidents WHERE status <> 'RESOLVED') AS open_incidents,
        (SELECT COUNT(*)::int FROM incidents WHERE status = 'RESOLVED') AS resolved_incidents,
        (SELECT COUNT(*)::int FROM alerts) AS total_alerts,
        (SELECT COUNT(*)::int FROM alerts WHERE created_at >= NOW() - INTERVAL '24 hours') AS alerts_last_24h;
    `),
    measureMs(() => query('SELECT 1;')),
    measureRedisLatency(),
    redis.status === 'ready'
      ? Promise.all(
          Object.entries(QUEUE_REGISTRY).map(async ([name, queue]) => {
            try {
              const counts = await Promise.race([
                queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed'),
                new Promise((_, reject) =>
                  setTimeout(() => reject(new Error('BullMQ timeout')), 1_500)
                ),
              ]);
              return {
                name,
                waiting: counts.waiting ?? 0,
                active: counts.active ?? 0,
                completed: counts.completed ?? 0,
                failed: counts.failed ?? 0,
                delayed: counts.delayed ?? 0,
                healthy: true,
              };
            } catch (err) {
              return {
                name,
                waiting: 0,
                active: 0,
                completed: 0,
                failed: 0,
                delayed: 0,
                healthy: false,
                error: err.message,
              };
            }
          })
        )
      : Promise.resolve(
          Object.keys(QUEUE_REGISTRY).map((name) => ({
            name,
            waiting: 0,
            active: 0,
            completed: 0,
            failed: 0,
            delayed: 0,
            healthy: false,
            error: `Redis status: ${redis.status}`,
          }))
        ),
  ]);

  const row = countsResult.rows[0] || {};
  const activeQueueBacklog = queueEntries.reduce(
    (sum, q) => sum + (q.waiting || 0) + (q.active || 0),
    0
  );

  return res.status(200).json({
    overview: {
      totalOrgs: row.total_orgs ?? 0,
      suspendedOrgs: row.suspended_orgs ?? 0,
      activeOrgs: Math.max(0, (row.total_orgs ?? 0) - (row.suspended_orgs ?? 0)),
      totalUsers: row.total_users ?? 0,
      activeApiKeys: row.active_api_keys ?? 0,
      openIncidents: row.open_incidents ?? 0,
      resolvedIncidents: row.resolved_incidents ?? 0,
      totalAlerts: row.total_alerts ?? 0,
      alertsLast24h: row.alerts_last_24h ?? 0,
      activeQueueBacklog,
    },
    latency: {
      pgMs: pgPing.ms,
      pgOk: pgPing.ok,
      redisMs: redisPing.ms,
      redisOk: redisPing.ok,
    },
    queues: queueEntries,
  });
});

/**
 * GET /api/v1/super-admin/tenants
 * Lists all registered organizations with resource & alert consumption metrics.
 */
router.get('/tenants', async (_req, res) => {
  const result = await query(`
    SELECT
      o.id,
      o.name,
      o.slug,
      o.is_suspended,
      o.created_at,
      COALESCE(u.user_count, 0)::int          AS user_count,
      COALESCE(k.active_key_count, 0)::int    AS active_key_count,
      COALESCE(i.open_incident_count, 0)::int AS open_incident_count,
      COALESCE(a.alerts_24h, 0)::int          AS alerts_24h,
      COALESCE(a.total_alerts, 0)::int        AS total_alerts
    FROM organizations o
    LEFT JOIN (
      SELECT org_id, COUNT(*)::int AS user_count
      FROM users
      GROUP BY org_id
    ) u ON u.org_id = o.id
    LEFT JOIN (
      SELECT org_id, COUNT(*)::int AS active_key_count
      FROM api_keys
      WHERE is_active = TRUE
      GROUP BY org_id
    ) k ON k.org_id = o.id
    LEFT JOIN (
      SELECT org_id, COUNT(*)::int AS open_incident_count
      FROM incidents
      WHERE status <> 'RESOLVED'
      GROUP BY org_id
    ) i ON i.org_id = o.id
    LEFT JOIN (
      SELECT
        org_id,
        COUNT(*)::int AS total_alerts,
        COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS alerts_24h
      FROM alerts
      GROUP BY org_id
    ) a ON a.org_id = o.id
    ORDER BY o.created_at DESC;
  `);

  return res.status(200).json({
    tenants: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      isSuspended: Boolean(row.is_suspended),
      createdAt: row.created_at,
      userCount: row.user_count,
      activeKeyCount: row.active_key_count,
      openIncidentCount: row.open_incident_count,
      alerts24h: row.alerts_24h,
      totalAlerts: row.total_alerts,
    })),
  });
});

/**
 * PATCH /api/v1/super-admin/tenants/:orgId/suspend
 * Suspends or restores an organization cleanly in PostgreSQL and syncs the
 * fast suspension flag in Redis so ingestion gates enforce immediately.
 */
router.patch('/tenants/:orgId/suspend', async (req, res) => {
  const orgId = uuidParamSchema.parse(req.params.orgId);
  const { suspended } = suspendBodySchema.parse(req.body);

  const updatedOrg = await withTransaction(async (client) => {
    const updateRes = await client.query(
      `UPDATE organizations
       SET is_suspended = $2
       WHERE id = $1
       RETURNING id, name, slug, is_suspended, created_at;`,
      [orgId, suspended]
    );

    const org = updateRes.rows[0];
    if (!org) {
      throw new AppError(404, 'Organization not found');
    }

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, (SELECT id FROM users WHERE id = $2 LIMIT 1), $3, 'ORGANIZATION', $1, $4::jsonb);`,
      [
        org.id,
        req.user.userId,
        suspended ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_RESTORED',
        JSON.stringify({
          suspended,
          actorEmail: req.user.email,
        }),
      ]
    );

    return org;
  });

  // Immediately sync Redis suspension key so cached API keys respect state in <1ms.
  if (redis.status === 'ready') {
    try {
      const suspendCacheKey = prefixKey(`org:suspended:${updatedOrg.id}`);
      if (updatedOrg.is_suspended) {
        await redis.set(suspendCacheKey, '1');
      } else {
        await redis.del(suspendCacheKey);
      }
    } catch {
      // Non-fatal: PostgreSQL source of truth will synchronize cache on next miss
    }
  }

  return res.status(200).json({
    organization: {
      id: updatedOrg.id,
      name: updatedOrg.name,
      slug: updatedOrg.slug,
      isSuspended: Boolean(updatedOrg.is_suspended),
      createdAt: updatedOrg.created_at,
    },
  });
});

/**
 * GET /api/v1/super-admin/api-keys
 * Cross-tenant listing of all currently active ingestion API keys.
 */
router.get('/api-keys', async (_req, res) => {
  const result = await query(`
    SELECT
      k.id,
      k.org_id,
      o.name         AS org_name,
      o.is_suspended AS org_suspended,
      k.name,
      k.key_prefix,
      k.is_active,
      k.last_used_at,
      k.created_at
    FROM api_keys k
    INNER JOIN organizations o ON o.id = k.org_id
    WHERE k.is_active = TRUE
    ORDER BY k.created_at DESC;
  `);

  return res.status(200).json({
    apiKeys: result.rows.map((row) => ({
      id: row.id,
      orgId: row.org_id,
      orgName: row.org_name,
      orgSuspended: Boolean(row.org_suspended),
      name: row.name,
      keyPrefix: row.key_prefix,
      isActive: row.is_active,
      lastUsedAt: row.last_used_at,
      createdAt: row.created_at,
    })),
  });
});

/**
 * DELETE /api/v1/super-admin/api-keys/:keyId
 * Emergency global API key revocation + instant Redis cache eviction.
 */
router.delete('/api-keys/:keyId', async (req, res) => {
  const keyId = uuidParamSchema.parse(req.params.keyId);

  const revoked = await withTransaction(async (client) => {
    const updateRes = await client.query(
      `UPDATE api_keys
       SET is_active = FALSE
       WHERE id = $1
       RETURNING id, org_id, name, key_prefix, key_hash, is_active;`,
      [keyId]
    );

    const row = updateRes.rows[0];
    if (!row) {
      throw new AppError(404, 'API key not found');
    }

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, (SELECT id FROM users WHERE id = $2 LIMIT 1), 'SUPER_ADMIN_KEY_REVOKED', 'API_KEY', $3, $4::jsonb);`,
      [
        row.org_id,
        req.user.userId,
        row.id,
        JSON.stringify({
          keyPrefix: row.key_prefix,
          name: row.name,
          actorEmail: req.user.email,
        }),
      ]
    );

    return row;
  });

  if (redis.status === 'ready') {
    try {
      await redis.del(prefixKey(`apikey:${revoked.key_hash}`));
    } catch {
      // Non-fatal: DB revocation already blocks future lookups
    }
  }

  return res.status(200).json({
    message: 'API key revoked across platform',
    keyId: revoked.id,
  });
});

/**
 * POST /api/v1/super-admin/queues/:queueName/retry-failed
 * Retries up to 50 failed jobs on one of the core BullMQ worker queues.
 */
router.post('/queues/:queueName/retry-failed', async (req, res) => {
  const queueName = String(req.params.queueName || '').trim();
  const queue = QUEUE_REGISTRY[queueName];
  if (!queue) {
    throw new AppError(
      400,
      'Invalid queueName. Must be ingest-alerts, ai-triage, or notify-email.'
    );
  }

  const failedJobs = await queue.getFailed(0, 50);
  let retriedCount = 0;

  for (const job of failedJobs) {
    try {
      await job.retry();
      retriedCount += 1;
    } catch {
      // Skip jobs whose state changed concurrently during batch retry
    }
  }

  return res.status(200).json({
    queueName,
    retriedCount,
  });
});

export default router;
