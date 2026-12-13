import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, pool } from './pool.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AI_MIGRATION_PATH = path.join(__dirname, 'migration_day09_pgvector.sql');
const DAY12_MIGRATION_PATH = path.join(__dirname, 'migration_day12_hitl_postmortem.sql');

/**
 * Safely applies Day 09's pgvector migration (`migration_day09_pgvector.sql`).
 * Checks `pg_available_extensions` first so Windows local Postgres setups without
 * pgvector receive clear instructions instead of an obscure SQL extension error.
 */
async function runAiMigration() {
  const client = await pool.connect();

  try {
    logger.info('migrate:ai', 'Checking PostgreSQL for pgvector extension support...');

    const extCheck = await client.query(
      `SELECT name, default_version, installed_version
       FROM pg_available_extensions
       WHERE name = 'vector';`
    );

    if (extCheck.rowCount === 0) {
      console.error(
        '\n[pgvector Not Installed on Target PostgreSQL]\n' +
          'The "vector" extension is not available on the PostgreSQL server in DATABASE_URL.\n\n' +
          'You have two easy options:\n' +
          '  Option A (Recommended — ~1 minute, zero C++ build):\n' +
          '    1. Create a free PostgreSQL database at https://neon.tech (pgvector is pre-installed).\n' +
          '    2. Paste the Neon connection string into DATABASE_URL in BOTH server/.env and worker/.env.\n' +
          '    3. Run `npm run db:migrate` followed by `npm run db:migrate:ai`.\n\n' +
          '  Option B (Local Windows PostgreSQL):\n' +
          '    Install pgvector for your PostgreSQL version (e.g. via pgvector Windows release DLL + vector.control),\n' +
          '    restart the PostgreSQL Windows service, and re-run `npm run db:migrate:ai`.\n'
      );
      process.exitCode = 1;
      return;
    }

    const sql = await fs.readFile(AI_MIGRATION_PATH, 'utf8');
    const day12Sql = await fs.readFile(DAY12_MIGRATION_PATH, 'utf8');

    logger.info(
      'migrate:ai',
      'Applying pgvector extension, VECTOR(384) columns, HNSW indexes, and Day 12 columns...'
    );
    await client.query('BEGIN');
    await client.query(sql);
    await client.query(day12Sql);
    await client.query('COMMIT');

    const colCheck = await client.query(`
      SELECT table_name, column_name, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (column_name = 'embedding' AND table_name IN ('incidents', 'runbook_chunks'))
          OR (column_name = 'postmortem_md' AND table_name = 'incidents')
        )
      ORDER BY table_name, column_name;
    `);

    const idxCheck = await client.query(`
      SELECT tablename, indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN ('idx_incidents_embedding_hnsw', 'idx_runbook_chunks_embedding_hnsw')
      ORDER BY tablename;
    `);

    logger.info('migrate:ai', 'pgvector migration completed successfully', {
      columns: colCheck.rows,
      indexes: idxCheck.rows,
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore if transaction was never opened
    }

    if (err.code === '42P01') {
      console.error(
        '\nBase tables (`incidents` / `runbook_chunks`) do not exist yet.\n' +
          'Run `npm run db:migrate` first, then run `npm run db:migrate:ai`.\n'
      );
    }

    logger.error('migrate:ai', 'pgvector migration failed', {
      code: err.code,
      message: err.message,
    });
    process.exitCode = 1;
  } finally {
    client.release();
    await closePool();
  }
}

runAiMigration();
