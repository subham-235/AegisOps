import {
  buildAlertEmbeddingText,
  generateEmbedding,
  toPgVector,
} from '../ai/embeddings.js';
import { hasGroqApiKey } from '../config/env.js';
import { withTransaction } from '../db/pool.js';
import { pubRedis, REALTIME_EVENTS_CHANNEL } from '../db/redis.js';
import { enqueueAiTriageJob } from '../queues/aiTriage.queue.js';
import { enqueueEmailNotification } from '../queues/emailQueue.js';
import { logger } from '../utils/logger.js';
import { normalizeAlertSignature } from '../utils/normalizer.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const VALID_SEVERITIES = new Set(['CRITICAL', 'WARNING', 'INFO']);

// Empirically calibrated for `Xenova/all-MiniLM-L6-v2` cosine similarity:
// paraphrased DB pool exhaustion errors score ~0.51-0.62, while unrelated
// classes (e.g. Stripe HMAC, Redis, JSON syntax, OOM) stay <= 0.44.
const parsedThreshold = Number(process.env.SEMANTIC_SIMILARITY_THRESHOLD);
const SEMANTIC_SIMILARITY_THRESHOLD =
  Number.isFinite(parsedThreshold) && parsedThreshold > 0 && parsedThreshold <= 1
    ? parsedThreshold
    : 0.46;

async function findExistingIdempotentAlert(client, orgId, idempotencyKey) {
  if (!idempotencyKey) return null;
  const res = await client.query(
    `SELECT id, incident_id
     FROM alerts
     WHERE org_id = $1 AND idempotency_key = $2
     LIMIT 1;`,
    [orgId, idempotencyKey]
  );
  return res.rowCount > 0 ? res.rows[0] : null;
}

async function findOrCreateService(client, orgId, serviceName) {
  // Auto-register unknown services so first production crashes from new
  // microservices are captured instead of being dropped.
  const existing = await client.query(
    `SELECT id, name
     FROM services
     WHERE org_id = $1 AND LOWER(name) = LOWER($2)
     LIMIT 1;`,
    [orgId, serviceName]
  );
  if (existing.rowCount > 0) return existing.rows[0];

  // ON CONFLICT DO NOTHING prevents concurrent workers from failing with 23505.
  const inserted = await client.query(
    `INSERT INTO services (org_id, name, description)
     VALUES ($1, $2, 'Auto-registered from incoming telemetry')
     ON CONFLICT (org_id, name) DO NOTHING
     RETURNING id, name;`,
    [orgId, serviceName]
  );
  if (inserted.rowCount > 0) return inserted.rows[0];

  const reload = await client.query(
    `SELECT id, name
     FROM services
     WHERE org_id = $1 AND LOWER(name) = LOWER($2)
     LIMIT 1;`,
    [orgId, serviceName]
  );
  return reload.rows[0];
}

