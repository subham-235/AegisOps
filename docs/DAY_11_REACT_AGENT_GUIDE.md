# Day 11 Guide: Semantic LLM Cache & Autonomous Groq `ReAct` SRE Agent

## 1. How the `ReAct` (`Reason → Act → Observe`) Loop Works Without LangChain

Instead of hiding LLM calls inside a heavy framework, [investigationAgent.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/ai/investigationAgent.js) runs a transparent `while (step < 5)` conversation array (`messages`):

1. **Initial Messages:**
   - `role: 'system'` — defines AegisOps's SRE persona, lists the 4 read-only diagnostic tools, and specifies the output JSON contract.
   - `role: 'user'` — contains the active incident payload (service, severity, alert count, title, stack trace).
2. **Reason & Act (`tool_calls`):**
   - We send `messages` + `TOOL_DEFINITIONS` to Groq's `llama-3.3-70b-versatile`.
   - Instead of guessing, Groq replies with `assistant.tool_calls` (e.g., `search_runbooks_and_postmortems({ query: "ERR_POOL_EXHAUSTED" })` and `get_recent_deployments({ minutesBack: 180 })`).
3. **Observe (`role: 'tool'`):**
   - Our [tools.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/ai/tools.js) dispatcher executes each read-only database/Redis lookup, records `{ step, tool, args, summary, durationMs }`, streams a live `AI_AGENT_STEP` event to the War Room via Redis Pub/Sub + Socket.io, and appends `{ role: 'tool', tool_call_id, content: JSON.stringify(result) }` back onto `messages`.
4. **Conclude:**
   - On the next turn, Groq reads the real tool outputs and returns structured JSON (`rootCause`, `confidence`, `affectedComponent`, `evidenceSummary`, `recommendedAction`, `proposedActionType`).

---

## 2. Why `temperature: 0.2` & Read-Only Investigation Tools Keep Ops Safe

- **Low temperature (`0.2`):** Incident response needs factual, repeatable reasoning—not creative writing. Keeping `temperature: 0.2` focuses the model cleanly on evidence observed in deployments, runbooks, correlated alerts, and velocity counters.
- **Strict Read-Only Boundaries:** None of Day 11's 4 tools mutate production state or run arbitrary shell commands. On Day 12, any destructive remediation proposal (`ROLLBACK_DEPLOYMENT`, `RESTART_POOL`, etc.) goes through **Human-in-the-Loop approval** in `agent_actions`.

---

## 3. How `pgvector` Semantic LLM Caching Cuts Latency & Cost

Production outages often recur (for instance, the same `ERR_POOL_EXHAUSTED` pattern resurfacing across different pods or deployments). Calling a 70B LLM every single time wastes API quota and adds ~2–3 seconds of latency.

Before invoking Groq, [semanticCache.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/worker/src/ai/semanticCache.js) runs:
1. Checks `incidents` in PostgreSQL for the same `org_id` and `service_id` from the last 7 days where `ai_diagnosis IS NOT NULL`.
2. Compares vectors with HNSW cosine similarity: `1 - (embedding <=> $3::vector) >= 0.90`.
3. On a match (`>= 90%`), increments `aegisops:metrics:ai_cache_hits` in Redis and immediately reuses the verified diagnosis (`cached: true`) in tens of milliseconds—without storing giant 384d float arrays inside Redis Cloud's 30 MB free-tier memory!
