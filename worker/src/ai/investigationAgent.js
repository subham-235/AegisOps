import { ChatGroq } from '@langchain/groq';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import { env, hasGroqApiKey } from '../config/env.js';
import { query, withTransaction } from '../db/pool.js';
import { pubRedis, REALTIME_EVENTS_CHANNEL } from '../db/redis.js';
import { enqueueEmailNotification } from '../queues/emailQueue.js';
import { logger } from '../utils/logger.js';
import {
  buildAlertEmbeddingText,
  generateEmbedding,
  toPgVector,
} from './embeddings.js';
import { findCachedDiagnosis } from './semanticCache.js';
import { createInvestigationTools } from './tools.js';

const MAX_REACT_STEPS = 5;
const FALLBACK_GROQ_MODELS = [
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3.8-27b',
];
const FINAL_SYNTHESIS_PROMPT =
  'All tool observations are complete. Do not call any tools. Return ONLY the final JSON diagnosis object now.';
const HITL_ACTION_TYPES = new Set([
  'RESTART_POOL',
  'ROLLBACK_DEPLOYMENT',
  'SCALE_WORKERS',
]);
const ALLOWED_ACTION_TYPES = new Set([
  'RESTART_POOL',
  'ROLLBACK_DEPLOYMENT',
  'SCALE_WORKERS',
  'MANUAL_INVESTIGATION',
]);

async function publishRealtimeEvent(payload) {
  try {
    await pubRedis.publish(REALTIME_EVENTS_CHANNEL, JSON.stringify(payload));
  } catch (err) {
    logger.warn('ai:agent', 'Failed to publish realtime AI event', {
      event: payload?.event,
      incidentId: payload?.incidentId,
      message: err.message,
    });
  }
}

function formatArgsPreview(args) {
  const entries = Object.entries(args || {});
  if (entries.length === 0) return '';
  return entries
    .map(([k, v]) => `${k}=${typeof v === 'string' ? `"${v.slice(0, 40)}"` : v}`)
    .join(', ');
}

function summarizeToolResult(toolName, result) {
  if (result?.error) return `Error: ${result.error}`;
  if (toolName === 'search_runbooks_and_postmortems') {
    const titles = (result?.results || []).map((r) => r.sourceTitle).slice(0, 2);
    return titles.length > 0
      ? `Matched ${result.count} chunk(s): ${titles.join(', ')}`
      : 'No matching runbook chunks found';
  }
  if (toolName === 'get_recent_deployments') {
    const latest = result?.deployments?.[0];
    return latest
      ? `Found ${result.count} recent deploy(s); latest ${latest.serviceName} ${latest.versionTag}`
      : `No deployments in last ${result?.minutesBack ?? 180}m`;
  }
  if (toolName === 'get_correlated_service_errors') {
    return `Inspected ${result?.count ?? 0} active/recent incident(s) across services`;
  }
  if (toolName === 'get_error_velocity') {
    return `15m total=${result?.total15mErrors ?? 0}, peak=${result?.peakPerMinute ?? 0}/min`;
  }
  return 'Completed tool check';
}

function clampConfidence(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 65;
  if (num > 0 && num <= 1) return Math.round(num * 100);
  return Math.max(0, Math.min(100, Math.round(num)));
}

function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .join('\n');
  }
  return String(content || '');
}

function parseDiagnosisResponse(rawContent, fallbackTitle) {
  const cleaned = String(rawContent || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed = null;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      rootCause:
        cleaned.slice(0, 500) ||
        `Automated investigation finished for "${fallbackTitle}", but response was not structured JSON.`,
      confidence: 55,
      affectedComponent: 'Unknown Component',
      evidenceSummary: cleaned.slice(0, 800) || 'No structured evidence summary returned.',
      recommendedAction:
        'Review recent service logs, deployments, and attached stack traces in the War Room.',
      proposedActionType: 'MANUAL_INVESTIGATION',
    };
  }

  const actionType = ALLOWED_ACTION_TYPES.has(parsed.proposedActionType)
    ? parsed.proposedActionType
    : 'MANUAL_INVESTIGATION';

  const evidenceSummary = Array.isArray(parsed.evidenceSummary)
    ? parsed.evidenceSummary.map((line) => `- ${line}`).join('\n')
    : String(parsed.evidenceSummary || 'Synthesized from tool telemetry.');

  return {
    rootCause: String(parsed.rootCause || 'Root cause requires manual verification.').trim(),
    confidence: clampConfidence(parsed.confidence),
    affectedComponent: String(parsed.affectedComponent || 'Service Runtime').trim(),
    evidenceSummary: evidenceSummary.trim(),
    recommendedAction: String(
      parsed.recommendedAction || 'Inspect recent deployments and database/dependency health.'
    ).trim(),
    proposedActionType: actionType,
  };
}

