import { Router } from 'express';
import { z } from 'zod';

import { hasGroqApiKey } from '../config/env.js';
import { answerWarRoomQuestion, publishCopilotStatus } from '../ai/warRoomCopilot.js';
import { query, withTransaction } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { enqueueAiPostmortemJob } from '../queues/aiPostmortem.queue.js';
import { enqueueAiTriageJob } from '../queues/aiTriage.queue.js';
import { emitToOrg } from '../realtime/socket.js';
import { executeAgentAction } from '../services/actionExecutor.js';
import { logger } from '../utils/logger.js';
import { assertValidTransition } from '../utils/incidentStateMachine.js';

const router = Router();
const REALTIME_EVENTS_CHANNEL = prefixKey('realtime:events');

// All incident & war room routes require a valid JWT and isolate queries by req.user.orgId.
router.use(requireAuth);

const incidentIdParamSchema = z.string().uuid('Invalid incident ID');
const actionIdParamSchema = z.string().uuid('Invalid action ID');

const listIncidentsQuerySchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED']).optional(),
  severity: z.enum(['CRITICAL', 'WARNING', 'INFO']).optional(),
  serviceId: z.string().uuid('serviceId must be a valid UUID').optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

const createIncidentSchema = z.object({
  serviceId: z.string().uuid('serviceId must be a valid UUID'),
  title: z
    .string()
    .trim()
    .min(3, 'Incident title must be at least 3 characters')
    .max(200, 'Incident title cannot exceed 200 characters'),
  severity: z.enum(['CRITICAL', 'WARNING', 'INFO']).default('WARNING'),
});

const updateStatusSchema = z.object({
  status: z.enum(['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED']),
  // Optional optimistic locking check: clients send the `version` they read on screen
  // so stale UI submissions fail cleanly with 409 instead of silently overwriting edits.
  expectedVersion: z.number().int().positive().optional(),
});

const createMessageSchema = z.object({
  content: z
    .string()
    .trim()
    .min(1, 'Message content cannot be empty')
    .max(2000, 'Message cannot exceed 2000 characters'),
  askAi: z.boolean().optional().default(false),
});

function formatIncident(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    serviceId: row.service_id,
    ...(row.service_name !== undefined ? { serviceName: row.service_name } : {}),
    title: row.title,
    normalizedSignature: row.normalized_signature,
    status: row.status,
    severity: row.severity,
    assignedTo: row.assigned_to,
    ...(row.assigned_to_name !== undefined
      ? {
          assignedToName: row.assigned_to_name,
          assignedToEmail: row.assigned_to_email,
        }
      : {}),
    alertCount: row.alert_count,
    version: row.version,
    aiDiagnosis: row.ai_diagnosis,
    postmortemMd: row.postmortem_md ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    resolvedAt: row.resolved_at,
  };
}

function formatAgentAction(row) {
  return {
    id: row.id,
    incidentId: row.incident_id,
    actionType: row.action_type,
    target: row.target,
    reason: row.reason,
    payload: row.payload,
    status: row.status,
    approvedBy: row.approved_by,
    approvedByName: row.approved_by_name ?? null,
    createdAt: row.created_at,
    executedAt: row.executed_at,
  };
}

/**
 * Acquires an exclusive PostgreSQL row lock on a pending HITL agent action
 * while enforcing org_id tenant ownership through `incidents`.
 */
async function lockPendingActionForUpdate(client, { actionId, incidentId, orgId }) {
  const res = await client.query(
    `SELECT
       a.*,
       i.org_id,
       i.service_id,
       i.title       AS incident_title,
       i.version     AS incident_version,
       s.name        AS service_name,
       s.webhook_url AS webhook_url
     FROM agent_actions a
     INNER JOIN incidents i ON a.incident_id = i.id
     INNER JOIN services s ON i.service_id = s.id
     WHERE a.id = $1 AND a.incident_id = $2 AND i.org_id = $3
     FOR UPDATE OF a;`,
    [actionId, incidentId, orgId]
  );

  const actionRow = res.rows[0];
  if (!actionRow) {
    throw new AppError(404, 'Proposed action not found', 'NOT_FOUND');
  }
  if (actionRow.status !== 'PENDING_APPROVAL') {
    throw new AppError(
      409,
      'Action has already been processed',
      'ACTION_ALREADY_PROCESSED'
    );
  }
  return actionRow;
}

async function resolveActorName(client, { userId, orgId, fallbackEmail }) {
  const userRes = await client.query(
    `SELECT name FROM users WHERE id = $1 AND org_id = $2 LIMIT 1;`,
    [userId, orgId]
  );
  return userRes.rows[0]?.name || fallbackEmail;
}