async function findExactActiveIncident(client, orgId, serviceId, normalizedSignature) {
  // Advisory transaction lock serializes concurrent workers with the exact same
  // signature even before any incident row exists (`FOR UPDATE` alone cannot lock 0 rows).
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2));`,
    [`${orgId}:${serviceId}`, normalizedSignature]
  );

  const res = await client.query(
    `SELECT id, status, severity, alert_count, version, title
     FROM incidents
     WHERE org_id = $1
       AND service_id = $2
       AND normalized_signature = $3
       AND status != 'RESOLVED'
       AND updated_at > NOW() - INTERVAL '30 minutes'
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE;`,
    [orgId, serviceId, normalizedSignature]
  );
  return res.rowCount > 0 ? res.rows[0] : null;
}

async function findSemanticActiveIncident(client, orgId, serviceId, vectorLiteral) {
  // Cosine distance `<=>` returns `1 - cosine_similarity` for unit-normalized vectors,
  // so `1 - (embedding <=> $3::vector)` converts distance back into similarity [0..1].
  const res = await client.query(
    `SELECT id, title, status, severity, alert_count, version,
            1 - (embedding <=> $3::vector) AS similarity
     FROM incidents
     WHERE org_id = $1
       AND service_id = $2
       AND status != 'RESOLVED'
       AND embedding IS NOT NULL
       AND updated_at > NOW() - INTERVAL '30 minutes'
     ORDER BY embedding <=> $3::vector ASC
     LIMIT 1
     FOR UPDATE;`,
    [orgId, serviceId, vectorLiteral]
  );
  return res.rowCount > 0 ? res.rows[0] : null;
}

async function mergeAlertIntoIncident(client, incidentId, severity) {
  const res = await client.query(
    `UPDATE incidents
     SET alert_count = alert_count + 1,
         severity    = CASE
                         WHEN $1::text = 'CRITICAL' THEN 'CRITICAL'
                         WHEN $1::text = 'WARNING' AND severity = 'INFO' THEN 'WARNING'
                         ELSE severity
                       END,
         version     = version + 1,
         updated_at  = NOW()
     WHERE id = $2
     RETURNING id, org_id, service_id, title, status, severity, alert_count, version;`,
    [severity, incidentId]
  );
  return res.rows[0];
}

async function openNewIncident(
  client,
  { orgId, serviceRow, incidentTitle, normalizedSignature, severity, vectorLiteral }
) {
  const insertedIncRes = await client.query(
    `INSERT INTO incidents (
       org_id,
       service_id,
       title,
       normalized_signature,
       status,
       severity,
       alert_count,
       embedding
     )
     VALUES ($1, $2, $3, $4, 'OPEN', $5, 1, $6::vector)
     RETURNING id, org_id, service_id, title, status, severity, alert_count, version;`,
    [orgId, serviceRow.id, incidentTitle, normalizedSignature, severity, vectorLiteral]
  );
  const incidentRow = insertedIncRes.rows[0];

  await client.query(
    `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content)
     VALUES ($1, NULL, 'SYSTEM', $2);`,
    [
      incidentRow.id,
      `Incident automatically opened after detecting crash in ${serviceRow.name}`,
    ]
  );

  await client.query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, NULL, 'INCIDENT_AUTO_OPENED', 'INCIDENT', $2, $3::jsonb);`,
    [
      orgId,
      incidentRow.id,
      JSON.stringify({
        serviceId: serviceRow.id,
        serviceName: serviceRow.name,
        normalizedSignature,
        severity: incidentRow.severity,
      }),
    ]
  );

  return incidentRow;
}

async function recordAlertAndFormatResult(
  client,
  {
    orgId,
    serviceRow,
    incidentRow,
    isNewIncident,
    matchedVia,
    similarity,
    idempotencyKey,
    severity,
    message,
    stackTrace,
    metadata,
  }
) {
  const enrichedMetadata = {
    ...metadata,
    matchedVia,
    ...(similarity !== null ? { similarity } : {}),
  };

  const alertInsertRes = await client.query(
    `INSERT INTO alerts (
       org_id,
       service_id,
       incident_id,
       idempotency_key,
       severity,
       message,
       stack_trace,
       metadata
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     RETURNING id, service_id, severity, message, stack_trace, metadata, created_at;`,
    [
      orgId,
      serviceRow.id,
      incidentRow.id,
      idempotencyKey,
      severity,
      message,
      stackTrace,
      JSON.stringify(enrichedMetadata),
    ]
  );
  const alertRow = alertInsertRes.rows[0];

  return {
    deduplicated: false,
    isNewIncident,
    matchedVia,
    similarity,
    alertId: alertRow.id,
    latestAlert: {
      id: alertRow.id,
      serviceId: alertRow.service_id,
      severity: alertRow.severity,
      message: alertRow.message,
      stackTrace: alertRow.stack_trace,
      metadata: alertRow.metadata,
      createdAt: alertRow.created_at,
    },
    orgId,
    incidentId: incidentRow.id,
    serviceId: serviceRow.id,
    serviceName: serviceRow.name,
    status: incidentRow.status,
    alertCount: incidentRow.alert_count,
    severity: incidentRow.severity,
    title: incidentRow.title,
    version: incidentRow.version,
  };
}

