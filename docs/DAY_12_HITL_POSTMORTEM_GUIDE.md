# Day 12 Guide: Human-in-the-Loop (HITL) Execution & Closed-Loop Postmortems

## 1. Why Human-in-the-Loop (HITL) Approval Gates Matter in AI SREs

An autonomous LLM agent is great at **reading telemetry and correlating evidence** (deployments, logs, runbooks, error velocity), **but giving an AI unchecked permission to restart production pools or roll back services is dangerous**.

AegisOps separates **intelligence** from **execution**:
1. The LangChain Investigation Agent saves its recommendation as a `PENDING_APPROVAL` row in `agent_actions`.
2. An authenticated `ADMIN` or `RESPONDER` reviews the proposed action card (`ROLLBACK_DEPLOYMENT`, `RESTART_POOL`, or `SCALE_WORKERS`) and explicitly clicks **Approve & Execute** or **Reject**.

### How PostgreSQL `FOR UPDATE` Prevents Double-Execution
Suppose two engineers click **Approve & Execute** on the exact same `ROLLBACK_DEPLOYMENT` card at the exact same millisecond:
1. Inside `withTransaction`, `POST /actions/:actionId/approve` runs `SELECT ... FROM agent_actions a INNER JOIN incidents i ... FOR UPDATE OF a`.
2. Engineer A's transaction acquires an exclusive lock on that row; Engineer B's transaction pauses cleanly in PostgreSQL.
3. Engineer A executes the rollback (`deployments` row inserted), marks `status = 'EXECUTED'`, and commits.
4. Engineer B immediately wakes up, reads `status === 'EXECUTED'`, and receives **`409 Conflict`** (*"Action has already been processed"*). Zero duplicate rollbacks!

---

## 2. How Closed-Loop Hybrid RAG Makes AegisOps Smarter After Every Outage

Most alerting tools throw away institutional knowledge as soon as an incident closes. AegisOps closes the loop automatically:

1. When an incident transitions to **`RESOLVED`** (or an engineer clicks **Generate Postmortem**), the API enqueues an `ai-postmortem` job.
2. The background `worker/` loads the full timeline (incident metadata, `ai_diagnosis`, approved/rejected HITL actions, and `war_room_messages`) and asks LangChain `ChatGroq` to write a 5-section blameless Markdown Postmortem.
3. The worker saves the document onto `incidents.postmortem_md`, chunks it with `chunkMarkdownText(...)`, generates 384d embeddings locally with `Xenova/all-MiniLM-L6-v2`, and writes the chunks into `runbook_chunks` with `source_type = 'POSTMORTEM'`.
4. The next time a similar outage happens weeks later, Day 10's Hybrid RAG search tool (`search_runbooks_and_postmortems`) automatically surfaces this resolved incident alongside your static Markdown runbooks!