function buildSystemPrompt() {
  return [
    'You are AegisOps AI SRE Agent investigating a production incident.',
    'You have 4 read-only diagnostic tools:',
    '- search_runbooks_and_postmortems: Hybrid RAG search over team Markdown runbooks and past postmortems.',
    '- get_recent_deployments: Recent deployments across organization microservices.',
    '- get_correlated_service_errors: Active incidents across all services to detect cascading failures.',
    '- get_error_velocity: Redis 1-minute error spike telemetry for a service.',
    '',
    'Investigation rules:',
    '1. Always gather real evidence with tools (typically runbooks + recent deployments + error velocity or correlated errors) BEFORE concluding.',
    '2. Never invent deployment versions, error codes, or runbook steps you did not observe in tool outputs.',
    '3. Keep tool usage focused and concise (2-4 tool calls is ideal).',
    '4. IMPORTANT: When ready to conclude, reply directly as plain text with ONLY valid raw JSON (never wrap the JSON in a fake "json" tool call and never use markdown fences) matching this exact schema:',
    '{',
    '  "rootCause": "concise 1-2 sentence technical explanation",',
    '  "confidence": 0-100 integer,',
    '  "affectedComponent": "component or subsystem name",',
    '  "evidenceSummary": "concise synthesis citing deployments, velocity, correlated errors, or runbooks",',
    '  "recommendedAction": "concrete next remediation step for the engineer",',
    '  "proposedActionType": "RESTART_POOL" | "ROLLBACK_DEPLOYMENT" | "SCALE_WORKERS" | "MANUAL_INVESTIGATION"',
    '}',
  ].join('\n');
}

function createChatGroqInstance(model) {
  return new ChatGroq({
    apiKey: env.GROQ_API_KEY,
    model,
    temperature: 0.2,
  });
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

function isToolUseFailedError(err) {
  const msg = String(err?.message || '');
  return err?.error?.code === 'tool_use_failed' || /tool_use_failed/i.test(msg);
}

/**
 * Some reasoning models (e.g. gpt-oss-120b) occasionally emit a pseudo tool call
 * named "json" carrying the final JSON diagnosis inside `arguments`. When Groq
 * rejects that pseudo-tool with `tool_use_failed`, recover its JSON payload cleanly.
 */
function recoverPseudoJsonToolCall(err) {
  let failedGen = err?.error?.failed_generation;
  if (!failedGen && typeof err?.message === 'string') {
    const jsonStart = err.message.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsedErr = JSON.parse(err.message.slice(jsonStart));
        failedGen = parsedErr?.error?.failed_generation;
      } catch {
        failedGen = null;
      }
    }
  }
  if (!failedGen || typeof failedGen !== 'string') {
    return null;
  }

  try {
    const parsed = JSON.parse(failedGen);
    if (parsed?.name === 'json' && parsed?.arguments) {
      const payload =
        typeof parsed.arguments === 'string'
          ? parsed.arguments
          : JSON.stringify(parsed.arguments);
      return new AIMessage({ content: payload });
    }
  } catch {
    return null;
  }
  return null;
}

function flattenMessagesForPlainJson(messages) {
  const base = [];
  const observations = [];

  for (const msg of messages) {
    if (msg instanceof SystemMessage) {
      base.push(msg);
      continue;
    }
    if (msg instanceof HumanMessage && base.length <= 2) {
      base.push(msg);
      continue;
    }
    if (msg instanceof ToolMessage) {
      observations.push(`[Tool ${msg.name || 'result'}]: ${extractMessageText(msg.content)}`);
    } else if (msg instanceof AIMessage) {
      const text = extractMessageText(msg.content).trim();
      if (text) observations.push(`[Assistant reasoning]: ${text}`);
    } else {
      const text = extractMessageText(msg.content).trim();
      if (text) observations.push(text);
    }
  }

  if (observations.length > 0) {
    base.push(
      new HumanMessage(
        `Collected diagnostic tool observations:\n${observations.join('\n\n')}`
      )
    );
  }
  base.push(new HumanMessage(FINAL_SYNTHESIS_PROMPT));
  return base;
}

