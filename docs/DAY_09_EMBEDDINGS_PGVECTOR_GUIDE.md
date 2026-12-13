# Day 09 Guide: Local ONNX Embeddings (`all-MiniLM-L6-v2`) & `pgvector` Semantic Deduplication

Today we added **AI Layer 1 (Semantic Alert Deduplication)** so AegisOps automatically collapses differently worded error logs caused by the same underlying outage into **1 incident**.

---

## 1. What a 384-Dimensional Embedding Is

Computers cannot compare meaning using plain text equality (`"too many clients"` !== `"remaining connection slots are reserved"`).

An **embedding model** (`Xenova/all-MiniLM-L6-v2`) converts text into a list of **384 floating-point numbers**—coordinates pointing in a 384-dimensional meaning space:
- Sentences about **database connection exhaustion** cluster in the same direction.
- Sentences about **invalid Stripe webhook HMAC signatures** point in a completely different direction.

Because `@huggingface/transformers` runs the quantized ONNX model **locally inside Node.js**:
- Zero external API keys or embedding rate limits.
- Unit normalization (`normalize: true`) scales every vector to length `1.0`, making angle comparisons fast and consistent.

---

## 2. Cosine Distance (`<=>`) vs. Cosine Similarity (`1 - (a <=> b)`) in `pgvector`

In PostgreSQL `pgvector`, the `<=>` operator calculates **Cosine Distance** between two normalized vectors:
- **`0.0`** → Identical direction (exact same semantic meaning)
- **`1.0`** → Orthogonal / unrelated
- **`2.0`** → Opposite meaning

Because humans naturally think in **Similarity** (`1.0` = identical, `0.0` = unrelated), we compute:

```sql
1 - (embedding <=> $3::vector) AS similarity
```

And sort by **`ORDER BY embedding <=> $3::vector ASC LIMIT 1`** (lowest distance = highest similarity) so PostgreSQL can use our HNSW index!

---

## 3. What an HNSW Index Does

Without an index, finding the closest vector compares the incoming alert against **every single row** in `incidents` or `runbook_chunks` (slow `O(N)` sequential scan).

An **HNSW (Hierarchical Navigable Small World)** index (`USING hnsw (embedding vector_cosine_ops)`) builds a multi-layer skip-list graph of nearby vectors:
- Top layers jump across large regions of the vector space in huge hops.
- Bottom layers fine-tune onto the closest exact neighbors in **milliseconds (`O(log N)`)**, even across hundreds of thousands of rows.
- Unlike `IVFFlat`, HNSW requires zero manual training step and stays accurate as new alerts stream in continuously.

---

## 4. Why Stage 1 (Exact Signature) + Stage 2 (Semantic Vector) Beats Pure AI

1. **Stage 1 (`EXACT_SIGNATURE`) — 0ms AI overhead:** If 500 pods emit the *exact same* stack trace, our Day 06 normalized SHA-256 fingerprint matches immediately inside PostgreSQL without running ONNX inference at all.
2. **Stage 2 (`SEMANTIC_VECTOR`) — Handles wording variations:** Only on an exact-signature miss does the worker compute the 384d local embedding, acquire a service-scoped advisory lock (`pg_advisory_xact_lock`), and check active incidents from the last 30 minutes. Using `SEMANTIC_SIMILARITY_THRESHOLD` (default `0.46`, empirically calibrated on `Xenova/all-MiniLM-L6-v2` where paraphrased errors score ~`0.51–0.62` while unrelated crashes like Stripe HMAC or Redis connection failures stay <= `0.44`), matching alerts merge cleanly; otherwise, a new incident opens with its `embedding` saved for future alerts.
