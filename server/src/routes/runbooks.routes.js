import { Router } from 'express';
import { z } from 'zod';

import { generateEmbedding, toPgVector } from '../ai/embeddings.js';
import { hybridSearchRunbooks } from '../ai/hybridSearch.js';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { chunkMarkdownText } from '../utils/chunker.js';

const router = Router();

// All runbook endpoints require authentication and enforce strict org_id isolation.
router.use(requireAuth);

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const uploadRunbookSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, 'Runbook title must be at least 2 characters')
    .max(150, 'Runbook title cannot exceed 150 characters'),
  serviceId: z
    .string()
    .uuid('serviceId must be a valid UUID')
    .optional()
    .nullable()
    .transform((val) => val || null),
  content: z
    .string()
    .trim()
    .min(10, 'Runbook content must be at least 10 characters'),
});

const searchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Search query "q" is required').max(300),
  mode: z.enum(['hybrid', 'keyword', 'semantic']).optional().default('hybrid'),
  serviceId: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val ? val : null))
    .refine((val) => val === null || UUID_REGEX.test(val), {
      message: 'serviceId must be a valid UUID',
    }),
  limit: z.coerce.number().int().min(1).max(20).optional().default(5),
});

/**
 * POST /api/v1/runbooks (ADMIN or RESPONDER)
 * Splits Markdown troubleshooting content into overlapping chunks, computes a local
 * 384d ONNX embedding per chunk, and stores both content + vector in `runbook_chunks`
 * inside a single PostgreSQL transaction.
 *
 * Notice `content_tsv` is populated automatically by PostgreSQL's GENERATED ALWAYS AS
 * (to_tsvector('english', content)) STORED column while HNSW indexes `embedding`.
 */
router.post('/', requireRole('ADMIN', 'RESPONDER'), async (req, res) => {
  const { title, serviceId, content } = uploadRunbookSchema.parse(req.body);
  const chunks = chunkMarkdownText(content, { maxChunkSize: 600, overlap: 100 });

  if (chunks.length === 0) {
    throw new AppError(400, 'Runbook content produced no indexable text chunks');
  }

  // Compute local ONNX embeddings BEFORE opening the PostgreSQL transaction
  // so CPU inference never holds database locks or pool connections open.
  const embeddedChunks = [];
  for (const chunkContent of chunks) {
    const vector = await generateEmbedding(chunkContent);
    embeddedChunks.push({
      content: chunkContent,
      vectorLiteral: toPgVector(vector),
    });
  }

  const insertedChunks = await withTransaction(async (client) => {
    if (serviceId) {
      const serviceCheck = await client.query(
        `SELECT id
         FROM services
         WHERE id = $1 AND org_id = $2
         LIMIT 1;`,
        [serviceId, req.user.orgId]
      );
      if (serviceCheck.rowCount === 0) {
        throw new AppError(404, 'Target service not found in your organization');
      }
    }

    // Build a single parameterized multi-row INSERT so all chunks + vectors insert in one round-trip.
    const values = [];
    const placeholders = embeddedChunks.map((chunk, index) => {
      const offset = index * 5;
      values.push(req.user.orgId, serviceId, title, chunk.content, chunk.vectorLiteral);
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}, 'RUNBOOK', $${offset + 4}, $${offset + 5}::vector)`;
    });

    const insertResult = await client.query(
      `INSERT INTO runbook_chunks (org_id, service_id, source_title, source_type, content, embedding)
       VALUES ${placeholders.join(', ')}
       RETURNING id, org_id, service_id, source_title, source_type, content, created_at;`,
      values
    );

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'RUNBOOK_UPLOADED', 'RUNBOOK', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        serviceId,
        JSON.stringify({
          title,
          serviceId,
          chunkCount: insertResult.rowCount,
          embeddedCount: insertResult.rowCount,
        }),
      ]
    );

    return insertResult.rows;
  });

  return res.status(201).json({
    title,
    sourceType: 'RUNBOOK',
    serviceId,
    chunkCount: insertedChunks.length,
    embeddedCount: insertedChunks.length,
    chunks: insertedChunks.map((row) => ({
      id: row.id,
      sourceTitle: row.source_title,
      sourceType: row.source_type,
      serviceId: row.service_id,
      content: row.content,
      createdAt: row.created_at,
    })),
  });
});

/**
 * GET /api/v1/runbooks
 * Lists uploaded runbooks and postmortems grouped by source_title and source_type.
 */
router.get('/', async (req, res) => {
  const result = await query(
    `SELECT
       source_title,
       source_type,
       COUNT(*)::int   AS chunk_count,
       MAX(created_at) AS uploaded_at
     FROM runbook_chunks
     WHERE org_id = $1
     GROUP BY source_title, source_type
     ORDER BY uploaded_at DESC;`,
    [req.user.orgId]
  );

  return res.status(200).json({
    runbooks: result.rows.map((row) => ({
      sourceTitle: row.source_title,
      sourceType: row.source_type,
      chunkCount: row.chunk_count,
      uploadedAt: row.uploaded_at,
    })),
  });
});

/**
 * GET /api/v1/runbooks/search?q=...&mode=hybrid&serviceId=...&limit=5
 * Hybrid RAG retrieval endpoint merging GIN `tsvector` keyword FTS and HNSW
 * `pgvector` semantic similarity via Reciprocal Rank Fusion (RRF).
 */
router.get('/search', async (req, res) => {
  const { q, mode, serviceId, limit } = searchQuerySchema.parse(req.query);

  const results = await hybridSearchRunbooks({
    orgId: req.user.orgId,
    queryText: q,
    serviceId,
    limit,
    mode,
  });

  return res.status(200).json({
    success: true,
    query: q,
    mode,
    count: results.length,
    resultCount: results.length,
    results,
  });
});

/**
 * DELETE /api/v1/runbooks/:title (ADMIN only)
 * Removes all chunks matching `source_title` inside the caller's organization.
 */
router.delete('/:title', requireRole('ADMIN'), async (req, res) => {
  const title = String(req.params.title || '').trim();
  if (!title) {
    throw new AppError(400, 'Runbook title parameter is required');
  }

  const deletedCount = await withTransaction(async (client) => {
    const deleteResult = await client.query(
      `DELETE FROM runbook_chunks
       WHERE org_id = $1 AND source_title = $2
       RETURNING id;`,
      [req.user.orgId, title]
    );

    if (deleteResult.rowCount === 0) {
      throw new AppError(404, `Runbook "${title}" not found in your organization`);
    }

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'RUNBOOK_DELETED', 'RUNBOOK', NULL, $3::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        JSON.stringify({ title, deletedChunks: deleteResult.rowCount }),
      ]
    );

    return deleteResult.rowCount;
  });

  return res.status(200).json({
    message: 'Runbook deleted successfully',
    title,
    deletedChunks: deletedCount,
  });
});

export default router;