async function recordActionResolution(
  client,
  { actionRow, updatedActionRow, actorName, userId, orgId, auditAction, chatText, extraDetails }
) {
  const sysMsgRes = await client.query(
    `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
     VALUES ($1, NULL, 'SYSTEM', $2)
     RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
    [actionRow.incident_id, chatText]
  );
  const sysMsg = sysMsgRes.rows[0];

  await client.query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, 'AGENT_ACTION', $4, $5::jsonb);`,
    [
      orgId,
      userId,
      auditAction,
      updatedActionRow.id,
      JSON.stringify({
        incidentId: actionRow.incident_id,
        actionType: updatedActionRow.action_type,
        status: updatedActionRow.status,
        ...extraDetails,
      }),
    ]
  );

  return {
    action: formatAgentAction({ ...updatedActionRow, approved_by_name: actorName }),
    systemMessage: {
      id: sysMsg.id,
      incidentId: sysMsg.incident_id,
      userId: sysMsg.user_id,
      senderType: sysMsg.sender_type,
      content: sysMsg.content,
      metadata: sysMsg.metadata,
      createdAt: sysMsg.created_at,
      authorName: null,
      authorEmail: null,
      authorRole: null,
    },
  };
}

/**
 * GET /api/v1/incidents
 * Lists incidents for the caller's organization with optional filters and pagination.
 */
router.get('/', async (req, res) => {
  const { status, severity, serviceId, limit, offset } =
    listIncidentsQuerySchema.parse(req.query);

  const conditions = ['i.org_id = $1'];
  const params = [req.user.orgId];

  if (status) {
    params.push(status);
    conditions.push(`i.status = $${params.length}`);
  }
  if (severity) {
    params.push(severity);
    conditions.push(`i.severity = $${params.length}`);
  }
  if (serviceId) {
    params.push(serviceId);
    conditions.push(`i.service_id = $${params.length}`);
  }

  const whereClause = conditions.join(' AND ');
  const listParams = [...params, limit, offset];

  const [listResult, countResult] = await Promise.all([
    query(
      `SELECT
         i.*,
         s.name  AS service_name,
         u.name  AS assigned_to_name,
         u.email AS assigned_to_email
       FROM incidents i
       INNER JOIN services s ON i.service_id = s.id
       LEFT JOIN users u ON i.assigned_to = u.id
       WHERE ${whereClause}
       ORDER BY i.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2};`,
      listParams
    ),
    query(
      `SELECT COUNT(*)::int AS total
       FROM incidents i
       WHERE ${whereClause};`,
      params
    ),
  ]);

  return res.status(200).json({
    incidents: listResult.rows.map(formatIncident),
    pagination: {
      total: countResult.rows[0].total,
      limit,
      offset,
    },
  });
});

/**
 * GET /api/v1/incidents/:id
 * Returns full incident details along with its latest 25 alerts, chronological
 * war_room_messages (human, AI_AGENT, SYSTEM), and any proposed agent_actions.
 */
router.get('/:id', async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  const incidentResult = await query(
    `SELECT
       i.*,
       s.name  AS service_name,
       u.name  AS assigned_to_name,
       u.email AS assigned_to_email
     FROM incidents i
     INNER JOIN services s ON i.service_id = s.id
     LEFT JOIN users u ON i.assigned_to = u.id
     WHERE i.id = $1 AND i.org_id = $2
     LIMIT 1;`,
    [incidentId, req.user.orgId]
  );

  const incidentRow = incidentResult.rows[0];
  if (!incidentRow) {
    throw new AppError(404, 'Incident not found', 'NOT_FOUND');
  }

  const [alertsResult, messagesResult, actionsResult] = await Promise.all([
    query(
      `SELECT id, service_id, idempotency_key, severity, message, stack_trace, metadata, created_at
       FROM alerts
       WHERE incident_id = $1 AND org_id = $2
       ORDER BY created_at DESC
       LIMIT 25;`,
      [incidentId, req.user.orgId]
    ),
    query(
      `SELECT
         m.id,
         m.incident_id,
         m.user_id,
         m.sender_type,
         m.content,
         m.metadata,
         m.created_at,
         u.name  AS author_name,
         u.email AS author_email,
         u.role  AS author_role
       FROM war_room_messages m
       LEFT JOIN users u ON m.user_id = u.id
       WHERE m.incident_id = $1
       ORDER BY m.created_at ASC;`,
      [incidentId]
    ),
    query(
      `SELECT
         a.id,
         a.incident_id,
         a.action_type,
         a.target,
         a.reason,
         a.payload,
         a.status,
         a.approved_by,
         u.name AS approved_by_name,
         a.created_at,
         a.executed_at
       FROM agent_actions a
       LEFT JOIN users u ON a.approved_by = u.id
       WHERE a.incident_id = $1
       ORDER BY a.created_at DESC;`,
      [incidentId]
    ),
  ]);

  return res.status(200).json({
    incident: formatIncident(incidentRow),
    alerts: alertsResult.rows.map((row) => ({
      id: row.id,
      serviceId: row.service_id,
      idempotencyKey: row.idempotency_key,
      severity: row.severity,
      message: row.message,
      stackTrace: row.stack_trace,
      metadata: row.metadata,
      createdAt: row.created_at,
    })),
    warRoomMessages: messagesResult.rows.map((row) => ({
      id: row.id,
      incidentId: row.incident_id,
      userId: row.user_id,
      senderType: row.sender_type,
      content: row.content,
      metadata: row.metadata,
      createdAt: row.created_at,
      authorName: row.author_name,
      authorEmail: row.author_email,
      authorRole: row.author_role,
    })),
    agentActions: actionsResult.rows.map(formatAgentAction),
  });
});

