-- ============================================================================
-- AegisOps Core Relational Schema (Day 01)
-- ============================================================================
-- This file is intentionally written in plain, well-commented SQL instead of
-- an ORM so you can learn real PostgreSQL types, constraints, and indexes.
--
-- Everything uses "IF NOT EXISTS" so running `npm run db:migrate` multiple times
-- is completely safe (idempotent).
--
-- Note: pgvector (VECTOR(768) + HNSW indexes) is intentionally deferred to Day 9
-- because local Windows PostgreSQL does not bundle pgvector by default.
-- ============================================================================

-- 1. EXTENSIONS
-- pgcrypto provides gen_random_uuid() for cryptographically random UUID v4 PKs.
-- Why UUIDs instead of 1, 2, 3 auto-increment IDs?
-- UUIDs prevent attackers from guessing how many tenants/incidents exist and
-- let distributed services generate IDs safely without coordinating sequences.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================================
-- 2. MULTI-TENANT FOUNDATION: ORGANIZATIONS, USERS, API KEYS, SERVICES
-- ============================================================================

-- Top-level tenant boundary. Nearly every business table references org_id so
-- one customer's incidents, alerts, and runbooks remain isolated from another's.
CREATE TABLE IF NOT EXISTS organizations (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name         TEXT NOT NULL,
    -- URL-safe unique identifier (e.g. "acme-corp")
    slug         TEXT NOT NULL UNIQUE,
    is_suspended BOOLEAN NOT NULL DEFAULT FALSE,
    -- TIMESTAMPTZ = Timestamp WITH Time Zone. Always stored in UTC internally by
    -- Postgres and converted cleanly regardless of server/client timezone.
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE organizations
    ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;

-- Human operators belonging to an organization.
CREATE TABLE IF NOT EXISTS users (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    -- ON DELETE CASCADE: if an organization is deleted, its users are removed too.
    org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name          TEXT NOT NULL,
    email         TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    -- CHECK constraints enforce valid enum-like values right inside PostgreSQL,
    -- protecting data integrity even if a bug slips past the API layer.
    role                        TEXT NOT NULL DEFAULT 'RESPONDER'
                                CHECK (role IN ('ADMIN', 'RESPONDER', 'VIEWER')),
    email_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    -- A single email cannot register twice inside the same organization.
    CONSTRAINT uq_users_org_email UNIQUE (org_id, email)
);

-- Idempotent migration for existing databases adding email notification preferences
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS email_notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- Machine-to-machine ingestion keys used by external services calling POST /api/v1/ingest.
CREATE TABLE IF NOT EXISTS api_keys (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    -- Short visible prefix (e.g. "aegis_live_9f2a") for UI display & fast lookup
    key_prefix   TEXT NOT NULL,
    -- Never store raw API keys in Postgres; store only a cryptographic hash
    key_hash     TEXT NOT NULL UNIQUE,
    is_active    BOOLEAN NOT NULL DEFAULT TRUE,
    last_used_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Microservices or applications monitored by an organization (e.g. "checkout-api").
CREATE TABLE IF NOT EXISTS services (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT,
    webhook_url TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_services_org_name UNIQUE (org_id, name)
);

-- ============================================================================
-- 3. CORE INCIDENT ENGINE: INCIDENTS, ALERTS, WAR ROOM MESSAGES
-- ============================================================================

-- Grouped, deduplicated outages. Multiple noisy alerts collapse into one incident.
CREATE TABLE IF NOT EXISTS incidents (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id               UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    service_id           UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    title                TEXT NOT NULL,
    -- Normalized error pattern (e.g. stack trace stripped of memory addresses/UUIDs)
    normalized_signature TEXT,
    status               TEXT NOT NULL DEFAULT 'OPEN'
                         CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED')),
    severity             TEXT NOT NULL DEFAULT 'WARNING'
                         CHECK (severity IN ('CRITICAL', 'WARNING', 'INFO')),
    -- ON DELETE SET NULL: if the assigned responder is deleted, keep the incident!
    assigned_to          UUID REFERENCES users(id) ON DELETE SET NULL,
    alert_count          INT NOT NULL DEFAULT 1,
    -- Optimistic concurrency counter: incremented on updates so concurrent
    -- responders/workers don't silently overwrite each other's state transitions.
    version              INT NOT NULL DEFAULT 1,
    -- JSONB stores binary-parsed JSON so Postgres can inspect or index keys directly
    -- without re-parsing text on every read (unlike plain JSON).
    ai_diagnosis         JSONB,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at          TIMESTAMPTZ
);

-- Raw incoming error events / alerts ingested via API before & after deduplication.
CREATE TABLE IF NOT EXISTS alerts (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id          UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    service_id      UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    -- Nullable initially: fast ingestion writes the alert first, then the background
    -- worker attaches it to an existing or newly created incident.
    incident_id     UUID REFERENCES incidents(id) ON DELETE SET NULL,
    -- Client-supplied deduplication key to make retries safe (idempotent ingestion).
    idempotency_key TEXT,
    severity        TEXT NOT NULL DEFAULT 'WARNING',
    message         TEXT NOT NULL,
    stack_trace     TEXT,
    metadata        JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Real-time collaboration timeline per incident (human chat, AI reasoning, system events).
CREATE TABLE IF NOT EXISTS war_room_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    -- Nullable because AI_AGENT and SYSTEM messages have no human user author.
    user_id     UUID REFERENCES users(id) ON DELETE SET NULL,
    sender_type TEXT NOT NULL CHECK (sender_type IN ('USER', 'AI_AGENT', 'SYSTEM')),
    content     TEXT NOT NULL,
    metadata    JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. AI INTELLIGENCE, DEPLOYMENTS, HUMAN-IN-THE-LOOP & AUDITABILITY
-- ============================================================================

-- Chunked operational runbooks and historical postmortems used for Hybrid RAG.
CREATE TABLE IF NOT EXISTS runbook_chunks (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id       UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    -- Nullable so organizations can store global runbooks not tied to one service.
    service_id   UUID REFERENCES services(id) ON DELETE SET NULL,
    source_title TEXT NOT NULL,
    source_type  TEXT NOT NULL CHECK (source_type IN ('RUNBOOK', 'POSTMORTEM')),
    content      TEXT NOT NULL,
    -- GENERATED ALWAYS ... STORED automatically tokenizes `content` into stemmed
    -- English lexemes (e.g. "restarting" -> "restart") on every INSERT/UPDATE.
    -- Paired with the GIN index below, this powers super-fast keyword search.
    content_tsv  TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Deployment history correlated by the AI agent to catch "bad deploy" incidents.
CREATE TABLE IF NOT EXISTS deployments (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id         UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    service_id     UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    version_tag    TEXT NOT NULL,
    commit_message TEXT,
    deployed_by    TEXT,
    deployed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Human-in-the-Loop (HITL) remediation proposals created by the AI SRE Agent.
-- Nothing destructive executes automatically until a responder changes status to APPROVED.
CREATE TABLE IF NOT EXISTS agent_actions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    action_type TEXT NOT NULL,
    target      TEXT NOT NULL,
    reason      TEXT NOT NULL,
    payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
    status      TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
                CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTED', 'FAILED')),
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    executed_at TIMESTAMPTZ
);

-- Append-style compliance trail recording who did what (humans or AI) and when.
CREATE TABLE IF NOT EXISTS audit_logs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
    action      TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id   UUID,
    details     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Single-use company team invites so additional employees join an existing org_id
-- instead of accidentally creating isolated organizations during signup.
CREATE TABLE IF NOT EXISTS org_invites (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email       VARCHAR(255) NOT NULL,
    invite_code VARCHAR(64) UNIQUE NOT NULL,
    role        VARCHAR(20) NOT NULL DEFAULT 'RESPONDER'
                CHECK (role IN ('ADMIN', 'RESPONDER', 'VIEWER')),
    invited_by  UUID REFERENCES users(id) ON DELETE SET NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. INDEXES (B-TREE & GIN)
-- ============================================================================
-- IMPORTANT POSTGRES FACT:
-- PostgreSQL automatically indexes PRIMARY KEY and UNIQUE constraints,
-- but it does NOT automatically index FOREIGN KEY columns!
-- Creating B-Tree indexes on foreign keys prevents slow full-table scans during
-- JOINs and cascading deletes.

-- Users & Auth
CREATE INDEX IF NOT EXISTS idx_users_org_id
    ON users (org_id);

-- Functional UNIQUE index on LOWER(email) enforces case-insensitive global email
-- uniqueness across all organizations (e.g. "Alice@x.com" and "alice@x.com" collide
-- with PostgreSQL error code 23505), allowing email-only login via INNER JOIN.
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
    ON users (LOWER(email));

CREATE INDEX IF NOT EXISTS idx_api_keys_org_id
    ON api_keys (org_id);

CREATE INDEX IF NOT EXISTS idx_api_keys_key_prefix
    ON api_keys (key_prefix);

-- Services
CREATE INDEX IF NOT EXISTS idx_services_org_id
    ON services (org_id);

-- Incidents (composite index matches dashboard filter: "open incidents in org X")
CREATE INDEX IF NOT EXISTS idx_incidents_org_status
    ON incidents (org_id, status);

CREATE INDEX IF NOT EXISTS idx_incidents_service_id
    ON incidents (service_id);

CREATE INDEX IF NOT EXISTS idx_incidents_assigned_to
    ON incidents (assigned_to);

CREATE INDEX IF NOT EXISTS idx_incidents_org_service_sig
    ON incidents (org_id, service_id, normalized_signature);

-- Alerts
CREATE INDEX IF NOT EXISTS idx_alerts_org_id
    ON alerts (org_id);

CREATE INDEX IF NOT EXISTS idx_alerts_service_created
    ON alerts (service_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_alerts_incident_created
    ON alerts (incident_id, created_at);

-- Partial UNIQUE index: enforces idempotency ONLY when idempotency_key is provided,
-- while still allowing alerts that omit idempotency_key (NULL).
CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_org_idempotency_unique
    ON alerts (org_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- War Room Messages (ordered timeline per incident)
CREATE INDEX IF NOT EXISTS idx_war_room_messages_incident_created
    ON war_room_messages (incident_id, created_at);

CREATE INDEX IF NOT EXISTS idx_war_room_messages_user_id
    ON war_room_messages (user_id);

-- Runbook Chunks
CREATE INDEX IF NOT EXISTS idx_runbook_chunks_org_service
    ON runbook_chunks (org_id, service_id);

-- GIN (Generalized Inverted Index) maps each stemmed word inside content_tsv to the
-- rows that contain it — making full-text keyword search orders of magnitude faster
-- than scanning every chunk with LIKE '%...%'.
CREATE INDEX IF NOT EXISTS idx_runbook_chunks_content_tsv_gin
    ON runbook_chunks USING GIN (content_tsv);

-- Deployments (supports "what was deployed to service X right before the incident?")
CREATE INDEX IF NOT EXISTS idx_deployments_org_id
    ON deployments (org_id);

CREATE INDEX IF NOT EXISTS idx_deployments_service_deployed_at
    ON deployments (service_id, deployed_at DESC);

-- Agent Actions
CREATE INDEX IF NOT EXISTS idx_agent_actions_incident_status
    ON agent_actions (incident_id, status);

CREATE INDEX IF NOT EXISTS idx_agent_actions_approved_by
    ON agent_actions (approved_by);

-- Audit Logs
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created
    ON audit_logs (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id
    ON audit_logs (actor_id);

-- Organization Invites
CREATE INDEX IF NOT EXISTS idx_org_invites_org_id
    ON org_invites (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_org_invites_invite_code
    ON org_invites (invite_code);
