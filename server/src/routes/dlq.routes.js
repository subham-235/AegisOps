import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';

import { query } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { dlqQueue } from '../queues/dlq.queue.js';
import { ingestQueue } from '../queues/ingest.queue.js';

const router = Router();

// All DLQ inspection, replay, and purge endpoints require JWT authentication.
router.use(requireAuth);

const SEVERITY_PRIORITY = Object.freeze({
  CRITICAL: 1,
  WARNING: 2,
  INFO: 3,
});

const testPoisonSchema = z
  .object({
    service: z.string().trim().min(1).max(80).default('payment-service'),
    severity: z.enum(['CRITICAL', 'WARNING', 'INFO']).default('WARNING'),
    message: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .default('[DLQ Poison Test] Downstream timeout after 3 retry attempts'),
    failedReason: z
      .string()
      .trim()
      .min(1)
      .max(500)
      .default('Simulated transient PostgreSQL lock wait timeout after 3 retries'),
  })
  .default({});

const replayBodySchema = z
  .object({
    overrideData: z.record(z.string(), z.unknown()).optional(),
  })
  .default({});

/**
 * Formats a BullMQ Dead-Letter Queue job into a consistent API payload.
 */
function formatDlqJob(job, state) {
  return {
    id: String(job.id),
    name: job.name,
    state,
    originalJobId: job.data?.originalJobId || null,
    queue: job.data?.queue || 'ingest-alerts',
    failedReason: job.data?.failedReason || job.failedReason || 'Max retries exhausted',
    attemptsMade: job.data?.attemptsMade ?? job.attemptsMade ?? 0,
    failedAt:
      job.data?.failedAt ||
      (job.timestamp ? new Date(job.timestamp).toISOString() : null),
    timestamp: job.timestamp ? new Date(job.timestamp).toISOString() : null,
    processedOn: job.processedOn ? new Date(job.processedOn).toISOString() : null,
    stacktrace: Array.isArray(job.data?.stacktrace) ? job.data.stacktrace : [],
    data: job.data?.data && typeof job.data.data === 'object' ? job.data.data : {},
  };
}

/**
 * Enforces strict multi-tenant isolation on DLQ jobs stored in shared BullMQ.
 * Returns false if the job belongs to a different organization.
 */
function canAccessDlqJob(job, user) {
  const jobOrgId = job.data?.data?.orgId || job.data?.orgId || null;
  if (jobOrgId) {
    return jobOrgId === user.orgId;
  }
  // Org-less synthetic/malformed legacy jobs can only be inspected by org ADMINs.
  return user.role === 'ADMIN';
}

/**
 * GET /api/v1/dlq (ADMIN or RESPONDER)
 * Lists recent jobs currently sitting inside BullMQ's `dead-letter-alerts` queue
 * scoped to `req.user.orgId`.
 */
router.get('/', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const rawJobs = await dlqQueue.getJobs(
    ['waiting', 'delayed', 'failed', 'completed'],
    0,
    50
  );

  const visibleJobs = rawJobs.filter(
    (job) => Boolean(job) && canAccessDlqJob(job, req.user)
  );

  const formatted = await Promise.all(
    visibleJobs.map(async (job) => {
      const state = await job.getState().catch(() => 'unknown');
      return formatDlqJob(job, state);
    })
  );

  return res.status(200).json({
    success: true,
    count: formatted.length,
    jobs: formatted,
  });
});

/**
 * POST /api/v1/dlq/test-poison (ADMIN or RESPONDER)
 * Injects a realistic synthetic failed job into `dead-letter-alerts` scoped to
 * `req.user.orgId` so operators can inspect and replay DLQ jobs cleanly.
 */