/**
 * GET /api/v1/incidents/:id/velocity
 * Returns 1-minute alert counts for the last 30 minutes using PostgreSQL's
 * `generate_series()` + `date_trunc('minute', ...)` + `LEFT JOIN`.
 *
 * WHY `generate_series` + `LEFT JOIN`?
 * A plain `GROUP BY date_trunc('minute', created_at)` omits quiet minutes with
 * zero alerts, creating misleading gaps on charts. `generate_series` builds a
 * continuous 30-row timeline directly in SQL and `COALESCE(count, 0)` pads
 * inactive minutes cleanly without needing a dedicated time-series database.
 */
router.get('/:id/velocity', async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  const incidentCheck = await query(
    `SELECT id
     FROM incidents
     WHERE id = $1 AND org_id = $2
     LIMIT 1;`,
    [incidentId, req.user.orgId]
  );

  if (incidentCheck.rowCount === 0) {
    throw new AppError(404, 'Incident not found', 'NOT_FOUND');
  }

  const velocityResult = await query(
    `WITH buckets AS (
       SELECT generate_series(
         date_trunc('minute', NOW() - INTERVAL '29 minutes'),
         date_trunc('minute', NOW()),
         INTERVAL '1 minute'
       ) AS bucket
     ),
     counts AS (
       SELECT
         date_trunc('minute', created_at) AS bucket,
         COUNT(*)::int                    AS count
       FROM alerts
       WHERE incident_id = $1
         AND org_id = $2
         AND created_at >= date_trunc('minute', NOW() - INTERVAL '29 minutes')
       GROUP BY 1
     )
     SELECT
       b.bucket                                    AS timestamp,
       to_char(b.bucket AT TIME ZONE 'UTC', 'HH24:MI') AS label,
       COALESCE(c.count, 0)::int                   AS count
     FROM buckets b
     LEFT JOIN counts c ON c.bucket = b.bucket
     ORDER BY b.bucket ASC;`,
    [incidentId, req.user.orgId]
  );

  return res.status(200).json({
    incidentId,
    windowMinutes: 30,
    buckets: velocityResult.rows,
  });
});

/**
 * POST /api/v1/incidents (ADMIN or RESPONDER)
 * Opens a manual incident inside a single PostgreSQL transaction:
 *   1. Verifies the target service belongs to req.user.orgId
 *   2. Inserts the OPEN incident
 *   3. Adds an initial SYSTEM timeline entry in war_room_messages
 *   4. Records INCIDENT_CREATED in audit_logs
 */
router.post('/', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const { serviceId, title, severity } = createIncidentSchema.parse(req.body);
  const normalizedSignature = `manual:${title.toLowerCase().trim()}`;

  const createdIncident = await withTransaction(async (client) => {
    const serviceCheck = await client.query(
      `SELECT id, name
       FROM services
       WHERE id = $1 AND org_id = $2
       LIMIT 1;`,
      [serviceId, req.user.orgId]
    );

    const serviceRow = serviceCheck.rows[0];
    if (!serviceRow) {
      throw new AppError(404, 'Service not found in your organization', 'NOT_FOUND');
    }

    const userRes = await client.query(
      `SELECT name FROM users WHERE id = $1 AND org_id = $2 LIMIT 1;`,
      [req.user.userId, req.user.orgId]
    );
    const actorName = userRes.rows[0]?.name || req.user.email;

    const incidentResult = await client.query(
      `INSERT INTO incidents (org_id, service_id, title, normalized_signature, status, severity)
       VALUES ($1, $2, $3, $4, 'OPEN', $5)
       RETURNING *;`,
      [req.user.orgId, serviceId, title, normalizedSignature, severity]
    );
    const incident = incidentResult.rows[0];

    await client.query(
      `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
       VALUES ($1, NULL, 'SYSTEM', $2);`,
      [incident.id, `Incident opened manually by ${actorName}`]
    );

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'INCIDENT_CREATED', 'INCIDENT', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        incident.id,
        JSON.stringify({
          title: incident.title,
          severity: incident.severity,
          serviceId,
          serviceName: serviceRow.name,
        }),
      ]
    );

    return { ...incident, service_name: serviceRow.name };
  });

  const formatted = formatIncident(createdIncident);
  emitToOrg(req.user.orgId, 'incident:event', {
    event: 'INCIDENT_CREATED',
    orgId: req.user.orgId,
    incidentId: formatted.id,
    serviceId: formatted.serviceId,
    serviceName: formatted.serviceName,
    status: formatted.status,
    alertCount: formatted.alertCount,
    severity: formatted.severity,
    title: formatted.title,
    assignedTo: formatted.assignedTo,
    assignedToName: null,
    version: formatted.version,
    createdAt: formatted.createdAt,
    updatedAt: formatted.updatedAt,
    timestamp: new Date().toISOString(),
  });

  return res.status(201).json({
    incident: formatted,
  });
});

