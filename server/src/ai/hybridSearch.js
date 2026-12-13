import { query } from '../db/pool.js';
import { generateEmbedding, toPgVector } from './embeddings.js';

// Standard Reciprocal Rank Fusion (RRF) smoothing constant from Cormack et al. (2009).
// Using k = 60 dampens sharp differences at rank #1 vs #2 while boosting chunks
// that appear near the top of BOTH keyword and semantic result lists.
const RRF_K = 60;
const CANDIDATE_LIMIT = 15;
const VALID_MODES = new Set(['hybrid', 'keyword', 'semantic']);

const KEYWORD_CTE = `
  keyword_search AS (
    SELECT
      rc.id,
      rc.source_title,
      rc.source_type,
      rc.service_id,
      rc.content,
      rc.created_at,
      ts_rank_cd(rc.content_tsv, search_query.tsq) AS kw_score,
      ROW_NUMBER() OVER (
        ORDER BY ts_rank_cd(rc.content_tsv, search_query.tsq) DESC, rc.created_at DESC
      ) AS kw_rank
    FROM runbook_chunks rc
    CROSS JOIN search_query
    WHERE rc.org_id = $1
      -- Include chunks scoped to this service OR organization-wide runbooks (service_id IS NULL)
      AND ($3::uuid IS NULL OR rc.service_id = $3::uuid OR rc.service_id IS NULL)
      AND rc.content_tsv @@ search_query.tsq
    ORDER BY kw_score DESC, rc.created_at DESC
    LIMIT ${CANDIDATE_LIMIT}
  )
`;

const SEMANTIC_CTE = (vectorParam) => `
  semantic_search AS (
    SELECT
      rc.id,
      rc.source_title,
      rc.source_type,
      rc.service_id,
      rc.content,
      rc.created_at,
      -- pgvector \`<=>\` returns cosine distance [0..2]; subtracting from 1 gives similarity [0..1]
      (1 - (rc.embedding <=> ${vectorParam}::vector))::float8 AS similarity,
      ROW_NUMBER() OVER (
        ORDER BY rc.embedding <=> ${vectorParam}::vector ASC, rc.created_at DESC
      ) AS vec_rank
    FROM runbook_chunks rc
    WHERE rc.org_id = $1
      AND ($3::uuid IS NULL OR rc.service_id = $3::uuid OR rc.service_id IS NULL)
      AND rc.embedding IS NOT NULL
    ORDER BY rc.embedding <=> ${vectorParam}::vector ASC, rc.created_at DESC
    LIMIT ${CANDIDATE_LIMIT}
  )
`;

