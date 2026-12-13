import pg from 'pg';
import { env, requireEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';

const { Pool } = pg;

// Threshold (in milliseconds) after which a query is flagged as slow in logs.
const SLOW_QUERY_THRESHOLD_MS = 100;

/**
 * Determines whether SSL should be enabled for the PostgreSQL connection.
 * Local Windows PostgreSQL typically runs without SSL, whereas remote/cloud
 * PostgreSQL providers require TLS.
 */
function resolveSslConfig(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();

    if (sslMode === 'disable') {
      return false;
    }

    const isLocalhost =
      host === 'localhost' || host === '127.0.0.1' || host === '::1';

    // Enable SSL automatically only when connecting to a non-local host.
    return isLocalhost ? false : { rejectUnauthorized: false };
  } catch {
    return false;
  }
}

const databaseUrl = requireEnv('DATABASE_URL');

/**
 * Shared PostgreSQL connection pool.
 *
 * WHY A POOL (max: 15)?
 * Opening a fresh TCP + TLS + PostgreSQL backend process per HTTP request takes
 * tens of milliseconds and quickly exhausts PostgreSQL's connection limit under load.
 * A pool keeps up to 15 warm, reusable connections ready while staying conservative
 * enough to leave headroom for pgAdmin, background workers, and migrations.
 */
export const pool = new Pool({
  connectionString: databaseUrl,
  max: env.PG_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: resolveSslConfig(databaseUrl),
});

// Prevent an unhandled 'error' event from crashing the Node.js process if an idle
// PostgreSQL client unexpectedly disconnects (e.g. local DB restart).
pool.on('error', (err) => {
  logger.error('postgres', 'Unexpected idle client error in PG pool', {
    message: err.message,
  });
});

/**
 * Executes a parameterized SQL query through the shared pool and logs any
 * query taking longer than 100ms so bottlenecks are spotted early.
 *
 * Always pass user values via `params` ($1, $2, ...) instead of string
 * interpolation to prevent SQL injection and let Postgres reuse query plans.
 */
export async function query(text, params = []) {
  const start = process.hrtime.bigint();
  try {
    const result = await pool.query(text, params);
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;

    if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
      const compactSql = text.replace(/\s+/g, ' ').trim().slice(0, 160);
      logger.warn('postgres', 'Slow query detected', {
        durationMs: Number(durationMs.toFixed(2)),
        rowCount: result.rowCount,
        sql: compactSql,
      });
    }

    return result;
  } catch (err) {
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;
    const compactSql = text.replace(/\s+/g, ' ').trim().slice(0, 160);
    logger.error('postgres', 'Query execution failed', {
      durationMs: Number(durationMs.toFixed(2)),
      code: err.code,
      message: err.message,
      sql: compactSql,
    });
    throw err;
  }
}

/**
 * Executes multiple SQL statements atomically inside a single PostgreSQL transaction.
 *
 * WHY A TRANSACTION (BEGIN / COMMIT / ROLLBACK)?
 * Operations like onboarding an organization write to 3 tables at once:
 * `organizations`, `users`, and `audit_logs`. Without a transaction, if step 2
 * fails (e.g., duplicate email error 23505), step 1 would leave an orphaned
 * organization with zero users. Wrapping all steps in BEGIN ... COMMIT guarantees
 * "all-or-nothing" persistence: either every write succeeds or ROLLBACK undoes all of them.
 *
 * WHY pool.connect() + client.release()?
 * Calling pool.query() directly can dispatch queries across DIFFERENT connections in the
 * pool. A SQL transaction is scoped to ONE connection, so we check out a dedicated
 * `client` for the duration of the callback and always return it in `finally`.
 */
export async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error('postgres', 'Transaction ROLLBACK failed', {
        message: rollbackErr.message,
      });
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Idempotently guarantees recently introduced core columns exist even when an
 * API replica boots against an already-migrated PostgreSQL database.
 */
export async function ensureCoreSchemaColumns() {
  await query(`
    ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;
  `);
}

/**
 * Gracefully drains all active and idle PostgreSQL connections on server exit.
 */
export async function closePool() {
  await pool.end();
  logger.info('postgres', 'PostgreSQL connection pool closed');
}
