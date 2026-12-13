# Day 02 Guide: Multi-Tenant Auth, PostgreSQL Transactions & RBAC

Today we built authentication, organization onboarding, and Role-Based Access Control (`ADMIN`, `RESPONDER`, `VIEWER`) using raw SQL (`pg`), `bcryptjs`, `jsonwebtoken`, `zod`, and Redis Cloud.

---

## 1. How `BEGIN / COMMIT / ROLLBACK` Transactions Protect Multi-Table Writes

When a user calls `POST /api/v1/auth/register-org`, AegisOps must insert into **three separate tables**:
1. `organizations` (create the tenant)
2. `users` (create the founding `ADMIN`)
3. `audit_logs` (record `ORG_CREATED`)

### What happens WITHOUT a transaction?
Suppose step 1 succeeds (`organizations` row inserted), and step 2 fails (for example, that email already exists in `users`, triggering error `23505`). Without a transaction, PostgreSQL keeps step 1 saved forever—leaving behind an **orphaned organization** with zero users!

### How `withTransaction` in `server/src/db/pool.js` prevents this
```text
pool.connect() ──▶ BEGIN
                     ├── INSERT organizations   (pending, invisible to other requests)
                     ├── INSERT users           (fails with 23505!)
                     └── catch ──▶ ROLLBACK     (organizations insert is completely undone!)
               └── finally: client.release()
```

Two critical rules implemented in `withTransaction`:
1. **Single checked-out client:** A PostgreSQL transaction lives on **one** database connection. Calling `pool.query(...)` could randomly pick different connections from the pool, breaking transaction isolation—so `withTransaction` checks out a single `client` via `pool.connect()` and passes it to every query inside the transaction.
2. **Guaranteed cleanup (`finally`):** Even when an error occurs and `ROLLBACK` runs, `client.release()` always returns the connection to our `max: 15` pool so connections never leak.

---

## 2. How `INNER JOIN` Combines `users` and `organizations` in One Query

During `POST /api/v1/auth/login` and `GET /api/v1/auth/me`, we need both the user's account details *and* their organization's `name` and `slug`. Instead of running two separate database round-trips, we combine both tables in a single SQL query:

```sql
SELECT
  u.id, u.org_id, u.name, u.email, u.password_hash, u.role,
  o.name AS org_name, o.slug AS org_slug
FROM users u
INNER JOIN organizations o ON u.org_id = o.id
WHERE LOWER(u.email) = LOWER($1)
LIMIT 1;
```

- `u` and `o` are short **table aliases** so column names stay unambiguous (`u.name` vs `o.name`).
- `INNER JOIN organizations o ON u.org_id = o.id` tells PostgreSQL: *"Match each user row with the organization row whose primary key `o.id` equals the user's foreign key `u.org_id`."*
- Because `users.org_id` has a `NOT NULL` foreign key pointing to `organizations.id`, every valid user is guaranteed to match exactly one organization.

---

## 3. How PostgreSQL Error `23505` Catches Duplicate Emails Cleanly

Instead of running a separate `SELECT ... WHERE email = $1` check before `INSERT` (which has a **race condition** if two concurrent requests arrive at the exact same millisecond), AegisOps lets PostgreSQL enforce uniqueness directly using our functional unique index:

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
    ON users (LOWER(email));
```

If two requests try to register `alice@quickbite.io` at the same instant:
- Request A succeeds and commits.
- Request B is blocked atomically inside PostgreSQL with **SQLSTATE `23505` (`unique_violation`)**.
- Our centralized [server/src/middleware/error.middleware.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/middleware/error.middleware.js) catches `err.code === '23505'` and returns a clean **HTTP `409 Conflict`** (`"An account with this email already exists"`).

---

## 4. Why We Store Refresh Tokens in Redis (`aegisops:refresh:<userId>`)

JWT access tokens are **stateless**—once signed, anyone holding a valid access token can use it until it expires (which is why we keep access tokens short-lived at **15 minutes**).

However, **refresh tokens** last **7 days**. What if an engineer logs out, changes devices, or has a stolen laptop? A purely stateless 7-day refresh token could not be invalidated early!

To solve this:
1. When a user registers or logs in, AegisOps hashes their refresh token with **SHA-256** and stores the hash in Redis Cloud:
   - **Key:** `aegisops:refresh:<userId>` (namespaced cleanly so we never collide with other projects on your Redis Cloud instance)
   - **TTL (`EX`):** `7 days` (`604800` seconds)—Redis automatically deletes expired sessions for free.
2. When `POST /api/v1/auth/refresh` is called, we verify both the JWT signature **and** that `sha256(incomingRefreshToken)` matches Redis.
3. When `POST /api/v1/auth/logout` is called, we run `DEL aegisops:refresh:<userId>`—instantly revoking the session so future `/refresh` calls fail with `401 Unauthorized`.

---

## 5. Multi-Tenant Isolation & RBAC Summary

- **Tenant Isolation:** `requireAuth` extracts `{ userId, orgId, role, email }` strictly from the cryptographically signed JWT—never from `req.body` or `req.query`. Every `/api/v1/users` query filters with `WHERE org_id = $1` using `req.user.orgId`.
- **RBAC Enforcement (`requireRole`):**
  - `GET /api/v1/users`: `ADMIN`, `RESPONDER`, `VIEWER`
  - `POST /api/v1/users`: `ADMIN` only
  - `PATCH /api/v1/users/:id/role`: `ADMIN` only (with a `SELECT ... FOR UPDATE` safety guard blocking the sole `ADMIN` from demoting themselves)
