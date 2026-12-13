import { ChatGroq } from '@langchain/groq';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { env, hasGroqApiKey } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { pubRedis, REALTIME_EVENTS_CHANNEL } from '../db/redis.js';
import { chunkMarkdownText } from '../utils/chunker.js';
import { logger } from '../utils/logger.js';
import { generateEmbedding, toPgVector } from './embeddings.js';

const FALLBACK_GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];

function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('\n');
  }
  return String(content || '');
}

function isModelUnavailableError(err) {
  const msg = String(err?.message || '');
  return (
    err?.status === 404 ||
    /model_not_found|does not exist or you do not have access/i.test(msg)
  );
}

function isRateLimitError(err) {
  const msg = String(err?.message || '');
  return (
    err?.status === 429 ||
    /rate_limit_exceeded|tokens per minute|rate limit reached/i.test(msg)
  );
}

async function generatePostmortemMarkdown(messages, llmOverride) {
  if (llmOverride) {
    const reply = await llmOverride.invoke(messages);
    return {
      markdown: extractMessageText(reply?.content).trim(),
      modelUsed: env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    };
  }

  if (!hasGroqApiKey()) {
    throw new Error(
      'GROQ_API_KEY is not configured. Add a valid key to worker/.env to generate postmortems.'
    );
  }

  const preferred = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const candidates = [
    preferred,
    ...FALLBACK_GROQ_MODELS.filter((m) => m !== preferred),
  ];

  let lastErr;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    try {
      const chat = new ChatGroq({
        apiKey: env.GROQ_API_KEY,
        model,
        temperature: 0.2,
      });
      const reply = await chat.invoke(messages);
      return {
        markdown: extractMessageText(reply?.content).trim(),
        modelUsed: model,
      };
    } catch (err) {
      lastErr = err;
      const canSpillover = isModelUnavailableError(err) || isRateLimitError(err);
      if (!canSpillover || i === candidates.length - 1) {
        throw err;
      }
      logger.warn('ai:postmortem', 'Groq model unavailable or rate-limited; trying fallback', {
        previousModel: model,
        nextModel: candidates[i + 1],
        reason: isRateLimitError(err) ? 'rate_limit_429' : 'model_not_found_404',
      });
    }
  }

  throw lastErr;
}

async function loadPostmortemContext(incidentId, orgId) {
  const incRes = await query(
    `SELECT
       i.*,
       s.name AS service_name
     FROM incidents i
     INNER JOIN services s ON i.service_id = s.id
     WHERE i.id = $1 AND i.org_id = $2
     LIMIT 1;`,
    [incidentId, orgId]
  );
  const incident = incRes.rows[0];
  if (!incident) return null;

  const [actionsRes, messagesRes] = await Promise.all([
    query(
      `SELECT
         a.action_type,
         a.target,
         a.reason,
         a.status,
         a.payload,
         a.created_at,
         a.executed_at,
         u.name AS approved_by_name
       FROM agent_actions a
       LEFT JOIN users u ON a.approved_by = u.id
       WHERE a.incident_id = $1
       ORDER BY a.created_at ASC;`,
      [incidentId]
    ),
    query(
      `SELECT
         m.sender_type,
         m.content,
         m.created_at,
         u.name AS author_name
       FROM war_room_messages m
       LEFT JOIN users u ON m.user_id = u.id
       WHERE m.incident_id = $1
       ORDER BY m.created_at ASC
       LIMIT 40;`,
      [incidentId]
    ),
  ]);

  return {
    incident,
    actions: actionsRes.rows,
    messages: messagesRes.rows,
  };
}

function buildPostmortemSourceTitle(incident) {
  const cleanTitle = String(incident.title || 'Incident')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);
  return `Postmortem: ${cleanTitle} [${incident.id.slice(0, 8)}]`;
}

/**
 * Generates a structured blameless SRE Postmortem Markdown report via LangChain
 * ChatGroq, persists `incidents.postmortem_md`, and closes the RAG feedback loop
 * by embedding chunks into `runbook_chunks` (`source_type = 'POSTMORTEM'`).
 */
