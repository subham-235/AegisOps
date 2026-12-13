/**
 * Day 10 Backfill Script: Generates 384-dimensional local ONNX embeddings
 * (`Xenova/all-MiniLM-L6-v2`) for any older rows in `runbook_chunks` where
 * `embedding IS NULL` so runbooks uploaded on Day 03/08 work with Hybrid RAG.
 *
 * Run from `server/`:
 *   npm run backfill:runbooks
 */

import { generateEmbedding, toPgVector } from '../ai/embeddings.js';
import { closePool, query } from '../db/pool.js';
import { logger } from '../utils/logger.js';

async function backfillRunbookEmbeddings() {
  logger.info('backfill', 'Scanning runbook_chunks for rows missing 384d embeddings...');

  const pendingRes = await query(
    `SELECT id, source_title, content
     FROM runbook_chunks
     WHERE embedding IS NULL
     ORDER BY created_at ASC;`
  );

  if (pendingRes.rowCount === 0) {
    logger.info(
      'backfill',
      'All runbook chunks already have embeddings. Nothing to backfill.'
    );
    return;
  }

  logger.info('backfill', `Found ${pendingRes.rowCount} chunk(s) to embed.`);

  let updatedCount = 0;
  for (const row of pendingRes.rows) {
    const vector = await generateEmbedding(row.content);
    const vectorLiteral = toPgVector(vector);

    await query(
      `UPDATE runbook_chunks
       SET embedding = $1::vector
       WHERE id = $2;`,
      [vectorLiteral, row.id]
    );
    updatedCount += 1;
  }

  logger.info('backfill', 'Runbook embedding backfill complete', {
    updatedCount,
  });
}

backfillRunbookEmbeddings()
  .catch((err) => {
    logger.error('backfill', 'Failed to backfill runbook embeddings', {
      message: err.message,
      stack: err.stack,
    });
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool().catch(() => {});
  });