/**
 * Processes a single alert job from the `ingest-alerts` BullMQ queue using
 * two-stage deduplication:
 *   Stage 1 (`EXACT_SIGNATURE`): fast normalized SHA-256 lookup (0ms AI overhead)
 *   Stage 2 (`SEMANTIC_VECTOR`): local 384d embedding + pgvector cosine similarity
 * Runs all PostgreSQL writes atomically before publishing to Redis Pub/Sub.
 */
export async function processAlertJob(job) {
  const data = job?.data;
  if (!data || typeof data !== 'object') {
    throw new Error('Malformed alert job: missing job payload');
  }

  const orgId = typeof data.orgId === 'string' ? data.orgId.trim() : '';
  const serviceName = typeof data.service === 'string' ? data.service.trim() : '';
  const message = typeof data.message === 'string' ? data.message.trim() : '';
  const stackTrace = typeof data.stackTrace === 'string' ? data.stackTrace : null;
  const idempotencyKey =
    typeof data.idempotencyKey === 'string' && data.idempotencyKey.trim()
      ? data.idempotencyKey.trim()
      : null;
  const severity = VALID_SEVERITIES.has(data.severity) ? data.severity : 'WARNING';
  const metadata =
    data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
      ? data.metadata
      : {};

  if (!UUID_REGEX.test(orgId) || !serviceName || !message) {
    throw new Error(
      'Malformed alert job payload: orgId (UUID), service, and message are required'
    );
  }

  // Stage 1: Fast exact-signature lookup (0ms AI overhead).
  const stage1 = await withTransaction(async (client) => {
    const existingAlert = await findExistingIdempotentAlert(
      client,
      orgId,
      idempotencyKey
    );
    if (existingAlert) {
      return {
        phase: 'DONE',
        txResult: {
          deduplicated: true,
          alertId: existingAlert.id,
          incidentId: existingAlert.incident_id,
        },
      };
    }

    const serviceRow = await findOrCreateService(client, orgId, serviceName);
    const normalizedSignature = normalizeAlertSignature(
      serviceRow.name,
      message,
      stackTrace
    );
    const compactMessage = message.replace(/\s+/g, ' ').trim().slice(0, 120);
    const incidentTitle = `[${serviceRow.name}] ${compactMessage}`;

    const exactIncident = await findExactActiveIncident(
      client,
      orgId,
      serviceRow.id,
      normalizedSignature
    );
    if (!exactIncident) {
      return {
        phase: 'NEED_SEMANTIC',
        serviceRow,
        normalizedSignature,
        incidentTitle,
      };
    }

    const incidentRow = await mergeAlertIntoIncident(client, exactIncident.id, severity);
    const txResult = await recordAlertAndFormatResult(client, {
      orgId,
      serviceRow,
      incidentRow,
      isNewIncident: false,
      matchedVia: 'EXACT_SIGNATURE',
      similarity: null,
      idempotencyKey,
      severity,
      message,
      stackTrace,
      metadata,
    });

    return { phase: 'DONE', txResult };
  });

  let txResult;
  if (stage1.phase === 'DONE') {
    txResult = stage1.txResult;
  } else {
    // Run CPU-bound ONNX inference outside database locks so sibling jobs stay unblocked.
    const { serviceRow, normalizedSignature, incidentTitle } = stage1;
    const embeddingText = buildAlertEmbeddingText(serviceRow.name, message, stackTrace);
    const embeddingVector = await generateEmbedding(embeddingText);
    const vectorLiteral = toPgVector(embeddingVector);

    // Stage 2: Service-scoped semantic deduplication using pgvector `<=>` cosine distance.
    txResult = await withTransaction(async (client) => {
      const existingAlert = await findExistingIdempotentAlert(
        client,
        orgId,
        idempotencyKey
      );
      if (existingAlert) {
        return {
          deduplicated: true,
          alertId: existingAlert.id,
          incidentId: existingAlert.incident_id,
        };
      }

      // Differently worded errors produce different hashes, so acquire a service-scoped
      // advisory lock before comparing vectors or opening a new incident.
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1), hashtext('semantic-dedup'));`,
        [`${orgId}:${serviceRow.id}`]
      );

      // Re-check Stage 1 in case a sibling worker just opened this exact signature
      // while we were running local ONNX inference.
      const recheckedExact = await findExactActiveIncident(
        client,
        orgId,
        serviceRow.id,
        normalizedSignature
      );

      let incidentRow;
      let isNewIncident = false;
      let matchedVia;
      let similarity = null;

      if (recheckedExact) {
        incidentRow = await mergeAlertIntoIncident(client, recheckedExact.id, severity);
        matchedVia = 'EXACT_SIGNATURE';
      } else {
        const candidate = await findSemanticActiveIncident(
          client,
          orgId,
          serviceRow.id,
          vectorLiteral
        );
        const rawSimilarity = candidate ? Number(candidate.similarity) : 0;

        if (candidate && rawSimilarity >= SEMANTIC_SIMILARITY_THRESHOLD) {
          incidentRow = await mergeAlertIntoIncident(client, candidate.id, severity);
          matchedVia = 'SEMANTIC_VECTOR';
          similarity = Number(rawSimilarity.toFixed(3));
        } else {
          isNewIncident = true;
          matchedVia = 'NEW_INCIDENT';
          incidentRow = await openNewIncident(client, {
            orgId,
            serviceRow,
            incidentTitle,
            normalizedSignature,
            severity,
            vectorLiteral,
          });
        }
      }

      return recordAlertAndFormatResult(client, {
        orgId,
        serviceRow,
        incidentRow,
        isNewIncident,
        matchedVia,
        similarity,
        idempotencyKey,
        severity,
        message,
        stackTrace,
        metadata,
      });
    });
  }

  // Publish real-time event AFTER PostgreSQL COMMIT succeeds.
  // Publishing before COMMIT risks race conditions where a WebSocket client receives
  // INCIDENT_CREATED and queries the API before the transaction is visible (404).
  // On Day 07, Express + Socket.io will subscribe to `aegisops:realtime:events` and
  // broadcast live updates to connected dashboards across horizontal API replicas.
  if (!txResult.deduplicated) {
    const eventPayload = {
      event: txResult.isNewIncident ? 'INCIDENT_CREATED' : 'INCIDENT_UPDATED',
      matchedVia: txResult.matchedVia,
      ...(txResult.similarity !== null ? { similarity: txResult.similarity } : {}),
      orgId: txResult.orgId,
      incidentId: txResult.incidentId,
      serviceId: txResult.serviceId,
      serviceName: txResult.serviceName,
      status: txResult.status,
      alertCount: txResult.alertCount,
      severity: txResult.severity,
      title: txResult.title,
      version: txResult.version,
      latestAlert: txResult.latestAlert,
      timestamp: new Date().toISOString(),
    };

    try {
      await pubRedis.publish(REALTIME_EVENTS_CHANNEL, JSON.stringify(eventPayload));
    } catch (pubErr) {
      logger.warn('worker:pubsub', 'Failed to publish real-time incident event', {
        incidentId: txResult.incidentId,
        message: pubErr.message,
      });
    }

    // Automatically trigger autonomous AI triage for newly opened incidents
    // when GROQ_API_KEY is configured (deterministic jobId deduplicates bursts).
    if (txResult.isNewIncident && hasGroqApiKey()) {
      try {
        await enqueueAiTriageJob({
          incidentId: txResult.incidentId,
          orgId: txResult.orgId,
          forceRefresh: false,
        });
      } catch (queueErr) {
        logger.warn('worker:ai-triage', 'Failed to auto-enqueue AI triage job', {
          incidentId: txResult.incidentId,
          message: queueErr.message,
        });
      }
    }

    // Queue a single deduplicated email notification ONLY when a brand-new
    // incident opens (never on duplicate alert merges).
    if (txResult.isNewIncident) {
      try {
        await enqueueEmailNotification({
          orgId: txResult.orgId,
          incidentId: txResult.incidentId,
          eventType: 'INCIDENT_OPENED',
          initialMessage: txResult.latestAlert?.message,
        });
      } catch (emailQueueErr) {
        logger.warn('worker:email-q', 'Failed to enqueue incident email notification', {
          incidentId: txResult.incidentId,
          message: emailQueueErr.message,
        });
      }
    }
  }

  return txResult;
}