/**
 * POST /api/v1/incidents/:id/claim (ADMIN or RESPONDER)
 *
 * CRITICAL CONCURRENCY ENDPOINT (Pessimistic Row-Level Locking):
 * Suppose Engineer A and Engineer B both click "Claim Incident" at the exact
 * same millisecond while the incident is OPEN (`assigned_to IS NULL`).
 *
 * Without locking:
 *   Both read `assigned_to = NULL` -> both run UPDATE -> Engineer B silently
 *   overwrites Engineer A ("Lost Update" race condition), and both think they own it!
 *
 * With `SELECT ... FOR UPDATE` inside a transaction:
 *   1. Transaction A reaches `FOR UPDATE` first and acquires an exclusive row-level
 *      lock on that single incident row inside PostgreSQL.
 *   2. Transaction B reaches `FOR UPDATE` on the same row and PAUSES (queues cleanly
 *      inside Postgres—other rows in `incidents` remain completely unlocked!).
 *   3. Transaction A checks `assigned_to === null && status === 'OPEN'`, claims the
 *      row (`assigned_to = A`, `status = 'ACKNOWLEDGED'`, `version = 2`), and runs COMMIT.
 *   4. COMMIT releases the lock. Transaction B immediately wakes up, reads the
 *      FRESHLY COMMITTED row (`assigned_to = A`, `status = 'ACKNOWLEDGED'`), sees
 *      it is already claimed, and throws 409 Conflict!
 */
