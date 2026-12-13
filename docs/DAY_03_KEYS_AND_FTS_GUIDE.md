# Day 03 Guide: Scoped API Keys, Services & PostgreSQL Full-Text Search

Today we built the three data pipelines that feed AegisOps:
1. **Stripe-style Scoped Ingestion API Keys** (`aegis_live_...`)
2. **Services & Deployments Tracking** (`LEFT JOIN LATERAL`)
3. **Markdown Runbook Chunking & PostgreSQL Full-Text Search** (`TSVECTOR` + GIN)

---

## 1. Why API Keys Use Fast SHA-256 + 60s Redis Caching (Instead of `bcryptjs`)

On Day 02 we hashed user passwords with **`bcryptjs`** (intentionally slow ~80ms CPU). Today we hashed API keys with **SHA-256** (microseconds). Why the difference?

| Secret Type | Entropy | Hash Algorithm | Why? |
| :--- | :--- | :--- | :--- |
| **User Password** | Low (humans pick short/guessable words) | Slow `bcryptjs` + random salt | Slows down offline cracking even if a DB dump leaks |
| **API Key (`aegis_live_...`)** | High (24 random bytes = 192 bits) | Fast `SHA-256` + B-Tree lookup | Impossible to brute-force; ingestion bursts can't waste 80ms CPU per alert |

### How `requireApiKey` Uses Redis Cloud for Sub-2ms Auth
When an application sends 500 error logs in one second using `x-api-key`:
1. Express computes `sha256(rawKey)` in memory (no DB call yet).
2. `requireApiKey` checks Redis Cloud at **`aegisops:apikey:<keyHash>`**:
   - **Cache Hit (~1–5ms):** Attaches `req.orgId` and `req.apiKeyId` immediately without touching PostgreSQL.
   - **Cache Miss:** Queries PostgreSQL `WHERE key_hash = $1`, verifies `is_active = TRUE`, caches `{ id, orgId }` in Redis for **60 seconds**, and updates `last_used_at` asynchronously.
3. **Instant Revocation:** When an `ADMIN` runs `DELETE /api/v1/api-keys/:id`, Express sets `is_active = FALSE` in PostgreSQL **and** runs `DEL aegisops:apikey:<keyHash>` in Redis immediately—so a revoked key stops working right away rather than waiting 60 seconds.

---

## 2. Why RAG Systems Split Documents Into Overlapping Chunks

Suppose an engineering team uploads a 10-page `Database_Troubleshooting_Runbook.md` covering CPU spikes, deadlocks, PgBouncer pool exhaustion, and replica lag.

If we stored the entire file in **one giant row**:
- **Diluted search scores:** Mentioning `"timeout"` once on page 1 and `"PgBouncer"` on page 8 blurs relevance rankings.
- **Wasted AI context window:** On Day 11, our ReAct AI Agent only needs the exact 2–3 relevant troubleshooting paragraphs—not 10 unrelated pages.

Instead, [server/src/utils/chunker.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/utils/chunker.js) splits documents along Markdown headings and paragraphs (`maxChunkSize = 600`) with **100-character overlap**:

```text
Chunk 1: [ ... Section 2: ERR_POOL_EXHAUSTED symptoms ... Check PgBouncer stats ]
                                                           |--- 100 char overlap ---|
Chunk 2:                                        [ Check PgBouncer stats ... Run SHOW POOLS; ]
```

That overlap guarantees a heading or error code right before a numbered fix stays attached to the fix inside the next chunk.

---

## 3. How PostgreSQL `TSVECTOR`, `websearch_to_tsquery`, and GIN Beat `LIKE '%...%'`

### Why `LIKE '%ERR_POOL_EXHAUSTED%'` is slow
A leading `%` wildcard forces PostgreSQL to run a **Sequential Scan**—reading every character of every row one by one. At 100,000 runbook/postmortem chunks, that grinds the database down.

### How Full-Text Search works in PostgreSQL
1. **`content_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED`** (in [schema.sql](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/db/schema.sql)):
   - Automatically normalizes text on `INSERT` into stemmed dictionary tokens (**lexemes**), stripping filler words like *"the"*, *"is"*, and *"and"*:
     - `"restarting PgBouncer connections"` → `'connect':3 'pgbounc':2 'restart':1`
     - `"ERR_POOL_EXHAUSTED"` → `'err':1 'exhaust':3 'pool':2`
2. **GIN Index (`USING GIN (content_tsv)`):**
   - Just like the index at the back of a textbook, a **Generalized Inverted Index** maps every stemmed word directly to the list of row IDs containing it. Lookups jump straight to matching rows without scanning the table.
3. **`websearch_to_tsquery('english', $2)`:**
   - Converts raw user search queries (including underscores, quotes, or `-` exclusions) safely into a `tsquery` without throwing syntax errors on special characters.
4. **`ts_rank_cd` & `ts_headline`:**
   - `ts_rank_cd` ranks chunks by keyword density/proximity, and `ts_headline` wraps matching terms in `**...**` for clean search previews.

> On **Days 9–10**, we will combine this exact PostgreSQL keyword search (**GIN**) with **pgvector** semantic similarity (**HNSW**) using Reciprocal Rank Fusion (RRF) so AegisOps catches *both* exact error codes (`ERR_POOL_EXHAUSTED`) and conceptual questions (*"database connections running out under checkout traffic"*).