/**
 * Runs a single tool-enabled reasoning step (`ChatGroq.bindTools(tools)`).
 * Falls back across `FALLBACK_GROQ_MODELS` on 404 or 429 rate limits, and signals
 * `shouldSynthesize: true` if Groq reports `tool_use_failed` so final JSON
 * generation proceeds cleanly without bound tools.
 */
async function invokeToolStepWithFallback({
  currentModel,
  tools,
  messages,
  llmOverride,
  emitStep,
  step,
}) {
  if (llmOverride) {
    const aiMessage = await llmOverride.bindTools(tools).invoke(messages);
    return { aiMessage, usedModel: currentModel, shouldSynthesize: false };
  }

  const candidates = [
    currentModel,
    ...FALLBACK_GROQ_MODELS.filter((candidate) => candidate !== currentModel),
  ];

  let lastErr;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidateModel = candidates[i];
    const chat = createChatGroqInstance(candidateModel);
    try {
      const aiMessage = await chat.bindTools(tools).invoke(messages);
      if (i > 0) {
        await emitStep({
          step: step + 1,
          status: 'thinking',
          message: `Configured model "${currentModel}" unavailable; using active Groq model "${candidateModel}"...`,
        });
      }
      return { aiMessage, usedModel: candidateModel, shouldSynthesize: false };
    } catch (err) {
      lastErr = err;
      if (isToolUseFailedError(err)) {
        const recovered = recoverPseudoJsonToolCall(err);
        if (recovered) {
          logger.warn('ai:agent', 'Recovered final JSON from pseudo tool call', {
            model: candidateModel,
          });
          return { aiMessage: recovered, usedModel: candidateModel, shouldSynthesize: false };
        }
        logger.warn('ai:agent', 'Groq tool_use_failed; switching to clean JSON synthesis', {
          model: candidateModel,
        });
        return { aiMessage: null, usedModel: candidateModel, shouldSynthesize: true };
      }

      const canSpillover = isModelUnavailableError(err) || isRateLimitError(err);
      if (!canSpillover || i === candidates.length - 1) {
        throw err;
      }
      logger.warn('ai:agent', 'Groq model unavailable or rate-limited; trying fallback', {
        previousModel: candidateModel,
        nextModel: candidates[i + 1],
        reason: isRateLimitError(err) ? 'rate_limit_429' : 'model_not_found_404',
      });
    }
  }

  throw lastErr;
}

/**
 * Produces the final structured JSON diagnosis using a clean `ChatGroq` instance
 * WITHOUT `.bindTools()` and WITHOUT `tool_choice`, forcing valid JSON output via
 * `response_format: { type: 'json_object' }`.
 */
async function invokeFinalJsonSynthesis({
  currentModel,
  messages,
  llmOverride,
  emitStep,
  step,
}) {
  const finalMessages = [...messages, new HumanMessage(FINAL_SYNTHESIS_PROMPT)];

  if (llmOverride) {
    const aiMessage = await llmOverride.invoke(finalMessages);
    return { aiMessage, usedModel: currentModel };
  }

  const candidates = [
    currentModel,
    ...FALLBACK_GROQ_MODELS.filter((candidate) => candidate !== currentModel),
  ];

  let lastErr;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidateModel = candidates[i];
    const cleanChat = createChatGroqInstance(candidateModel);
    try {
      const aiMessage = await cleanChat.invoke(finalMessages, {
        response_format: { type: 'json_object' },
      });
      if (i > 0) {
        await emitStep({
          step: step + 1,
          status: 'thinking',
          message: `Switched final synthesis to active Groq model "${candidateModel}"...`,
        });
      }
      return { aiMessage, usedModel: candidateModel };
    } catch (err) {
      lastErr = err;
      // If Groq rejects tool-call history on an unbound call, retry once with a
      // flattened plain-text observation summary so no tool tokens remain in context.
      if (err?.status === 400 || isToolUseFailedError(err)) {
        try {
          logger.warn('ai:agent', 'Retrying final JSON synthesis with flattened observations', {
            model: candidateModel,
          });
          const flattenedMessages = flattenMessagesForPlainJson(messages);
          const aiMessage = await cleanChat.invoke(flattenedMessages, {
            response_format: { type: 'json_object' },
          });
          return { aiMessage, usedModel: candidateModel };
        } catch (flatErr) {
          lastErr = flatErr;
          err = flatErr;
        }
      }

      const canSpillover = isModelUnavailableError(err) || isRateLimitError(err);
      if (!canSpillover || i === candidates.length - 1) {
        throw err;
      }
      logger.warn('ai:agent', 'Groq synthesis fallback triggered', {
        previousModel: candidateModel,
        nextModel: candidates[i + 1],
        reason: isRateLimitError(err) ? 'rate_limit_429' : 'model_not_found_404',
      });
    }
  }

  throw lastErr;
}

