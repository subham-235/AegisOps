import { Router } from 'express';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';

const router = Router();

// All service & deployment routes require authentication and filter by req.user.orgId.
router.use(requireAuth);

const createServiceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Service name must be at least 2 characters')
    .max(80, 'Service name cannot exceed 80 characters'),
  description: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((val) => val || null),
  webhookUrl: z
    .union([
      z.string().trim().url('webhookUrl must be a valid URL'),
      z.literal(''),
      z.null(),
    ])
    .optional()
    .transform((val) => (val ? val : null)),
});

const serviceIdParamSchema = z.string().uuid('Invalid service ID');

const createDeploymentSchema = z.object({
  versionTag: z
    .string()
    .trim()
    .min(1, 'versionTag is required')
    .max(80, 'versionTag cannot exceed 80 characters'),
  commitMessage: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((val) => val || null),
});

/**
 * GET /api/v1/services
 * Lists all services in the caller's organization, enriched with:
 *   1. Most recent deployment via LEFT JOIN LATERAL (runs an indexed top-1
 *      lookup per service using idx_deployments_service_deployed_at).
 *   2. Open incident count (all statuses except RESOLVED).
 */
router.get('/', async (req, res) => {
  const result = await query(
    `SELECT
       s.id,
       s.org_id,
       s.name,
       s.description,
       s.webhook_url,
       s.created_at,
       d.id             AS latest_deployment_id,
       d.version_tag    AS latest_version_tag,
       d.commit_message AS latest_commit_message,
       d.deployed_by    AS latest_deployed_by,
       d.deployed_at    AS latest_deployed_at,
       COALESCE(inc.open_incident_count, 0)::int AS open_incident_count
     FROM services s
     LEFT JOIN LATERAL (
       SELECT id, version_tag, commit_message, deployed_by, deployed_at
       FROM deployments
       WHERE service_id = s.id AND org_id = s.org_id
       ORDER BY deployed_at DESC
       LIMIT 1
     ) d ON TRUE
     LEFT JOIN (
       SELECT service_id, COUNT(*) AS open_incident_count
       FROM incidents
       WHERE org_id = $1 AND status <> 'RESOLVED'
       GROUP BY service_id
     ) inc ON inc.service_id = s.id
     WHERE s.org_id = $1
     ORDER BY s.created_at DESC;`,
    [req.user.orgId]
  );

  return res.status(200).json({
    services: result.rows.map((row) => ({
      id: row.id,
      orgId: row.org_id,
      name: row.name,
      description: row.description,
      webhookUrl: row.webhook_url,
      createdAt: row.created_at,
      openIncidentCount: row.open_incident_count,
      latestDeployment: row.latest_deployment_id
        ? {
            id: row.latest_deployment_id,
            versionTag: row.latest_version_tag,
            commitMessage: row.latest_commit_message,
            deployedBy: row.latest_deployed_by,
            deployedAt: row.latest_deployed_at,
          }
        : null,
    })),
  });
});

/**
 * POST /api/v1/services (ADMIN or RESPONDER)
 * Registers a monitored microservice for the organization and writes SERVICE_CREATED
 * to audit_logs inside a transaction.
 */
router.post('/', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const { name, description, webhookUrl } = createServiceSchema.parse(req.body);

  const service = await withTransaction(async (client) => {
    const insertResult = await client.query(
      `INSERT INTO services (org_id, name, description, webhook_url)
       VALUES ($1, $2, $3, $4)
       RETURNING id, org_id, name, description, webhook_url, created_at;`,
      [req.user.orgId, name, description, webhookUrl]
    );
    const created = insertResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'SERVICE_CREATED', 'SERVICE', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        created.id,
        JSON.stringify({ name: created.name }),
      ]
    );

    return created;
  });

  return res.status(201).json({
    service: {
      id: service.id,
      orgId: service.org_id,
      name: service.name,
      description: service.description,
      webhookUrl: service.webhook_url,
      createdAt: service.created_at,
    },
  });
});

/**
 * POST /api/v1/services/:id/deployments (ADMIN or RESPONDER)
 * Records a deployment event for a service owned by req.user.orgId.
 * Later, our AI SRE Agent queries recent deployments to correlate outages
 * with recent code/config pushes.
 */
router.post('/:id/deployments', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const serviceId = serviceIdParamSchema.parse(req.params.id);
  const { versionTag, commitMessage } = createDeploymentSchema.parse(req.body);

  const deployment = await withTransaction(async (client) => {
    // Verify the target service belongs to the caller's organization (tenant check).
    const serviceCheck = await client.query(
      `SELECT id, name
       FROM services
       WHERE id = $1 AND org_id = $2
       LIMIT 1;`,
      [serviceId, req.user.orgId]
    );

    const serviceRow = serviceCheck.rows[0];
    if (!serviceRow) {
      throw new AppError(404, 'Service not found in your organization');
    }

    const deployResult = await client.query(
      `INSERT INTO deployments (org_id, service_id, version_tag, commit_message, deployed_by)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, org_id, service_id, version_tag, commit_message, deployed_by, deployed_at;`,
      [req.user.orgId, serviceId, versionTag, commitMessage, req.user.email]
    );
    const created = deployResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'DEPLOYMENT_RECORDED', 'DEPLOYMENT', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        created.id,
        JSON.stringify({
          serviceId,
          serviceName: serviceRow.name,
          versionTag: created.version_tag,
        }),
      ]
    );

    return created;
  });

  return res.status(201).json({
    deployment: {
      id: deployment.id,
      orgId: deployment.org_id,
      serviceId: deployment.service_id,
      versionTag: deployment.version_tag,
      commitMessage: deployment.commit_message,
      deployedBy: deployment.deployed_by,
      deployedAt: deployment.deployed_at,
    },
  });
});

/**
 * GET /api/v1/services/:id/deployments
 * Returns the last 20 deployments for a service owned by the caller's organization.
 */
router.get('/:id/deployments', async (req, res) => {
  const serviceId = serviceIdParamSchema.parse(req.params.id);

  const serviceCheck = await query(
    `SELECT id
     FROM services
     WHERE id = $1 AND org_id = $2
     LIMIT 1;`,
    [serviceId, req.user.orgId]
  );

  if (serviceCheck.rowCount === 0) {
    throw new AppError(404, 'Service not found in your organization');
  }

  const result = await query(
    `SELECT id, org_id, service_id, version_tag, commit_message, deployed_by, deployed_at
     FROM deployments
     WHERE service_id = $1 AND org_id = $2
     ORDER BY deployed_at DESC
     LIMIT 20;`,
    [serviceId, req.user.orgId]
  );

  return res.status(200).json({
    deployments: result.rows.map((row) => ({
      id: row.id,
      orgId: row.org_id,
      serviceId: row.service_id,
      versionTag: row.version_tag,
      commitMessage: row.commit_message,
      deployedBy: row.deployed_by,
      deployedAt: row.deployed_at,
    })),
  });
});

export default router;
