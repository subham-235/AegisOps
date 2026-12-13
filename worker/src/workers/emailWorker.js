import { Worker } from 'bullmq';
import { query } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { BULLMQ_PREFIX, EMAIL_QUEUE_NAME } from '../queues/emailQueue.js';
import { sendIncidentEmail } from '../services/emailNotifier.js';
import { logger } from '../utils/logger.js';

const EMAIL_LOCK_TTL_SECONDS = 3_600;

/**
 * Processes `notify-email` jobs with an atomic Redis deduplication lock
 * (`SET aegisops:email-lock:<incidentId>:<eventType> 1 EX 3600 NX`) so concurrent
 * workers or storm bursts never spam ADMIN/RESPONDER teammates twice for the same event.
 */
export async function processEmailJob(job) {
  const {
    orgId,
    incidentId,
    eventType = 'INCIDENT_OPENED',
    initialMessage = '',
  } = job?.data || {};

  if (!orgId || !incidentId) {
    return { skipped: true, reason: 'MISSING_ORG_OR_INCIDENT_ID' };
  }

  const lockKey = prefixKey(`email-lock:${incidentId}:${eventType}`);
  const acquired = await redis.set(
    lockKey,
    '1',
    'EX',
    EMAIL_LOCK_TTL_SECONDS,
    'NX'
  );

  if (!acquired) {
    logger.info('worker:email', 'Skipped duplicate email notification (Redis lock held)', {
      incidentId,
      eventType,
      lockKey,
    });
    return { skipped: true, reason: 'DEDUPLICATED_LOCK', incidentId, eventType };
  }

  try {
    const [incidentRes, recipientsRes] = await Promise.all([
      query(
        `SELECT
           i.id,
           i.org_id,
           i.title,
           i.severity,
           i.status,
           i.ai_diagnosis,
           i.created_at,
           s.name AS service_name,
           a.message AS latest_message
         FROM incidents i
         INNER JOIN services s ON s.id = i.service_id
         LEFT JOIN LATERAL (
           SELECT message
           FROM alerts
           WHERE incident_id = i.id
           ORDER BY created_at DESC
           LIMIT 1
         ) a ON TRUE
         WHERE i.id = $1 AND i.org_id = $2
         LIMIT 1;`,
        [incidentId, orgId]
      ),
      // Strictly target ADMIN and RESPONDER teammates who opted in; exclude VIEWER accounts.
      query(
        `SELECT id, name, email, role
         FROM users
         WHERE org_id = $1
           AND role IN ('ADMIN', 'RESPONDER')
           AND email_notifications_enabled = TRUE
         ORDER BY created_at ASC;`,
        [orgId]
      ),
    ]);

    const incident = incidentRes.rows[0];
    if (!incident) {
      return { skipped: true, reason: 'INCIDENT_NOT_FOUND', incidentId };
    }

    const recipients = recipientsRes.rows;
    if (recipients.length === 0) {
      logger.info('worker:email', 'No eligible ADMIN/RESPONDER email recipients found', {
        orgId,
        incidentId,
        eventType,
      });
      return { skipped: true, reason: 'NO_ELIGIBLE_RECIPIENTS', incidentId };
    }

    const result = await sendIncidentEmail({
      eventType,
      recipients,
      incident,
      serviceName: incident.service_name,
      initialMessage: initialMessage || incident.latest_message,
      aiDiagnosis: incident.ai_diagnosis,
      timestampIso: incident.created_at
        ? new Date(incident.created_at).toISOString()
        : new Date().toISOString(),
    });

    return {
      incidentId,
      eventType,
      ...result,
    };
  } catch (err) {
    // Release the lock on delivery error so BullMQ retry attempts can re-try sending.
    await redis.del(lockKey).catch(() => {});
    throw err;
  }
}

export function createEmailWorker() {
  const emailWorker = new Worker(EMAIL_QUEUE_NAME, processEmailJob, {
    connection: redis,
    prefix: BULLMQ_PREFIX,
    concurrency: 2,
  });

  emailWorker.on('ready', () => {
    logger.info('worker:email', 'BullMQ email notification worker ready and listening', {
      queue: EMAIL_QUEUE_NAME,
      prefix: BULLMQ_PREFIX,
      concurrency: 2,
    });
  });

  emailWorker.on('completed', (job, result) => {
    logger.info('worker:email', 'Email job finished', {
      jobId: job.id,
      incidentId: result?.incidentId,
      eventType: result?.eventType,
      sent: result?.sent,
      dryRun: result?.dryRun,
      skipped: result?.skipped,
      recipientCount: result?.recipientCount,
    });
  });

  emailWorker.on('failed', (job, err) => {
    logger.warn('worker:email', 'Email job failed', {
      jobId: job?.id,
      incidentId: job?.data?.incidentId,
      message: err.message,
    });
  });

  emailWorker.on('error', (err) => {
    logger.error('worker:email', 'Email worker error', { message: err.message });
  });

  return emailWorker;
}