router.post('/:id/claim', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  const updatedIncident = await withTransaction(async (client) => {
    // Acquire an exclusive pessimistic row lock on ONLY this incident inside org_id.
    const lockResult = await client.query(
      `SELECT id, status, assigned_to, version
       FROM incidents
       WHERE id = $1 AND org_id = $2
       FOR UPDATE;`,
      [incidentId, req.user.orgId]
    );

    const incident = lockResult.rows[0];
    if (!incident) {
      throw new AppError(404, 'Incident not found', 'NOT_FOUND');
    }

    if (incident.assigned_to !== null || incident.status !== 'OPEN') {
      throw new AppError(
        409,
        'Incident has already been claimed or is no longer OPEN',
        'ALREADY_CLAIMED'
      );
    }

    const userRes = await client.query(
      `SELECT name FROM users WHERE id = $1 AND org_id = $2 LIMIT 1;`,
      [req.user.userId, req.user.orgId]
    );
    const actorName = userRes.rows[0]?.name || req.user.email;

    const updateResult = await client.query(
      `UPDATE incidents
       SET assigned_to = $1,
           status      = 'ACKNOWLEDGED',
           version     = version + 1,
           updated_at  = NOW()
       WHERE id = $2
       RETURNING *;`,
      [req.user.userId, incident.id]
    );
    const updated = updateResult.rows[0];

    const sysMsgRes = await client.query(
      `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
       VALUES ($1, NULL, 'SYSTEM', $2)
       RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
      [updated.id, `${actorName} claimed the incident and moved status to ACKNOWLEDGED`]
    );
    const sysMsg = sysMsgRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'INCIDENT_CLAIMED', 'INCIDENT', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        updated.id,
        JSON.stringify({
          previousStatus: incident.status,
          newStatus: updated.status,
          previousVersion: incident.version,
          newVersion: updated.version,
        }),
      ]
    );

    return {
      incident: { ...updated, assigned_to_name: actorName, assigned_to_email: req.user.email },
      systemMessage: {
        id: sysMsg.id,
        incidentId: sysMsg.incident_id,
        userId: sysMsg.user_id,
        senderType: sysMsg.sender_type,
        content: sysMsg.content,
        metadata: sysMsg.metadata,
        createdAt: sysMsg.created_at,
        authorName: null,
        authorEmail: null,
        authorRole: null,
      },
    };
  });

  const formatted = formatIncident(updatedIncident.incident);
  emitToOrg(req.user.orgId, 'incident:event', {
    event: 'INCIDENT_UPDATED',
    orgId: req.user.orgId,
    incidentId: formatted.id,
    serviceId: formatted.serviceId,
    status: formatted.status,
    alertCount: formatted.alertCount,
    severity: formatted.severity,
    title: formatted.title,
    assignedTo: formatted.assignedTo,
    assignedToName: formatted.assignedToName,
    version: formatted.version,
    resolvedAt: formatted.resolvedAt,
    updatedAt: formatted.updatedAt,
    timestamp: new Date().toISOString(),
  });
  emitToOrg(req.user.orgId, 'incident:message', {
    event: 'WAR_ROOM_MESSAGE',
    orgId: req.user.orgId,
    incidentId: formatted.id,
    message: updatedIncident.systemMessage,
    timestamp: new Date().toISOString(),
  });

  // Closed-Loop RAG Trigger: automatically generate & embed an SRE Postmortem
  // when an incident resolves and GROQ_API_KEY is available.
  if (formatted.status === 'RESOLVED' && hasGroqApiKey()) {
    try {
      await enqueueAiPostmortemJob({
        incidentId: formatted.id,
        orgId: req.user.orgId,
        forceRefresh: false,
      });
    } catch (pmErr) {
      logger.warn('incidents', 'Failed to auto-enqueue postmortem generation job', {
        incidentId: formatted.id,
        message: pmErr.message,
      });
    }
  }

  return res.status(200).json({
    incident: formatted,
  });
});

/**
 * PATCH /api/v1/incidents/:id/status (ADMIN or RESPONDER)
 * Combines Pessimistic Locking (FOR UPDATE) + Optimistic Version Checking (`expectedVersion`)
 * + Finite State Machine enforcement (`assertValidTransition`).
 */
router.patch('/:id/status', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);
  const { status: nextStatus, expectedVersion } = updateStatusSchema.parse(req.body);

  const updatedIncident = await withTransaction(async (client) => {
    const lockResult = await client.query(
      `SELECT *
       FROM incidents
       WHERE id = $1 AND org_id = $2
       FOR UPDATE;`,
      [incidentId, req.user.orgId]
    );

    const incident = lockResult.rows[0];
    if (!incident) {
      throw new AppError(404, 'Incident not found', 'NOT_FOUND');
    }

    // Optimistic check: if the UI/API client passed the version it originally saw,
    // reject stale writes cleanly instead of overwriting newer concurrent changes.
    if (expectedVersion !== undefined && incident.version !== expectedVersion) {
      throw new AppError(
        409,
        'Incident was modified by another user. Please refresh.',
        'VERSION_CONFLICT'
      );
    }

    // Enforce valid lifecycle transitions (throws 409 INVALID_STATE_TRANSITION if illegal).
    assertValidTransition(incident.status, nextStatus);

    const userRes = await client.query(
      `SELECT name FROM users WHERE id = $1 AND org_id = $2 LIMIT 1;`,
      [req.user.userId, req.user.orgId]
    );
    const actorName = userRes.rows[0]?.name || req.user.email;

    const updateResult = await client.query(
      `UPDATE incidents
       SET status      = $1,
           version     = version + 1,
           updated_at  = NOW(),
           resolved_at = CASE
                           WHEN $1::text = 'RESOLVED' THEN NOW()
                           WHEN $1::text = 'OPEN'     THEN NULL
                           ELSE resolved_at
                         END
       WHERE id = $2
       RETURNING *;`,
      [nextStatus, incident.id]
    );
    const updated = updateResult.rows[0];

    const sysMsgRes = await client.query(
      `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
       VALUES ($1, NULL, 'SYSTEM', $2)
       RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
      [updated.id, `${actorName} changed status from ${incident.status} to ${nextStatus}`]
    );
    const sysMsg = sysMsgRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'INCIDENT_STATUS_CHANGED', 'INCIDENT', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        updated.id,
        JSON.stringify({
          previousStatus: incident.status,
          newStatus: updated.status,
          previousVersion: incident.version,
          newVersion: updated.version,
        }),
      ]
    );

    return {
      incident: updated,
      systemMessage: {
        id: sysMsg.id,
        incidentId: sysMsg.incident_id,
        userId: sysMsg.user_id,
        senderType: sysMsg.sender_type,
        content: sysMsg.content,
        metadata: sysMsg.metadata,
        createdAt: sysMsg.created_at,
        authorName: null,
        authorEmail: null,
        authorRole: null,
      },
    };
  });

  const formatted = formatIncident(updatedIncident.incident);
  emitToOrg(req.user.orgId, 'incident:event', {
    event: 'INCIDENT_UPDATED',
    orgId: req.user.orgId,
    incidentId: formatted.id,
    serviceId: formatted.serviceId,
    status: formatted.status,
    alertCount: formatted.alertCount,
    severity: formatted.severity,
    title: formatted.title,
    assignedTo: formatted.assignedTo,
    version: formatted.version,
    resolvedAt: formatted.resolvedAt,
    updatedAt: formatted.updatedAt,
    timestamp: new Date().toISOString(),
  });
  emitToOrg(req.user.orgId, 'incident:message', {
    event: 'WAR_ROOM_MESSAGE',
    orgId: req.user.orgId,
    incidentId: formatted.id,
    message: updatedIncident.systemMessage,
    timestamp: new Date().toISOString(),
  });

  // Closed-Loop RAG Trigger: automatically generate & embed an SRE Postmortem
  // when an incident resolves and GROQ_API_KEY is available.
  if (formatted.status === 'RESOLVED' && hasGroqApiKey()) {
    try {
      await enqueueAiPostmortemJob({
        incidentId: formatted.id,
        orgId: req.user.orgId,
        forceRefresh: false,
      });
    } catch (pmErr) {
      logger.warn('incidents', 'Failed to auto-enqueue postmortem generation job', {
        incidentId: formatted.id,
        message: pmErr.message,
      });
    }
  }

  return res.status(200).json({
    incident: formatted,
  });
});

