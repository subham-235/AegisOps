import pg from 'pg';
import { env, requireEnv } from '../config/env.js';
import { logger } from '../utils/logger.js';

const { Pool } = pg;
const SLOW_QUERY_THRESHOLD_MS = 100;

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
    return isLocalhost ? false : { rejectUnauthorized: false };
  } catch {
    return false;
  }
}

const databaseUrl = requireEnv('DATABASE_URL');

/**
 * Compact PostgreSQL pool for the standalone worker (`max: 10`).
 *
 * WHY `max: 10` INSTEAD OF `50`?
 * The API server already holds up to 15 connections and BullMQ worker concurrency
 * is 5. Keeping the worker pool capped at 10 leaves plenty of room inside local
 * PostgreSQL's connection limit for pgAdmin, migrations, and API traffic.
 */
export const pool = new Pool({
  connectionString: databaseUrl,
  max: env.PG_POOL_MAX,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: resolveSslConfig(databaseUrl),
});

pool.on('error', (err) => {
  logger.error('worker:pg', 'Unexpected idle client error in worker PG pool', {
    message: err.message,
  });
});

export async function query(text, params = []) {
  const start = process.hrtime.bigint();
  try {
    const result = await pool.query(text, params);
    const durationMs = Number(process.hrtime.bigint() - start) / 1_000_000;

    if (durationMs > SLOW_QUERY_THRESHOLD_MS) {
      const compactSql = text.replace(/\s+/g, ' ').trim().slice(0, 160);
      logger.warn('worker:pg', 'Slow query detected', {
        durationMs: Number(durationMs.toFixed(2)),
        rowCount: result.rowCount,
        sql: compactSql,
      });
    }

    return result;
  } catch (err) {
    const compactSql = text.replace(/\s+/g, ' ').trim().slice(0, 160);
    logger.error('worker:pg', 'Query execution failed', {
      code: err.code,
      message: err.message,
      sql: compactSql,
    });
    throw err;
  }
}

/**
 * Wraps multi-step alert correlation and incident updates inside an atomic
 * PostgreSQL transaction (`BEGIN` / `COMMIT` / `ROLLBACK`).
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
      logger.error('worker:pg', 'Transaction ROLLBACK failed', {
        message: rollbackErr.message,
      });
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool() {
  await pool.end();
  logger.info('worker:pg', 'Worker PostgreSQL pool closed');
}
