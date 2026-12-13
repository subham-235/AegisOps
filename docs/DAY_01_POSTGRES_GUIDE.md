# Day 01 Beginner Guide: PostgreSQL & pgAdmin 4 for AegisOps

Welcome to PostgreSQL! Because AegisOps uses raw SQL (`pg` / `node-postgres`) instead of an ORM, you will learn how real relational databases work under the hood.

---

## 1. Create the `aegisops` Database in pgAdmin 4 (Windows)

Before running `npm run db:migrate`, PostgreSQL needs an empty database named `aegisops`.

1. Open **pgAdmin 4** from the Windows Start Menu.
2. In the left **Object Explorer** panel, expand **Servers** → enter your master/Postgres password if prompted.
3. Expand **PostgreSQL 16** (or your installed version, e.g. 15 / 17).
4. Right-click **Databases** → choose **Create** → **Database...**
5. In the **Database** field, type:
   ```text
   aegisops
   ```
6. Leave **Owner** as `postgres` (default) and click **Save**.
7. Verify `aegisops` now appears under **Databases** in the left tree.

Now copy `server/.env.example` to `server/.env` and replace `YOUR_PASSWORD` with your PostgreSQL password (and add your Redis Cloud URL from `cloud.redis.io`).

---

## 2. How Our 11 Tables Connect (Plain English + Diagram)

AegisOps is **multi-tenant**: every organization (company/team) lives inside `organizations`, and almost every other table belongs to an `org_id`.

### Plain-English Walkthrough
1. **`organizations`** is the root tenant (e.g., `"Acme Corp"`).
2. **`users`** are the engineers/admins inside an organization (`ADMIN`, `RESPONDER`, or `VIEWER`).
3. **`api_keys`** are secret machine keys belonging to an organization so external apps can push alerts to AegisOps.
4. **`services`** are the microservices an organization monitors (e.g., `checkout-api`, `auth-service`).
5. **`deployments`** record releases pushed to a service (`v2.4.1`) so the AI Agent can spot if a recent deploy caused an outage.
6. **`alerts`** are raw incoming error payloads sent for a service. Many duplicate alerts can point to the same incident.
7. **`incidents`** are grouped outages (`OPEN` → `ACKNOWLEDGED` → `INVESTIGATING` → `RESOLVED`) assigned to a user.
8. **`war_room_messages`** are the live chat & investigation timeline inside an incident (sent by a `USER`, `AI_AGENT`, or `SYSTEM`).
9. **`agent_actions`** are remediation steps proposed by the AI Agent for an incident (e.g., restart/rollback) that wait in `PENDING_APPROVAL` until a human approves them.
10. **`runbook_chunks`** store operational docs (`RUNBOOK`) and resolved outage reports (`POSTMORTEM`) along with a precomputed `content_tsv` full-text search index.
11. **`audit_logs`** record an immutable trail of important security and operational actions in an organization.

### ASCII Relationship Diagram

```text
                           +------------------+
                           |  organizations   |
                           +------------------+
                             |   |   |   |  |
       +---------------------+   |   |   |  +----------------------+
       |                         |   |   |                         |
       v                         v   |   v                         v
+------------+           +---------+ | +----------+         +-------------+
|   users    |           |api_keys | | | services |         | audit_logs  |
+------------+           +---------+ | +----------+         +-------------+
  |       ^                          |   |   |  |
  |       | (assigned_to /           |   |   |  +------------------+
  |       |  approved_by)            |   |   +---------+           |
  |       |                          |   v             v           v
  |       |                    +-----------+   +------------+  +--------------+
  |       +--------------------| incidents |   |deployments |  |runbook_chunks|
  |                            +-----------+   +------------+  +--------------+
  |                              |   |   ^
  |        +---------------------+   |   +-------------+
  |        |                         |                 |
  |        v                         v                 |
  |  +-------------------+   +---------------+   +----------+
  +->| war_room_messages |   | agent_actions |   |  alerts  |
     +-------------------+   +---------------+   +----------+
```

> **Tip on `ON DELETE CASCADE` vs `ON DELETE SET NULL`:**
> - Deleting an `organization` cascades down and deletes its `services`, `users`, `incidents`, etc.
> - Deleting a `user` uses `ON DELETE SET NULL` on `incidents.assigned_to` and `war_room_messages.user_id` so critical incident history is never erased just because someone left the company.

---

## 3. Why We Use `pg.Pool` (`max: 15`) Instead of New Connections Per Request

If your Express server opened a brand-new connection (`new Client()`) for every incoming HTTP request:
1. **Slow requests:** Each TCP handshake + PostgreSQL authentication + backend process fork adds ~10–50ms of overhead.
2. **Connection exhaustion:** Under 1,000 concurrent users, Express would try to open 1,000+ Postgres connections at once and crash PostgreSQL (default `max_connections` on Windows is typically `100`).

Instead, `server/src/db/pool.js` keeps a **connection pool** (`max: 15`):
- Up to 15 warm connections stay open and ready to reuse immediately.
- If 50 requests arrive at the same millisecond, 15 run immediately and the remaining 35 wait briefly in memory for a connection to finish (usually <1ms per fast query) instead of overwhelming PostgreSQL.
- `max: 15` is deliberately conservative so local pgAdmin sessions, migration scripts, and future background workers always have plenty of connections left over.

---

## 4. Inspecting Tables & Running Queries in pgAdmin 4

After running `npm run db:migrate`, verify your schema visually in pgAdmin 4:

1. In pgAdmin's left tree, right-click **aegisops** → **Refresh**.
2. Expand **aegisops** → **Schemas** → **public** → **Tables** — you should see all **11 tables**.
3. Expand any table (for example, `incidents`) → **Columns**, **Constraints**, and **Indexes** to see the `CHECK` constraints, Foreign Keys, and B-Tree/GIN indexes.

### Try the Query Tool
1. Click on **aegisops** in the left tree.
2. Click **Tools** → **Query Tool** (or the database-with-play-icon button at the top).
3. Paste any of these queries and press **F5** (Execute):

```sql
-- 1. List all tables in the public schema
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
ORDER BY table_name;

-- 2. Inspect all indexes we created (B-Tree and GIN)
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
ORDER BY tablename, indexname;

-- 3. Check PostgreSQL version and current UTC timestamp
SELECT version(), NOW() AS current_utc_time;
```
