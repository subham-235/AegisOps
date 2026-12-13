# Day 04 Guide: Race Conditions, Pessimistic Locking (`FOR UPDATE`) & Optimistic Concurrency

Today we eliminated concurrency bugs in AegisOps's incident lifecycle using PostgreSQL row-level locks, optimistic version checks, and a strict Finite State Machine.

---

## 1. What a Race Condition ("Lost Update") Looks Like Without Locking

Imagine a critical outage (`incident #42`) fires at 2:00 AM. Two on-call engineers—**Alice** and **Bob**—both see it in the dashboard and click **"Claim Incident"** at the exact same millisecond.

If our backend only ran a plain `SELECT` followed by `UPDATE`:

```text
Time   Alice's Request                   Bob's Request
────   ───────────────────────────────   ───────────────────────────────
t=1ms  SELECT assigned_to -> NULL!
t=1ms                                    SELECT assigned_to -> NULL!  (Stale!)
t=3ms  UPDATE assigned_to = Alice
t=4ms                                    UPDATE assigned_to = Bob     (OVERWRITES Alice!)
```

Both Alice and Bob receive `200 OK`, both think they own the outage, and Alice's work was silently lost (**Lost Update**).

---

## 2. How Pessimistic Locking (`SELECT ... FOR UPDATE`) Fixes It

In `POST /api/v1/incidents/:id/claim`, we wrap the read + check + write inside `withTransaction` and add **`FOR UPDATE`**:

```sql
BEGIN;

SELECT id, status, assigned_to, version
FROM incidents
WHERE id = $1 AND org_id = $2
FOR UPDATE;
```

Here is what PostgreSQL does under the hood:
1. **Alice's transaction** executes `SELECT ... FOR UPDATE` first and acquires an **exclusive row-level lock** on incident `#42` (other rows in `incidents` stay completely unlocked and fast!).
2. **Bob's transaction** reaches `SELECT ... FOR UPDATE` on incident `#42` and **waits cleanly in line** inside PostgreSQL instead of reading stale `assigned_to = NULL`.
3. **Alice's transaction** sees `assigned_to IS NULL`, updates `assigned_to = Alice, status = 'ACKNOWLEDGED', version = 2`, inserts the War Room log, and executes **`COMMIT`**.
4. **`COMMIT` releases the row lock.**
5. **Bob's transaction** immediately wakes up, reads the **freshly committed** row (`assigned_to = Alice, status = 'ACKNOWLEDGED'`), hits our guard (`assigned_to !== null`), rolls back cleanly, and returns **HTTP `409 Conflict` (`ALREADY_CLAIMED`)**.

Even when **50 requests** arrive in the exact same millisecond, **1** wins (`200 OK`) and **49** fail cleanly (`409 Conflict`).

---

## 3. How Optimistic Locking (`version = version + 1`) Complements Pessimistic Locks

`SELECT ... FOR UPDATE` protects concurrent HTTP requests while a database transaction is open (~5ms).
**What if Alice opened the dashboard 10 minutes ago (`version = 2`), went for coffee, and clicked "Resolve" after Bob had already updated the incident to `version = 4`?**

No DB lock stays open for 10 minutes while a human stares at a screen! That is where **Optimistic Locking** comes in:
1. Every `incidents` row has a `version INT NOT NULL DEFAULT 1` column.
2. Every status change increments `version = version + 1`.
3. When a dashboard form calls `PATCH /api/v1/incidents/:id/status`, it includes `"expectedVersion": 2` (the version it originally loaded).
4. Inside our transaction, after locking the row with `FOR UPDATE`, we compare:
   ```js
   if (expectedVersion !== undefined && incident.version !== expectedVersion) {
     throw new AppError(409, 'Incident was modified by another user. Please refresh.', 'VERSION_CONFLICT');
   }
   ```
5. Alice gets a helpful `409 VERSION_CONFLICT` prompt to refresh instead of accidentally overwriting Bob's newer notes or status!

---

## 4. How to Explain This in a Backend Engineering Interview

If an interviewer asks: *"How do you prevent double-claiming or lost updates under high concurrency?"*, you can give this exact crisp answer:

> *"We combine two patterns in PostgreSQL. For immediate server-to-server races—like 50 responders or workers trying to claim the same incident simultaneously—we use **pessimistic row-level locking** (`SELECT ... FOR UPDATE` inside a single DB transaction) so PostgreSQL serializes access to just that single row, letting one winner commit and returning `409 Conflict` to the other 49 without locking the rest of the table. For longer human UI think-time, we pair it with **optimistic concurrency control** using a monotonic `version` column (`version = version + 1`) checked against `expectedVersion` from the client, plus a strict server-side **Finite State Machine** so invalid status jumps are impossible."*
