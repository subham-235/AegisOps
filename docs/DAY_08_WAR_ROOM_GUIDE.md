# Day 08 Guide: War Room Telemetry, Time-Series SQL & Runbooks UI

Today we completed Phase 2 by building the **War Room Command Center (`/incidents/:id`)** and the **Runbooks Knowledge Base UI (`/runbooks`)**.

---

## 1. How PostgreSQL `generate_series()` + `date_trunc()` Builds Clean Time-Series Charts

When rendering a 30-minute Recharts error velocity graph, a basic `GROUP BY`:
```sql
SELECT date_trunc('minute', created_at) AS bucket, COUNT(*)
FROM alerts
GROUP BY 1;
```
has a subtle problem: **minutes with 0 alerts disappear completely**, causing misleading gaps on the X-axis.

Instead, [GET /api/v1/incidents/:id/velocity](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/routes/incidents.routes.js) combines two PostgreSQL functions:
1. **`generate_series(start, end, INTERVAL '1 minute')`** builds a guaranteed 30-row timeline (one row per minute from 29 minutes ago until now).
2. **`date_trunc('minute', created_at)`** rounds every alert's exact timestamp (`23:41:18.420`) down to its minute bucket (`23:41:00`).
3. **`LEFT JOIN` + `COALESCE(count, 0)`** joins the two CTEs so quiet minutes smoothly return `count: 0` without needing a separate time-series database like InfluxDB.

---

## 2. Deduplicating HTTP Responses vs. Socket.io Broadcasts in React

Suppose Alice types `"Checking PgBouncer pool stats"` and clicks **Send** in the War Room:
1. Her browser receives the `201 Created` HTTP response containing `{ id: "uuid-123", ... }`.
2. At almost the exact same millisecond, `server/` emits `incident:message` over Socket.io to room `org:<orgId>` (including Alice's tab *and* Bob's tab!).

Without deduplication, Alice would see **two identical chat bubbles**!
In [WarRoomPage.jsx](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/client/src/pages/WarRoomPage.jsx), both the `POST /messages` handler and the `incident:message` Socket.io listener check:
```js
if (prev.some((m) => m.id === incoming.id)) return prev;
```
Because PostgreSQL generates the canonical `UUID` once, whichever arrives second (HTTP response or WebSocket push) is ignored cleanly—while Bob's second tab still renders Alice's message instantaneously!

---

## 3. How `AiAgentPanel` Connects to Phase 3 (Starting Day 09)

Today `AiAgentPanel.jsx` displays the incident's `normalized_signature` fingerprint and a clean Phase 3 status banner. Over **Days 09–12**, we will wire in our locked-in local + cloud AI stack:
- **Local Embeddings (`@huggingface/transformers` — `Xenova/all-MiniLM-L6-v2`, 384 dimensions):** Semantic alert deduplication + Semantic LLM caching + Hybrid RAG vector search in PostgreSQL (`pgvector`).
- **Reasoning & Triage (`groq-sdk` — `llama-3.3-70b-versatile`):** A pure-JavaScript `ReAct` Investigation Agent calling 4 read-only tools (`search_runbooks_and_postmortems`, `get_recent_deployments`, `get_correlated_service_errors`, `get_error_velocity`) and 1 Human-in-the-Loop write tool (`propose_remediation_action`), writing structured findings into `incidents.ai_diagnosis` so `AiAgentPanel` renders live!
