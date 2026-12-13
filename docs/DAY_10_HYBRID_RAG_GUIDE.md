# Day 10 Guide: Hybrid RAG Search (`tsvector` + `pgvector` + Reciprocal Rank Fusion)

## 1. Why Vector Search Alone Fails in Production SRE Systems

Semantic vector embeddings (`Xenova/all-MiniLM-L6-v2`) understand **meaning** — they know that *"database running out of available client slots"* is closely related to *"PostgreSQL connection pool exhausted"*.

However, vector-only search struggles with **exact technical identifiers**:
- Error constants like `ERR_POOL_EXHAUSTED` or `ECONNRESET`
- Tool names like `PgBouncer`, `SHOW POOLS;`, or `pg_stat_activity`
- HTTP codes or config keys like `default_pool_size` or `504`

Conversely, keyword-only Full-Text Search (`tsvector`) matches exact tokens cleanly, **but returns 0 results** when a responder searches using a different phrasing than the author wrote in the runbook.

**Hybrid RAG** runs **both** retrieval engines together so you get exact token precision *and* conceptual recall.

---

## 2. Why Reciprocal Rank Fusion (RRF) Beats Manual Weight Tuning

A naive hybrid formula tries to add raw scores together (`0.7 * cosine_sim + 0.3 * ts_rank_cd`). That breaks easily because:
- Cosine similarity always lives nicely in `0.0 .. 1.0`.
- PostgreSQL `ts_rank_cd` is unbounded (`0.05`, `0.38`, `4.2`, etc.) depending on document length and word frequency.

**Reciprocal Rank Fusion (RRF)** solves this without needing score normalization or fragile manual tuning weights. Instead of looking at raw scores, RRF looks only at each result's **rank position** (`#1, #2, #3, ...`) inside each search list:

$$\text{rrf\_score}(d) = \text{COALESCE}\left(\frac{1}{60 + \text{kw\_rank}(d)}, 0\right) + \text{COALESCE}\left(\frac{1}{60 + \text{vec\_rank}(d)}, 0\right)$$

### Why `k = 60`?
- If `k` were `0`, rank `#1` (`1/1 = 1.0`) would overpower rank `#2` (`1/2 = 0.5`) too aggressively.
- `k = 60` (standard from Cormack et al.) smooths out top ranks (`#1 -> 0.01639`, `#2 -> 0.01613`, `#3 -> 0.01587`) while still giving a **massive combined boost** (`0.01639 + 0.01639 = 0.03279`) when a chunk ranks high in **both** keyword and vector search.
- Notice inside PostgreSQL SQL we explicitly write `1.0 / (60.0 + rank)` because `1 / (60 + integer)` performs integer division (`0`)!

---

## 3. Single-Query PostgreSQL Execution (CTEs + `FULL OUTER JOIN`)

Instead of executing two separate network round-trips and merging arrays in Node.js, [hybridSearch.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/ai/hybridSearch.js) executes the entire pipeline inside PostgreSQL:

1. **`keyword_search` CTE:** Filters `runbook_chunks` by `org_id` + optional `service_id`, uses `websearch_to_tsquery('english', $2)`, ranks via `ts_rank_cd(content_tsv, ...)`, assigns `ROW_NUMBER()` as `kw_rank`, and takes the top 15 candidates.
2. **`semantic_search` CTE:** Measures `1 - (embedding <=> $4::vector)` via HNSW cosine distance, assigns `ROW_NUMBER()` as `vec_rank`, and takes the top 15 candidates.
3. **`FULL OUTER JOIN` on `id`:** Preserves chunks found by *either* pipeline (not just the intersection!). Any chunk missing from one side uses `COALESCE(..., 0.0)` so both exact matches and paraphrased vector matches rank cleanly.