router.post('/test-poison', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const input = testPoisonSchema.parse(req.body || {});
  const syntheticOriginalId = `poison-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();

  const dlqJob = await dlqQueue.add(
    'dead-letter-alert',
    {
      originalJobId: syntheticOriginalId,
      queue: 'ingest-alerts',
      data: {
        orgId: req.user.orgId,
        apiKeyId: null,
        idempotencyKey: null,
        service: input.service,
        severity: input.severity,
        message: input.message,
        stackTrace:
          'Error: Simulated downstream timeout after retries\n' +
          '    at Pool.connect (node_modules/pg-pool/index.js:45:11)\n' +
          '    at async processPayment (src/services/payment.js:94:7)',
        metadata: {
          source: 'dlq-test-poison',
          simulatedBy: req.user.email,
        },
        receivedAt: nowIso,
      },
      failedReason: input.failedReason,
      stacktrace: [
        'Error: Simulated transient PostgreSQL lock wait timeout',
        '    at processAlertJob (worker/src/processors/alert.processor.js)',
      ],
      attemptsMade: 3,
      failedAt: nowIso,
    },
    {
      removeOnComplete: { count: 200 },
      removeOnFail: { count: 500 },
    }
  );

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'DLQ_TEST_POISON_INJECTED', 'DLQ_JOB', NULL, $3::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      JSON.stringify({
        dlqJobId: String(dlqJob.id),
        originalJobId: syntheticOriginalId,
        service: input.service,
      }),
    ]
  );

  return res.status(201).json({
    success: true,
    message: 'Synthetic poison job added to dead-letter-alerts',
    job: formatDlqJob(dlqJob, 'waiting'),
  });
});

/**
 * POST /api/v1/dlq/:jobId/replay (ADMIN or RESPONDER)
 * Fetches a poisoned job from `dead-letter-alerts`, merges optional `overrideData`
 * repairs, pushes it back onto `ingest-alerts` with a fresh deterministic jobId,
 * removes the old DLQ entry, and writes an audit record.
 */
router.post('/:jobId/replay', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const { overrideData } = replayBodySchema.parse(req.body || {});
  const job = await dlqQueue.getJob(req.params.jobId);

  if (!job || !canAccessDlqJob(job, req.user)) {
    throw new AppError(404, 'DLQ job not found', 'NOT_FOUND');
  }

  const basePayload =
    job.data?.data && typeof job.data.data === 'object' ? job.data.data : {};

  // Merge optional JSON field repairs from the operator, while pinning `orgId`
  // to the authenticated tenant so replay can never cross organization boundaries.
  const replayedPayload = {
    ...basePayload,
    ...(overrideData || {}),
    orgId: req.user.orgId,
    receivedAt: basePayload.receivedAt || new Date().toISOString(),
  };

  if (
    typeof replayedPayload.service !== 'string' ||
    !replayedPayload.service.trim() ||
    typeof replayedPayload.message !== 'string' ||
    !replayedPayload.message.trim()
  ) {
    throw new AppError(
      400,
      'Cannot replay job: payload must contain non-empty "service" and "message" strings (supply overrideData to repair).',
      'INVALID_REPLAY_PAYLOAD'
    );
  }

  const priority =
    SEVERITY_PRIORITY[replayedPayload.severity] ?? SEVERITY_PRIORITY.WARNING;
  const replayJobId = `replay-${Date.now()}-${String(job.id)}`;

  const enqueuedJob = await ingestQueue.add('process-alert', replayedPayload, {
    jobId: replayJobId,
    priority,
  });

  // Only remove the DLQ entry after BullMQ confirms the replay job was persisted.
  await job.remove();

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'DLQ_JOB_REPLAYED', 'DLQ_JOB', NULL, $3::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      JSON.stringify({
        dlqJobId: String(job.id),
        originalJobId: job.data?.originalJobId || null,
        replayedJobId: String(enqueuedJob.id),
        service: replayedPayload.service,
        hadOverrideData: Boolean(overrideData && Object.keys(overrideData).length > 0),
      }),
    ]
  );

  return res.status(200).json({
    success: true,
    message: 'DLQ job replayed back into ingest-alerts queue',
    removedDlqJobId: String(job.id),
    replayedJobId: String(enqueuedJob.id),
  });
});

/**
 * DELETE /api/v1/dlq/:jobId (ADMIN only)
 * Permanently purges an unrecoverable job from `dead-letter-alerts` and records
 * `DLQ_JOB_PURGED` in `audit_logs`.
 */
router.delete('/:jobId', requireRole('ADMIN'), async (req, res) => {
  const job = await dlqQueue.getJob(req.params.jobId);

  if (!job || !canAccessDlqJob(job, req.user)) {
    throw new AppError(404, 'DLQ job not found', 'NOT_FOUND');
  }

  await job.remove();

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'DLQ_JOB_PURGED', 'DLQ_JOB', NULL, $3::jsonb);`,
    [
      req.user.orgId,
      req.user.userId,
      JSON.stringify({
        dlqJobId: String(job.id),
        originalJobId: job.data?.originalJobId || null,
        service: job.data?.data?.service || null,
      }),
    ]
  );

  return res.status(200).json({
    success: true,
    message: 'DLQ job permanently purged',
    purgedJobId: String(job.id),
  });
});

export default router;