/**
 * GET /api/v1/incidents/:id/messages (All authenticated org roles)
 * Lists all War Room chat messages (human + AI_AGENT + SYSTEM) joined with author
 * names and roles in chronological order (`created_at ASC`).
 */
router.get('/:id/messages', async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  const incidentCheck = await query(
    `SELECT id
     FROM incidents
     WHERE id = $1 AND org_id = $2
     LIMIT 1;`,
    [incidentId, req.user.orgId]
  );

  if (incidentCheck.rowCount === 0) {
    throw new AppError(404, 'Incident not found', 'NOT_FOUND');
  }

  const msgRes = await query(
    `SELECT
       m.id,
       m.incident_id,
       m.user_id,
       m.sender_type,
       m.content,
       m.metadata,
       m.created_at,
       u.name  AS author_name,
       u.email AS author_email,
       u.role  AS author_role
     FROM war_room_messages m
     LEFT JOIN users u ON m.user_id = u.id
     WHERE m.incident_id = $1
     ORDER BY m.created_at ASC;`,
    [incidentId]
  );

  return res.status(200).json({
    success: true,
    messages: msgRes.rows.map((msg) => ({
      id: msg.id,
      incidentId: msg.incident_id,
      userId: msg.user_id,
      senderType: msg.sender_type,
      content: msg.content,
      metadata: msg.metadata,
      createdAt: msg.created_at,
      authorName: msg.author_name,
      authorEmail: msg.author_email,
      authorRole: msg.author_role,
      senderName: msg.author_name,
      senderRole: msg.author_role,
    })),
  });
});

/**
 * POST /api/v1/incidents/:id/messages (ADMIN, RESPONDER, VIEWER)
 * Posts a human chat message inside an incident's War Room timeline and publishes
 * `WAR_ROOM_MESSAGE` via Redis Pub/Sub (`aegisops:realtime:events`) so all API
 * replicas broadcast `incident:message` across every connected teammate tab.
 */