function buildRetrievalSql(mode) {
  const headlineExpr = (contentExpr) => `
    ts_headline(
      'english',
      ${contentExpr},
      (SELECT tsq FROM search_query),
      'StartSel=**, StopSel=**, MaxWords=40, MinWords=15'
    ) AS highlighted_snippet
  `;

  if (mode === 'keyword') {
    return `
      WITH search_query AS (
        SELECT websearch_to_tsquery('english', $2) AS tsq
      ),
      ${KEYWORD_CTE}
      SELECT
        k.id,
        k.source_title,
        k.source_type,
        k.service_id,
        k.content,
        k.created_at,
        k.kw_rank::int AS keyword_rank,
        k.kw_score::float8 AS keyword_score,
        NULL::int AS vector_rank,
        NULL::float8 AS semantic_similarity,
        -- Use 1.0 / ${RRF_K}.0 float division (integers would truncate to 0 in PostgreSQL)
        (1.0 / (${RRF_K}.0 + k.kw_rank))::float8 AS rrf_score,
        ${headlineExpr('k.content')}
      FROM keyword_search k
      ORDER BY rrf_score DESC, k.kw_score DESC, k.created_at DESC
      LIMIT $4;
    `;
  }

  if (mode === 'semantic') {
    return `
      WITH search_query AS (
        SELECT websearch_to_tsquery('english', $2) AS tsq
      ),
      ${SEMANTIC_CTE('$4')}
      SELECT
        s.id,
        s.source_title,
        s.source_type,
        s.service_id,
        s.content,
        s.created_at,
        NULL::int AS keyword_rank,
        NULL::float8 AS keyword_score,
        s.vec_rank::int AS vector_rank,
        s.similarity AS semantic_similarity,
        (1.0 / (${RRF_K}.0 + s.vec_rank))::float8 AS rrf_score,
        ${headlineExpr('s.content')}
      FROM semantic_search s
      ORDER BY rrf_score DESC, s.similarity DESC, s.created_at DESC
      LIMIT $5;
    `;
  }

  // Hybrid mode: FULL OUTER JOIN preserves chunks found by EITHER keyword search OR
  // semantic vector search, while chunks present in BOTH receive summed RRF scores.
  return `
    WITH search_query AS (
      SELECT websearch_to_tsquery('english', $2) AS tsq
    ),
    ${KEYWORD_CTE},
    ${SEMANTIC_CTE('$4')}
    SELECT
      COALESCE(k.id, s.id) AS id,
      COALESCE(k.source_title, s.source_title) AS source_title,
      COALESCE(k.source_type, s.source_type) AS source_type,
      COALESCE(k.service_id, s.service_id) AS service_id,
      COALESCE(k.content, s.content) AS content,
      COALESCE(k.created_at, s.created_at) AS created_at,
      k.kw_rank::int AS keyword_rank,
      k.kw_score::float8 AS keyword_score,
      s.vec_rank::int AS vector_rank,
      s.similarity AS semantic_similarity,
      (
        COALESCE(1.0 / (${RRF_K}.0 + k.kw_rank), 0.0) +
        COALESCE(1.0 / (${RRF_K}.0 + s.vec_rank), 0.0)
      )::float8 AS rrf_score,
      ${headlineExpr('COALESCE(k.content, s.content)')}
    FROM keyword_search k
    FULL OUTER JOIN semantic_search s ON k.id = s.id
    ORDER BY
      rrf_score DESC,
      COALESCE(s.similarity, 0.0) DESC,
      COALESCE(k.kw_score, 0.0) DESC,
      COALESCE(k.created_at, s.created_at) DESC
    LIMIT $5;
  `;
}

/**
 * Searches runbook chunks for an organization using PostgreSQL Hybrid RAG
 * (GIN tsvector Full-Text Search + HNSW pgvector cosine similarity merged
 * via Reciprocal Rank Fusion in a single SQL query).
 */
export async function hybridSearchRunbooks({
  orgId,
  queryText,
  serviceId = null,
  limit = 5,
  mode = 'hybrid',
}) {
  const cleanedQuery = String(queryText || '').trim();
  if (!cleanedQuery) {
    return [];
  }

  const normalizedMode = VALID_MODES.has(mode) ? mode : 'hybrid';
  const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 20);
  const scopedServiceId = serviceId || null;

  const sql = buildRetrievalSql(normalizedMode);
  let params;

  if (normalizedMode === 'keyword') {
    // Keyword-only skips ONNX embedding generation for zero-AI-overhead FTS testing.
    params = [orgId, cleanedQuery, scopedServiceId, safeLimit];
  } else {
    const queryEmbedding = await generateEmbedding(cleanedQuery);
    const vectorLiteral = toPgVector(queryEmbedding);
    params = [orgId, cleanedQuery, scopedServiceId, vectorLiteral, safeLimit];
  }

  const result = await query(sql, params);

  return result.rows.map((row) => {
    const rrfScore = Number(Number(row.rrf_score).toFixed(6));
    return {
      id: row.id,
      sourceTitle: row.source_title,
      sourceType: row.source_type,
      serviceId: row.service_id,
      content: row.content,
      highlightedSnippet: row.highlighted_snippet || row.content.slice(0, 260),
      keywordRank: row.keyword_rank,
      keywordScore: row.keyword_score !== null ? Number(row.keyword_score) : null,
      vectorRank: row.vector_rank,
      semanticSimilarity:
        row.semantic_similarity !== null
          ? Number(Number(row.semantic_similarity).toFixed(4))
          : null,
      rrfScore,
      rank: rrfScore,
      createdAt: row.created_at,
    };
  });
}
