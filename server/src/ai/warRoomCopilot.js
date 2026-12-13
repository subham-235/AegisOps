import { ChatGroq } from '@langchain/groq';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';

import { env, hasGroqApiKey } from '../config/env.js';
import { query } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { emitToOrg } from '../realtime/socket.js';
import { logger } from '../utils/logger.js';
import { hybridSearchRunbooks } from './hybridSearch.js';

const REALTIME_EVENTS_CHANNEL = prefixKey('realtime:events');
const FALLBACK_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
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

async function publishRealtime(eventName, payload) {
  try {
    await redis.publish(REALTIME_EVENTS_CHANNEL, JSON.stringify(payload));
  } catch (err) {
    logger.warn('ai:copilot', 'Redis Pub/Sub publish failed; falling back to local emit', {
      eventName,
      message: err.message,
    });
    emitToOrg(payload.orgId, eventName, payload);
  }
}

export async function publishCopilotStatus({ orgId, incidentId, status, label }) {
  return publishRealtime('AI_COPILOT_STATUS', {
    event: 'AI_COPILOT_STATUS',
    orgId,
    incidentId,
    status,
    label,
    timestamp: new Date().toISOString(),
  });
}

export function cleanCopilotMarkdown(text) {
  if (!text) return '';
  return String(text)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:b|strong)>/gi, '**')
    .replace(/<\/?(?:i|em)>/gi, '_')
    .replace(/<\/?code>/gi, '`')
    .replace(/<\/?(?:p|div|span)[^>]*>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function buildSystemPrompt() {
  return [
    'You are Aegis AI, an expert SRE War Room Copilot rendered inside a narrow sidebar chat pane.',
    '',
    'Strict Formatting Rules:',
    '- NEVER output Markdown tables (`| ... |`) or raw HTML tags (`<br>`, `<b>`, `<div>`, etc.).',
    '- Keep replies concise, scannable, and structured with short standalone bold section titles (e.g., `**Root Cause**`, `**Recommended Fix**`, `**Supporting Evidence**`).',
    '- Use clean bullet points (`- `) with 1-2 lines per bullet maximum.',
    '- Wrap service names, versions, config keys, and error classes in inline backticks (e.g. `payment-service`, `v2.18.4-hotfix`, `max_client_conn`).',
    '- Use fenced code blocks (```bash or ```sql) ONLY for runnable CLI/SQL remediation steps.',
    '',
    'Strict Grounding Rules:',
    '1. Ground every technical procedure, command, or rollback instruction in the provided Hybrid RAG Runbook/Postmortem excerpts and live incident telemetry (alerts, deployments, AI diagnosis, and chat history).',
    '2. Cite exact retrieved runbook/postmortem titles naturally when referencing them.',
    '3. If the organization runbooks and live telemetry do NOT contain a specific command, config flag, or detail, explicitly state that the runbooks do not cover it instead of inventing details.',
    '4. Use prior War Room messages to understand conversational follow-ups seamlessly.',
  ].join('\n');
}

async function invokeCopilotWithFallback(messages) {
  const preferred = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  const candidates = [
    preferred,
    ...FALLBACK_GROQ_MODELS.filter((candidate) => candidate !== preferred),
  ];

  let lastErr;
  for (let i = 0; i < candidates.length; i += 1) {
    const model = candidates[i];
    const chat = new ChatGroq({
      apiKey: env.GROQ_API_KEY,
      model,
      temperature: 0.2,
    });

    try {
      const reply = await chat.invoke(messages);
      return {
        text: extractMessageText(reply?.content).trim(),
        usedModel: model,
      };
    } catch (err) {
      lastErr = err;
      const canSpillover = isModelUnavailableError(err) || isRateLimitError(err);
      if (!canSpillover || i === candidates.length - 1) {
        throw err;
      }
      logger.warn('ai:copilot', 'Groq model unavailable/rate-limited; trying fallback', {
        previousModel: model,
        nextModel: candidates[i + 1],
      });
    }
  }

  throw lastErr;
}

/**
 * Answers an ad-hoc War Room question (`@aegis` / Ask Aegis AI) grounded in:
 *   - Live incident metadata, ai_diagnosis, last 5 alerts, last 3 service deployments,
 *     and last 8 War Room messages
 *   - Hybrid RAG retrieval (`tsvector` + `pgvector` RRF) over runbooks & postmortems
 * Persists the `AI_AGENT` response with source citations in `war_room_messages` and
 * broadcasts it across all API instances via Redis Pub/Sub (`aegisops:realtime:events`).
 */
export async function answerWarRoomQuestion({
  orgId,
  incidentId,
  question,
  askedByName = 'Engineer',
}) {
  const startMs = Date.now();
  const cleanedQuestion = String(question || '').trim();
  if (!cleanedQuestion) {
    return null;
  }

  try {
    if (!hasGroqApiKey()) {
      throw new Error(
        'GROQ_API_KEY is not configured in server/.env. Add a valid key to use @aegis Q&A.'
      );
    }

    // Step 1: Load live incident context in parallel parameterized PostgreSQL queries
    const [incRes, alertsRes, historyRes] = await Promise.all([
      query(
        `SELECT
           i.id,
           i.org_id,
           i.service_id,
           i.title,
           i.severity,
           i.status,
           i.alert_count,
           i.ai_diagnosis,
           s.name AS service_name
         FROM incidents i
         INNER JOIN services s ON s.id = i.service_id
         WHERE i.id = $1 AND i.org_id = $2
         LIMIT 1;`,
        [incidentId, orgId]
      ),
      query(
        `SELECT severity, message, stack_trace, created_at
         FROM alerts
         WHERE incident_id = $1 AND org_id = $2
         ORDER BY created_at DESC
         LIMIT 5;`,
        [incidentId, orgId]
      ),
      query(
        `SELECT
           m.sender_type,
           m.content,
           m.created_at,
           u.name AS author_name,
           u.role AS author_role
         FROM war_room_messages m
         LEFT JOIN users u ON u.id = m.user_id
         WHERE m.incident_id = $1
         ORDER BY m.created_at DESC
         LIMIT 8;`,
        [incidentId]
      ),
    ]);

    const incident = incRes.rows[0];
    if (!incident) {
      await publishCopilotStatus({
        orgId,
        incidentId,
        status: 'done',
        label: '',
      });
      return null;
    }

    const deploysRes = await query(
      `SELECT version_tag, commit_message, deployed_by, deployed_at
       FROM deployments
       WHERE org_id = $1 AND service_id = $2
       ORDER BY deployed_at DESC
       LIMIT 3;`,
      [orgId, incident.service_id]
    );

    // Step 2: Run Hybrid RAG search across runbooks & past postmortems
    let chunks = [];
    try {
      chunks = await hybridSearchRunbooks({
        orgId,
        queryText: cleanedQuestion,
        serviceId: incident.service_id,
        limit: 4,
        mode: 'hybrid',
      });
    } catch (ragErr) {
      logger.warn('ai:copilot', 'Hybrid RAG retrieval warning; continuing with telemetry context', {
        incidentId,
        message: ragErr.message,
      });
    }

    await publishCopilotStatus({
      orgId,
      incidentId,
      status: 'thinking',
      label:
        chunks.length > 0
          ? `Aegis AI found ${chunks.length} runbook/postmortem excerpt(s) — synthesizing answer...`
          : 'Aegis AI is analyzing live incident telemetry & deployments...',
    });

    // Step 3: Build grounded ChatGroq prompt with live telemetry + RAG excerpts + chat history
    const chronologicalHistory = [...historyRes.rows].reverse().map((m) => ({
      speaker:
        m.sender_type === 'AI_AGENT'
          ? 'Aegis AI'
          : m.sender_type === 'SYSTEM'
            ? 'System'
            : `${m.author_name || 'Engineer'} (${m.author_role || 'USER'})`,
      content: m.content.slice(0, 600),
      at: m.created_at,
    }));

    const ragSection =
      chunks.length > 0
        ? chunks
            .map(
              (c, idx) =>
                `[${idx + 1}] Title: "${c.sourceTitle}" (${c.sourceType}) | RRF: ${c.rrfScore} | Semantic: ${c.semanticSimilarity ?? 'n/a'}\n${c.content}`
            )
            .join('\n\n---\n\n')
        : 'No matching runbook or postmortem chunks found in the organization knowledge base.';

    const userPrompt = [
      `Question from ${askedByName}: ${cleanedQuestion}`,
      '',
      '=== LIVE INCIDENT CONTEXT ===',
      JSON.stringify(
        {
          title: incident.title,
          serviceName: incident.service_name,
          severity: incident.severity,
          status: incident.status,
          alertCount: incident.alert_count,
          aiDiagnosis: incident.ai_diagnosis || null,
          recentDeployments: deploysRes.rows,
          recentAlerts: alertsRes.rows.map((a) => ({
            severity: a.severity,
            message: a.message,
            stackSnippet: a.stack_trace ? a.stack_trace.slice(0, 400) : null,
            createdAt: a.created_at,
          })),
          recentWarRoomHistory: chronologicalHistory,
        },
        null,
        2
      ),
      '',
      '=== HYBRID RAG RUNBOOK & POSTMORTEM EXCERPTS ===',
      ragSection,
    ].join('\n');

    const { text, usedModel } = await invokeCopilotWithFallback([
      new SystemMessage(buildSystemPrompt()),
      new HumanMessage(userPrompt),
    ]);

    const sanitizedText = cleanCopilotMarkdown(text);
    const answerContent =
      sanitizedText ||
      'I reviewed the incident telemetry and runbooks, but could not generate a response. Please rephrase your question.';

    // Step 4: Persist AI_AGENT reply with structured RAG citations in metadata JSONB
    const citations = chunks.map((c) => ({
      title: c.sourceTitle,
      sourceType: c.sourceType,
      rrfScore: c.rrfScore,
      similarity: c.semanticSimilarity,
    }));

    const metadata = {
      copilot: true,
      model: usedModel,
      askedByName,
      citations,
      durationMs: Date.now() - startMs,
    };

    const insertRes = await query(
      `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content, metadata)
       VALUES ($1, NULL, 'AI_AGENT', $2, $3::jsonb)
       RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
      [incidentId, answerContent, JSON.stringify(metadata)]
    );

    const saved = insertRes.rows[0];
    const formattedMessage = {
      id: saved.id,
      incidentId: saved.incident_id,
      userId: saved.user_id,
      senderType: saved.sender_type,
      content: saved.content,
      metadata: saved.metadata,
      createdAt: saved.created_at,
      authorName: 'Aegis AI',
      authorEmail: null,
      authorRole: 'AI_AGENT',
      senderName: 'Aegis AI',
      senderRole: 'AI_AGENT',
    };

    await query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, NULL, 'WAR_ROOM_COPILOT_REPLIED', 'INCIDENT', $2, $3::jsonb);`,
      [
        orgId,
        incidentId,
        JSON.stringify({
          model: usedModel,
          citationCount: citations.length,
          durationMs: metadata.durationMs,
        }),
      ]
    ).catch(() => {});

    await publishRealtime('incident:message', {
      event: 'WAR_ROOM_MESSAGE',
      orgId,
      incidentId,
      message: formattedMessage,
      timestamp: new Date().toISOString(),
    });

    await publishCopilotStatus({
      orgId,
      incidentId,
      status: 'done',
      label: '',
    });

    return formattedMessage;
  } catch (err) {
    logger.error('ai:copilot', 'War Room RAG Copilot failed', {
      orgId,
      incidentId,
      message: err.message,
    });
    await publishCopilotStatus({
      orgId,
      incidentId,
      status: 'error',
      label: `Aegis AI could not complete that query: ${err.message}`,
    });
    return null;
  }
}