export async function runPostmortemGenerator(input, options = {}) {
  const payload = input?.data && typeof input.data === 'object' ? input.data : input;
  const incidentId = payload?.incidentId;
  const orgId = payload?.orgId;

  if (!incidentId || !orgId) {
    throw new Error('ai-postmortem job requires incidentId and orgId');
  }

  const startMs = Date.now();
  const ctx = await loadPostmortemContext(incidentId, orgId);
  if (!ctx) {
    logger.warn('ai:postmortem', 'Incident not found; skipping postmortem', {
      incidentId,
      orgId,
    });
    return { skipped: true, reason: 'NOT_FOUND', incidentId };
  }

  const { incident, actions, messages } = ctx;

  const systemPrompt = [
    'You are an experienced Site Reliability Engineer writing a concise, blameless incident postmortem in clean Markdown.',
    'Focus exclusively on facts observed in the incident data, AI diagnosis, HITL actions, and War Room timeline.',
    'Use these exact 5 level-2 Markdown headings:',
    '## Executive Summary',
    '## Impact & Timeline',
    '## Root Cause Analysis',
    '## Mitigation & Human-in-the-Loop Resolution',
    '## Preventive Action Items',
    'Include relevant exact error signatures, service names, and remediation actions so future Hybrid RAG searches surface this postmortem accurately.',
  ].join('\n');

  const promptPayload = {
    incident: {
      id: incident.id,
      title: incident.title,
      serviceName: incident.service_name,
      severity: incident.severity,
      status: incident.status,
      alertCount: incident.alert_count,
      normalizedSignature: incident.normalized_signature,
      createdAt: incident.created_at,
      resolvedAt: incident.resolved_at,
    },
    aiDiagnosis: incident.ai_diagnosis || null,
    humanInTheLoopActions: actions.map((a) => ({
      actionType: a.action_type,
      target: a.target,
      reason: a.reason,
      status: a.status,
      approvedBy: a.approved_by_name,
      executedAt: a.executed_at,
      executionReceipt: a.payload?.executionReceipt || null,
    })),
    warRoomTimeline: messages.map((m) => ({
      at: m.created_at,
      sender: m.author_name || m.sender_type,
      content: m.content,
    })),
  };

  const { markdown: postmortemMd, modelUsed } = await generatePostmortemMarkdown(
    [
      new SystemMessage(systemPrompt),
      new HumanMessage(JSON.stringify(promptPayload, null, 2)),
    ],
    options?.llm || null
  );

  if (!postmortemMd) {
    throw new Error('LLM returned an empty postmortem document');
  }

  // Chunk and compute 384d ONNX vectors BEFORE opening PostgreSQL transaction.
  const chunks = chunkMarkdownText(postmortemMd, { maxChunkSize: 600, overlap: 100 });
  const embeddedChunks = [];
  for (const chunkText of chunks) {
    const vector = await generateEmbedding(chunkText);
    embeddedChunks.push({
      content: chunkText,
      vectorLiteral: toPgVector(vector),
    });
  }

  const sourceTitle = buildPostmortemSourceTitle(incident);

  const saved = await withTransaction(async (client) => {
    const incUpdateRes = await client.query(
      `UPDATE incidents
       SET postmortem_md = $1,
           version       = version + 1,
           updated_at    = NOW()
       WHERE id = $2 AND org_id = $3
       RETURNING id, org_id, service_id, title, status, severity, alert_count, version, postmortem_md, updated_at;`,
      [postmortemMd, incident.id, incident.org_id]
    );
    const updatedInc = incUpdateRes.rows[0];

    // Replace previous POSTMORTEM chunks for this incident so regeneration is idempotent.
    await client.query(
      `DELETE FROM runbook_chunks
       WHERE org_id = $1
         AND source_type = 'POSTMORTEM'
         AND source_title = $2;`,
      [incident.org_id, sourceTitle]
    );

    if (embeddedChunks.length > 0) {
      const values = [];
      const placeholders = embeddedChunks.map((chunk, idx) => {
        const offset = idx * 5;
        values.push(
          incident.org_id,
          incident.service_id,
          sourceTitle,
          chunk.content,
          chunk.vectorLiteral
        );
        return `($${offset + 1}, $${offset + 2}, $${offset + 3}, 'POSTMORTEM', $${offset + 4}, $${offset + 5}::vector)`;
      });

      await client.query(
        `INSERT INTO runbook_chunks (org_id, service_id, source_title, source_type, content, embedding)
         VALUES ${placeholders.join(', ')};`,
        values
      );
    }

    const msgRes = await client.query(
      `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content, metadata)
       VALUES ($1, NULL, 'AI_AGENT', $2, $3::jsonb)
       RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
      [
        incident.id,
        '📄 Automated SRE Postmortem generated and indexed into Hybrid RAG Knowledge Base.',
        JSON.stringify({
          sourceTitle,
          chunkCount: embeddedChunks.length,
          model: modelUsed,
        }),
      ]
    );

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, NULL, 'POSTMORTEM_GENERATED', 'INCIDENT', $2, $3::jsonb);`,
      [
        incident.org_id,
        incident.id,
        JSON.stringify({
          sourceTitle,
          chunkCount: embeddedChunks.length,
          model: modelUsed,
          durationMs: Date.now() - startMs,
        }),
      ]
    );

    return {
      incident: updatedInc,
      message: {
        id: msgRes.rows[0].id,
        incidentId: msgRes.rows[0].incident_id,
        userId: null,
        senderType: msgRes.rows[0].sender_type,
        content: msgRes.rows[0].content,
        metadata: msgRes.rows[0].metadata,
        createdAt: msgRes.rows[0].created_at,
        authorName: null,
        authorEmail: null,
        authorRole: null,
      },
    };
  });

  const nowIso = new Date().toISOString();

  await Promise.all([
    pubRedis
      .publish(
        REALTIME_EVENTS_CHANNEL,
        JSON.stringify({
          event: 'INCIDENT_UPDATED',
          orgId: incident.org_id,
          incidentId: saved.incident.id,
          serviceId: saved.incident.service_id,
          serviceName: incident.service_name,
          status: saved.incident.status,
          alertCount: saved.incident.alert_count,
          severity: saved.incident.severity,
          title: saved.incident.title,
          version: saved.incident.version,
          postmortemMd: saved.incident.postmortem_md,
          updatedAt: saved.incident.updated_at,
          timestamp: nowIso,
        })
      )
      .catch(() => {}),
    pubRedis
      .publish(
        REALTIME_EVENTS_CHANNEL,
        JSON.stringify({
          event: 'WAR_ROOM_MESSAGE',
          orgId: incident.org_id,
          incidentId: saved.incident.id,
          message: saved.message,
          timestamp: nowIso,
        })
      )
      .catch(() => {}),
    pubRedis
      .publish(
        REALTIME_EVENTS_CHANNEL,
        JSON.stringify({
          event: 'POSTMORTEM_READY',
          orgId: incident.org_id,
          incidentId: saved.incident.id,
          postmortemMd: saved.incident.postmortem_md,
          sourceTitle,
          chunkCount: embeddedChunks.length,
          version: saved.incident.version,
          timestamp: nowIso,
        })
      )
      .catch(() => {}),
  ]);

  return {
    incidentId: saved.incident.id,
    sourceTitle,
    chunkCount: embeddedChunks.length,
    model: modelUsed,
    durationMs: Date.now() - startMs,
  };
}