router.post(
  '/:id/messages',
  requireRole('ADMIN', 'RESPONDER', 'VIEWER'),
  async (req, res) => {
    const incidentId = incidentIdParamSchema.parse(req.params.id);
    const { content, askAi } = createMessageSchema.parse(req.body);

    // Enforce multi-tenant isolation: verify the incident belongs to req.user.orgId.
    const incidentCheck = await query(
      `SELECT id
       FROM incidents
       WHERE id = $1 AND org_id = $2
       LIMIT 1;`,
      [incidentId, req.user.orgId]
    );

    if (incidentCheck.rowCount === 0) {
      throw new AppError(404, 'Incident not found', 'NOT_FOUND');
    }

    const insertResult = await query(
      `WITH inserted AS (
         INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
         VALUES ($1, $2, 'USER', $3)
         RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at
       )
       SELECT
         ins.*,
         u.name  AS author_name,
         u.email AS author_email,
         u.role  AS author_role
       FROM inserted ins
       LEFT JOIN users u ON ins.user_id = u.id;`,
      [incidentId, req.user.userId, content]
    );

    const msg = insertResult.rows[0];
    const formattedMessage = {
      id: msg.id,
      incidentId: msg.incident_id,
      userId: msg.user_id,
      senderType: msg.sender_type,
      content: msg.content,
      metadata: msg.metadata,
      createdAt: msg.created_at,
      authorName: msg.author_name,
      authorEmail: msg.author_email,
      authorRole: msg.author_role,
      senderName: msg.author_name,
      senderRole: msg.author_role,
    };

    const realtimeEvent = {
      event: 'WAR_ROOM_MESSAGE',
      orgId: req.user.orgId,
      incidentId,
      message: formattedMessage,
      timestamp: new Date().toISOString(),
    };

    // Publish over Redis Pub/Sub (`aegisops:realtime:events`) so EVERY API
    // replica delivers `incident:message` locally via its Socket.io server.
    try {
      await redis.publish(REALTIME_EVENTS_CHANNEL, JSON.stringify(realtimeEvent));
    } catch {
      emitToOrg(req.user.orgId, 'incident:message', realtimeEvent);
    }

    // Trigger @aegis War Room RAG Copilot asynchronously when explicitly requested
    // or when `@aegis` is mentioned, without blocking the user's HTTP response.
    const shouldAskCopilot = Boolean(askAi) || /@aegis\b/i.test(content);
    if (shouldAskCopilot) {
      const strippedQuestion =
        content.replace(/@aegis\b[:,\s-]*/gi, '').trim() || content.trim();

      publishCopilotStatus({
        orgId: req.user.orgId,
        incidentId,
        status: 'thinking',
        label: 'Aegis AI is searching Hybrid RAG runbooks & telemetry...',
      }).catch(() => {});

      void answerWarRoomQuestion({
        orgId: req.user.orgId,
        incidentId,
        question: strippedQuestion,
        askedByName: req.user.name || req.user.email || 'Engineer',
      }).catch((copilotErr) => {
        logger.warn('ai:copilot', 'Async War Room copilot invocation failed', {
          incidentId,
          message: copilotErr.message,
        });
      });
    }

    return res.status(201).json({
      message: formattedMessage,
    });
  }
);

/**
 * POST /api/v1/incidents/:id/investigate (ADMIN or RESPONDER)
 * Enqueues a fresh autonomous Groq ReAct AI triage job (`forceRefresh: true`)
 * so responders can manually trigger or re-run root-cause analysis from the War Room.
 */
router.post('/:id/investigate', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  if (!hasGroqApiKey()) {
    throw new AppError(
      503,
      'GROQ_API_KEY is not configured. Add a valid key to server/.env and worker/.env.',
      'GROQ_NOT_CONFIGURED'
    );
  }

  const incidentCheck = await query(
    `SELECT id
     FROM incidents
     WHERE id = $1 AND org_id = $2
     LIMIT 1;`,
    [incidentId, req.user.orgId]
  );

  if (incidentCheck.rowCount === 0) {
    throw new AppError(404, 'Incident not found', 'NOT_FOUND');
  }

  const job = await enqueueAiTriageJob({
    incidentId,
    orgId: req.user.orgId,
    forceRefresh: true,
  });

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'AI_INVESTIGATION_TRIGGERED', 'INCIDENT', $3, $4::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      incidentId,
      JSON.stringify({ jobId: job.id, forceRefresh: true }),
    ]
  );

  return res.status(202).json({
    success: true,
    status: 'QUEUED',
    jobId: job.id,
    incidentId,
  });
});

/**
 * POST /api/v1/incidents/:id/actions/:actionId/approve (ADMIN or RESPONDER)
 * Acquires a `FOR UPDATE OF a` lock on the proposed action so concurrent clicks
 * cannot execute the same remediation twice, executes the safe handler, and broadcasts.
 */