async function loadIncidentForTriage(incidentId, orgId) {
  const res = await query(
    `SELECT
       i.id,
       i.org_id,
       i.service_id,
       i.title,
       i.normalized_signature,
       i.status,
       i.severity,
       i.alert_count,
       i.version,
       i.embedding::text AS embedding_text,
       s.name AS service_name,
       a.message AS latest_message,
       a.stack_trace AS latest_stack_trace
     FROM incidents i
     INNER JOIN services s ON i.service_id = s.id
     LEFT JOIN LATERAL (
       SELECT message, stack_trace
       FROM alerts
       WHERE incident_id = i.id
       ORDER BY created_at DESC
       LIMIT 1
     ) a ON TRUE
     WHERE i.id = $1 AND i.org_id = $2
     LIMIT 1;`,
    [incidentId, orgId]
  );
  return res.rows[0] || null;
}

/**
 * Runs the autonomous LangChain ChatGroq ReAct investigation loop (backed by
 * pgvector Semantic LLM Caching) for an incident and persists + broadcasts the diagnosis.
 */
export async function runInvestigationAgent(input, options = {}) {
  const payload = input?.data && typeof input.data === 'object' ? input.data : input;
  const incidentId = payload?.incidentId;
  const orgId = payload?.orgId;
  const forceRefresh = Boolean(payload?.forceRefresh);

  if (!incidentId || !orgId) {
    throw new Error('ai-triage job requires incidentId and orgId');
  }

  const startMs = Date.now();
  const incident = await loadIncidentForTriage(incidentId, orgId);
  if (!incident) {
    logger.warn('ai:agent', 'Incident not found for ai-triage; skipping', {
      incidentId,
      orgId,
    });
    return { skipped: true, reason: 'NOT_FOUND', incidentId };
  }

  const emitStep = async (stepData) => {
    await publishRealtimeEvent({
      event: 'AI_AGENT_STEP',
      orgId: incident.org_id,
      incidentId: incident.id,
      ...stepData,
      timestamp: new Date().toISOString(),
    });
  };

  try {
    // Ensure a 384d embedding exists even for manually created incidents.
    let vectorLiteral = incident.embedding_text;
    if (!vectorLiteral) {
      const text = buildAlertEmbeddingText(
        incident.service_name,
        incident.latest_message || incident.title,
        incident.latest_stack_trace
      );
      const vec = await generateEmbedding(text);
      vectorLiteral = toPgVector(vec);
      await query(
        `UPDATE incidents SET embedding = $1::vector WHERE id = $2 AND embedding IS NULL;`,
        [vectorLiteral, incident.id]
      );
    }

    const activeModel = env.GROQ_MODEL || 'llama-3.3-70b-versatile';
    let finalDiagnosis = null;

    // Step 0: Check pgvector Semantic LLM Cache unless engineer requested fresh re-run.
    if (!forceRefresh) {
      await emitStep({
        step: 0,
        status: 'running',
        tool: 'semantic_cache',
        message: 'Checking pgvector Semantic LLM Cache for prior matching diagnoses...',
      });

      const cachedHit = await findCachedDiagnosis({
        orgId: incident.org_id,
        serviceId: incident.service_id,
        embedding: vectorLiteral,
        excludeIncidentId: incident.id,
      });

      if (cachedHit) {
        const durationMs = Date.now() - startMs;
        const pct = Math.round(cachedHit.cacheSimilarity * 100);
        const cacheStep = {
          step: 0,
          tool: 'semantic_cache',
          args: { threshold: 0.9 },
          summary: `Semantic cache hit (${pct}% match from prior incident)`,
          durationMs,
        };

        await emitStep({
          step: 0,
          status: 'completed',
          tool: 'semantic_cache',
          message: `Semantic cache hit (${pct}% match) — reusing verified root-cause diagnosis`,
          durationMs,
        });

        finalDiagnosis = {
          ...cachedHit,
          cached: true,
          framework: cachedHit.framework || 'langchain-groq',
          reasoningTrace: [cacheStep, ...(cachedHit.reasoningTrace || [])],
          model: cachedHit.model || activeModel,
          durationMs,
          analyzedAt: new Date().toISOString(),
        };
      }
    }

    // Steps 1-5: Run LangChain ChatGroq.bindTools() Reason -> Act -> Observe loop.
    if (!finalDiagnosis) {
      if (!options?.llm && !hasGroqApiKey()) {
        throw new Error(
          'GROQ_API_KEY is not configured. Add a valid key to worker/.env before running AI investigations.'
        );
      }

      const context = {
        orgId: incident.org_id,
        serviceId: incident.service_id,
        serviceName: incident.service_name,
        incidentId: incident.id,
      };
      const tools = createInvestigationTools(context);
      const toolMap = new Map(tools.map((t) => [t.name, t]));
      let resolvedModel = activeModel;

      const messages = [
        new SystemMessage(buildSystemPrompt()),
        new HumanMessage(
          JSON.stringify(
            {
              incidentId: incident.id,
              serviceName: incident.service_name,
              severity: incident.severity,
              status: incident.status,
              alertCount: incident.alert_count,
              title: incident.title,
              normalizedSignature: incident.normalized_signature,
              latestMessage: incident.latest_message || incident.title,
              latestStackTrace: incident.latest_stack_trace
                ? incident.latest_stack_trace.slice(0, 2_000)
                : null,
            },
            null,
            2
          )
        ),
      ];

      const reasoningTrace = [];
      let parsedDiagnosis = null;
      let step = 0;

      // Run up to (MAX_REACT_STEPS - 1) tool-calling rounds, reserving the final
      // turn for clean unbound JSON synthesis without `tool_choice: 'none'`.
      while (step < MAX_REACT_STEPS - 1) {
        await emitStep({
          step: step + 1,
          status: 'thinking',
          message:
            step === 0
              ? `Reason step 1: Consulting ${resolvedModel} (LangChain) to plan investigation...`
              : `Reason step ${step + 1}: Synthesizing evidence with ${resolvedModel}...`,
        });

        const { aiMessage, usedModel, shouldSynthesize } =
          await invokeToolStepWithFallback({
            currentModel: resolvedModel,
            tools,
            messages,
            llmOverride: options?.llm || null,
            emitStep,
            step,
          });
        resolvedModel = usedModel;

        if (shouldSynthesize || !aiMessage) {
          break;
        }

        messages.push(aiMessage);

        const toolCalls = Array.isArray(aiMessage?.tool_calls)
          ? aiMessage.tool_calls
          : [];

        if (toolCalls.length > 0) {
          for (const toolCall of toolCalls) {
            const toolName = toolCall.name;
            const toolArgs =
              toolCall.args && typeof toolCall.args === 'object' ? toolCall.args : {};

            const traceIndex = reasoningTrace.length + 1;
            const argsPreview = formatArgsPreview(toolArgs);

            await emitStep({
              step: traceIndex,
              status: 'running',
              tool: toolName,
              args: toolArgs,
              message: `Step ${traceIndex}: Running ${toolName}(${argsPreview})...`,
            });

            const toolStart = Date.now();
            let rawToolContent;
            let parsedOutput;

            try {
              const matchedTool = toolMap.get(toolName);
              if (!matchedTool) {
                throw new Error(`Unknown investigation tool: "${toolName}"`);
              }

              const output = await matchedTool.invoke(toolArgs);
              if (typeof output === 'string') {
                rawToolContent = output;
                try {
                  parsedOutput = JSON.parse(output);
                } catch {
                  parsedOutput = { raw: output };
                }
              } else {
                parsedOutput = output;
                rawToolContent = JSON.stringify(output);
              }
            } catch (toolErr) {
              parsedOutput = { error: toolErr.message };
              rawToolContent = JSON.stringify(parsedOutput);
            }

            const toolDurationMs = Date.now() - toolStart;
            const summary = summarizeToolResult(toolName, parsedOutput);

            reasoningTrace.push({
              step: traceIndex,
              tool: toolName,
              args: toolArgs,
              summary,
              durationMs: toolDurationMs,
            });

            await emitStep({
              step: traceIndex,
              status: 'completed',
              tool: toolName,
              args: toolArgs,
              summary,
              message: `Step ${traceIndex}: ${toolName} -> ${summary}`,
              durationMs: toolDurationMs,
            });

            messages.push(
              new ToolMessage({
                tool_call_id: toolCall.id || `${toolName}-${traceIndex}`,
                name: toolName,
                content: rawToolContent,
              })
            );
          }

          step += 1;
          continue;
        }

        parsedDiagnosis = parseDiagnosisResponse(
          extractMessageText(aiMessage?.content),
          incident.title
        );
        break;
      }

      if (!parsedDiagnosis) {
        await emitStep({
          step: reasoningTrace.length + 1,
          status: 'thinking',
          message: `Final synthesis: Generating structured root-cause diagnosis with ${resolvedModel}...`,
        });

        const { aiMessage: finalReply, usedModel } =
          await invokeFinalJsonSynthesis({
            currentModel: resolvedModel,
            messages,
            llmOverride: options?.llm || null,
            emitStep,
            step: reasoningTrace.length,
          });
        resolvedModel = usedModel;

        parsedDiagnosis = parseDiagnosisResponse(
          extractMessageText(finalReply?.content),
          incident.title
        );
      }

      finalDiagnosis = {
        ...parsedDiagnosis,
        reasoningTrace,
        cached: false,
        framework: 'langchain-groq',
        model: resolvedModel,
        durationMs: Date.now() - startMs,
        analyzedAt: new Date().toISOString(),
      };
    }

    // Persist diagnosis + War Room message atomically inside PostgreSQL transaction.
    const saved = await withTransaction(async (client) => {
      const lockRes = await client.query(
        `SELECT id, status, version
         FROM incidents
         WHERE id = $1 AND org_id = $2
         FOR UPDATE;`,
        [incident.id, incident.org_id]
      );
      const locked = lockRes.rows[0];
      if (!locked) {
        throw new Error(`Incident ${incident.id} vanished during AI persistence`);
      }

      const nextStatus =
        locked.status === 'OPEN' || locked.status === 'ACKNOWLEDGED'
          ? 'INVESTIGATING'
          : locked.status;

      const updatedIncRes = await client.query(
        `UPDATE incidents
         SET ai_diagnosis = $1::jsonb,
             status       = $2,
             version      = version + 1,
             updated_at   = NOW()
         WHERE id = $3
         RETURNING id, org_id, service_id, title, status, severity, alert_count, version, ai_diagnosis, updated_at, resolved_at;`,
        [JSON.stringify(finalDiagnosis), nextStatus, incident.id]
      );
      const updatedInc = updatedIncRes.rows[0];

      const cacheNote = finalDiagnosis.cached
        ? ` _(Semantic Cache Hit: ${Math.round((finalDiagnosis.cacheSimilarity || 0) * 100)}% match)_`
        : '';
      const chatContent =
        `🤖 **AI SRE Diagnosis (Confidence: ${finalDiagnosis.confidence}%)**${cacheNote}\n` +
        `**Root Cause:** ${finalDiagnosis.rootCause}\n` +
        `**Recommended Fix:** ${finalDiagnosis.recommendedAction}`;

      const msgRes = await client.query(
        `INSERT INTO war_room_messages (incident_id, user_id, sender_type, content, metadata)
         VALUES ($1, NULL, 'AI_AGENT', $2, $3::jsonb)
         RETURNING id, incident_id, user_id, sender_type, content, metadata, created_at;`,
        [
          incident.id,
          chatContent,
          JSON.stringify({
            cached: finalDiagnosis.cached,
            framework: finalDiagnosis.framework,
            model: finalDiagnosis.model,
            confidence: finalDiagnosis.confidence,
            proposedActionType: finalDiagnosis.proposedActionType,
          }),
        ]
      );

      await client.query(
        `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
         VALUES ($1, NULL, 'AI_INVESTIGATION_COMPLETED', 'INCIDENT', $2, $3::jsonb);`,
        [
          incident.org_id,
          incident.id,
          JSON.stringify({
            cached: finalDiagnosis.cached,
            framework: finalDiagnosis.framework,
            confidence: finalDiagnosis.confidence,
            proposedActionType: finalDiagnosis.proposedActionType,
            durationMs: finalDiagnosis.durationMs,
            toolSteps: (finalDiagnosis.reasoningTrace || []).length,
          }),
        ]
      );

      // Day 12: Queue a Human-in-the-Loop (HITL) approval card when the agent
      // proposes an actionable infrastructure remediation (never auto-executes).
      let proposedAction = null;
      if (HITL_ACTION_TYPES.has(finalDiagnosis.proposedActionType)) {
        const existingPending = await client.query(
          `SELECT id
           FROM agent_actions
           WHERE incident_id = $1
             AND action_type = $2
             AND status = 'PENDING_APPROVAL'
           LIMIT 1;`,
          [incident.id, finalDiagnosis.proposedActionType]
        );

        if (existingPending.rowCount === 0) {
          const actionTarget =
            finalDiagnosis.affectedComponent || incident.service_name;
          const actionReason =
            finalDiagnosis.recommendedAction || finalDiagnosis.rootCause;
          const actionPayload = {
            serviceId: incident.service_id,
            serviceName: incident.service_name,
            recommendedAction: finalDiagnosis.recommendedAction,
            confidence: finalDiagnosis.confidence,
            targetTarget: finalDiagnosis.affectedComponent,
          };

          const insertedActionRes = await client.query(
            `INSERT INTO agent_actions (
               incident_id,
               action_type,
               target,
               reason,
               payload,
               status
             )
             VALUES ($1, $2, $3, $4, $5::jsonb, 'PENDING_APPROVAL')
             RETURNING id, incident_id, action_type, target, reason, payload, status, approved_by, created_at, executed_at;`,
            [
              incident.id,
              finalDiagnosis.proposedActionType,
              actionTarget,
              actionReason,
              JSON.stringify(actionPayload),
            ]
          );

          const row = insertedActionRes.rows[0];
          proposedAction = {
            id: row.id,
            incidentId: row.incident_id,
            actionType: row.action_type,
            target: row.target,
            reason: row.reason,
            payload: row.payload,
            status: row.status,
            approvedBy: row.approved_by,
            approvedByName: null,
            createdAt: row.created_at,
            executedAt: row.executed_at,
          };

          await client.query(
            `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
             VALUES ($1, NULL, 'AGENT_ACTION_PROPOSED', 'AGENT_ACTION', $2, $3::jsonb);`,
            [
              incident.org_id,
              row.id,
              JSON.stringify({
                incidentId: incident.id,
                actionType: row.action_type,
                target: row.target,
              }),
            ]
          );
        }
      }

      return {
        incident: updatedInc,
        proposedAction,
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

    await publishRealtimeEvent({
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
      aiDiagnosis: saved.incident.ai_diagnosis,
      updatedAt: saved.incident.updated_at,
      timestamp: nowIso,
    });

    await publishRealtimeEvent({
      event: 'WAR_ROOM_MESSAGE',
      orgId: incident.org_id,
      incidentId: saved.incident.id,
      message: saved.message,
      timestamp: nowIso,
    });

    await publishRealtimeEvent({
      event: 'AI_DIAGNOSIS_READY',
      orgId: incident.org_id,
      incidentId: saved.incident.id,
      aiDiagnosis: saved.incident.ai_diagnosis,
      status: saved.incident.status,
      version: saved.incident.version,
      timestamp: nowIso,
    });

    if (saved.proposedAction) {
      await publishRealtimeEvent({
        event: 'AGENT_ACTION_PROPOSED',
        orgId: incident.org_id,
        incidentId: saved.incident.id,
        action: saved.proposedAction,
        timestamp: nowIso,
      });
    }

    // Send an enriched AI diagnosis alert email when a CRITICAL incident receives triage.
    if (saved.incident.severity === 'CRITICAL') {
      try {
        await enqueueEmailNotification({
          orgId: incident.org_id,
          incidentId: saved.incident.id,
          eventType: 'CRITICAL_AI_DIAGNOSIS',
          initialMessage: incident.latest_message || incident.title,
        });
      } catch (emailQueueErr) {
        logger.warn('ai:agent', 'Failed to enqueue critical AI diagnosis email', {
          incidentId: saved.incident.id,
          message: emailQueueErr.message,
        });
      }
    }

    return {
      incidentId: saved.incident.id,
      cached: finalDiagnosis.cached,
      framework: finalDiagnosis.framework,
      confidence: finalDiagnosis.confidence,
      proposedActionId: saved.proposedAction?.id || null,
      durationMs: finalDiagnosis.durationMs,
    };
  } catch (err) {
    await emitStep({
      step: -1,
      status: 'error',
      message: `AI investigation failed: ${err.message}`,
    });
    throw err;
  }
}
