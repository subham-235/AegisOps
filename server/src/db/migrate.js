import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closePool, pool } from './pool.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

/**
 * Applies server/src/db/schema.sql inside a single PostgreSQL transaction.
 *
 * WHY A TRANSACTION (BEGIN / COMMIT / ROLLBACK)?
 * If any DDL statement fails halfway through, PostgreSQL rolls back the entire
 * migration cleanly instead of leaving half-created tables behind.
 */
async function runMigration() {
  const sql = await fs.readFile(SCHEMA_PATH, 'utf8');
  const client = await pool.connect();

  try {
    logger.info('migrate', 'Starting PostgreSQL schema migration...');
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');

    const { rows } = await client.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name;
    `);

    logger.info('migrate', 'Migration completed successfully', {
      tableCount: rows.length,
      tables: rows.map((row) => row.table_name),
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      logger.error('migrate', 'Rollback failed after migration error', {
        message: rollbackErr.message,
      });
    }

    logger.error('migrate', 'Migration failed and was rolled back', {
      code: err.code,
      message: err.message,
    });
    console.error(
      '\nTroubleshooting tips:\n' +
        '  1. Make sure PostgreSQL is running on Windows.\n' +
        '  2. Confirm you created the empty "aegisops" database in pgAdmin 4.\n' +
        '  3. Verify DATABASE_URL in server/.env matches your Postgres password & port.\n'
    );
    process.exitCode = 1;
  } finally {
    // Always return the client to the pool and shut down the pool so Node exits cleanly.
    client.release();
    await closePool();
  }
}

runMigration();