router.post(
  '/:id/actions/:actionId/approve',
  requireRole('ADMIN', 'RESPONDER'),
  async (req, res) => {
    const incidentId = incidentIdParamSchema.parse(req.params.id);
    const actionId = actionIdParamSchema.parse(req.params.actionId);

    const outcome = await withTransaction(async (client) => {
      const actionRow = await lockPendingActionForUpdate(client, {
        actionId,
        incidentId,
        orgId: req.user.orgId,
      });

      const actorName = await resolveActorName(client, {
        userId: req.user.userId,
        orgId: req.user.orgId,
        fallbackEmail: req.user.email,
      });

      const executionReceipt = await executeAgentAction(client, {
        actionRow,
        incidentRow: actionRow,
        orgId: req.user.orgId,
        actorName,
      });

      const updatedActionRes = await client.query(
        `UPDATE agent_actions
         SET status      = 'EXECUTED',
             approved_by = $1,
             executed_at = NOW(),
             payload     = payload || $2::jsonb
         WHERE id = $3
         RETURNING *;`,
        [
          req.user.userId,
          JSON.stringify({ executionReceipt }),
          actionRow.id,
        ]
      );

      const resolution = await recordActionResolution(client, {
        actionRow,
        updatedActionRow: updatedActionRes.rows[0],
        actorName,
        userId: req.user.userId,
        orgId: req.user.orgId,
        auditAction: 'AGENT_ACTION_APPROVED',
        chatText: `✅ ${actorName} approved & executed ${actionRow.action_type} on ${actionRow.service_name}`,
        extraDetails: { executionReceipt },
      });

      return { ...resolution, executionReceipt };
    });

    const nowIso = new Date().toISOString();
    emitToOrg(req.user.orgId, 'incident:event', {
      event: 'INCIDENT_UPDATED',
      orgId: req.user.orgId,
      incidentId,
      updatedAction: outcome.action,
      timestamp: nowIso,
    });
    emitToOrg(req.user.orgId, 'incident:message', {
      event: 'WAR_ROOM_MESSAGE',
      orgId: req.user.orgId,
      incidentId,
      message: outcome.systemMessage,
      timestamp: nowIso,
    });

    return res.status(200).json({
      success: true,
      action: outcome.action,
      executionReceipt: outcome.executionReceipt,
      message: outcome.systemMessage,
    });
  }
);

/**
 * POST /api/v1/incidents/:id/actions/:actionId/reject (ADMIN or RESPONDER)
 * Atomically marks a pending HITL remediation as REJECTED under row-level locking.
 */
router.post(
  '/:id/actions/:actionId/reject',
  requireRole('ADMIN', 'RESPONDER'),
  async (req, res) => {
    const incidentId = incidentIdParamSchema.parse(req.params.id);
    const actionId = actionIdParamSchema.parse(req.params.actionId);

    const outcome = await withTransaction(async (client) => {
      const actionRow = await lockPendingActionForUpdate(client, {
        actionId,
        incidentId,
        orgId: req.user.orgId,
      });

      const actorName = await resolveActorName(client, {
        userId: req.user.userId,
        orgId: req.user.orgId,
        fallbackEmail: req.user.email,
      });

      const updatedActionRes = await client.query(
        `UPDATE agent_actions
         SET status      = 'REJECTED',
             approved_by = $1
         WHERE id = $2
         RETURNING *;`,
        [req.user.userId, actionRow.id]
      );

      return recordActionResolution(client, {
        actionRow,
        updatedActionRow: updatedActionRes.rows[0],
        actorName,
        userId: req.user.userId,
        orgId: req.user.orgId,
        auditAction: 'AGENT_ACTION_REJECTED',
        chatText: `❌ ${actorName} rejected ${actionRow.action_type} on ${actionRow.service_name}`,
        extraDetails: {},
      });
    });

    const nowIso = new Date().toISOString();
    emitToOrg(req.user.orgId, 'incident:event', {
      event: 'INCIDENT_UPDATED',
      orgId: req.user.orgId,
      incidentId,
      updatedAction: outcome.action,
      timestamp: nowIso,
    });
    emitToOrg(req.user.orgId, 'incident:message', {
      event: 'WAR_ROOM_MESSAGE',
      orgId: req.user.orgId,
      incidentId,
      message: outcome.systemMessage,
      timestamp: nowIso,
    });

    return res.status(200).json({
      success: true,
      action: outcome.action,
      message: outcome.systemMessage,
    });
  }
);

/**
 * POST /api/v1/incidents/:id/postmortem (ADMIN or RESPONDER)
 * Manually triggers or regenerates an automated LangChain SRE Postmortem
 * and re-indexes it into Hybrid RAG (`runbook_chunks`).
 */
router.post('/:id/postmortem', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const incidentId = incidentIdParamSchema.parse(req.params.id);

  if (!hasGroqApiKey()) {
    throw new AppError(
      503,
      'GROQ_API_KEY is not configured. Add a valid key to server/.env and worker/.env.',
      'GROQ_NOT_CONFIGURED'
    );
  }

  const incidentCheck = await query(
    `SELECT id
     FROM incidents
     WHERE id = $1 AND org_id = $2
     LIMIT 1;`,
    [incidentId, req.user.orgId]
  );

  if (incidentCheck.rowCount === 0) {
    throw new AppError(404, 'Incident not found', 'NOT_FOUND');
  }

  const job = await enqueueAiPostmortemJob({
    incidentId,
    orgId: req.user.orgId,
    forceRefresh: true,
  });

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'POSTMORTEM_TRIGGERED', 'INCIDENT', $3, $4::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      incidentId,
      JSON.stringify({ jobId: job.id, forceRefresh: true }),
    ]
  );

  return res.status(202).json({
    success: true,
    status: 'QUEUED',
    jobId: job.id,
    incidentId,
  });
});

export default router;
