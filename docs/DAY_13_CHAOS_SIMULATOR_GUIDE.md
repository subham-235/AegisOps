# Day 13 Guide: Chaos Engineering & Live Pipeline Telemetry

## 1. What Is Chaos Engineering?

Chaos Engineering means **deliberately injecting controlled failures** (bad deployments, database pool saturation, cascading timeouts, and webhook storms) into your system so you verify how your queues, locks, and AI agents behave *before* a 3 AM production outage occurs.

Instead of manually writing custom `curl` loops every time you want to demo AegisOps, `/chaos` gives you one-click fault injection backed by `POST /api/v1/chaos/trigger` and real-time observability via `GET /api/v1/chaos/telemetry`.

---

## 2. 2-Minute Live Demo Walkthrough (All 4 Scenarios)

1. **Ensure Worker & Server Are Running:** Start `server/`, `worker/`, and `client/`, then open **Chaos Simulator** (`/chaos`). Notice `ensureDemoBaseline` automatically ensures `api-gateway`, `payment-service`, `auth-service`, `order-worker`, and `AegisOps_Default_SRE_Runbook.md` exist so Hybrid RAG works immediately.
2. **Trigger `BAD_DEPLOY_DB_EXHAUSTION` (~30 sec):**
   - Inserts deployment `v2.18.4-hotfix` (`8f3c91a`) and staggers 10 differently worded DB pool crashes into BullMQ.
   - Watch the **Live Chaos Execution Stream** collapse all 10 alerts into **1 incident** (`pgvector` semantic deduplication), watch LangChain + Groq call Hybrid RAG & deployment tools, and click **Inspect in War Room →** to **Approve & Execute** the proposed rollback.
   - Next, click **Resolve Incident** to watch the closed-loop postmortem get indexed into `runbook_chunks`.
3. **Trigger `CASCADING_GATEWAY_OUTAGE` (~20 sec):**
   - Fires a 3-hop outage (`auth-service` Redis latency -> `payment-service` 504 -> `api-gateway` CircuitBreaker 502) to prove `get_correlated_service_errors`.
4. **Trigger `RECURRING_CACHE_HIT_TEST` (~10 sec):**
   - Fires a `ConnectionPoolExhaustedError` crash on `payment-service`. Once a matching prior incident is already diagnosed (`similarity >= 0.90`), watch **Semantic LLM Cache Hits** tick up in ~40ms with zero LLM cost!
5. **Trigger `ALERT_STORM_BURST` (~15 sec):**
   - Fires 25 alerts across `order-worker` and `api-gateway` (with 5 duplicate idempotency keys) to show BullMQ `waiting / active` drainage, zero DLQ poisoning, and the **Noise Suppression Rate** climbing cleanly.
