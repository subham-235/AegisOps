import crypto from 'node:crypto';

const KEY_NAMESPACE = 'aegis_live_';

/**
 * Computes a deterministic one-way SHA-256 hex digest of an API key.
 *
 * WHY SHA-256 INSTEAD OF BCRYPT FOR API KEYS?
 * 1. Entropy: User passwords are short and predictable (low entropy), so they need
 *    intentionally slow, salted hashing (bcryptjs) to resist brute-force cracking.
 *    API keys generated with 24 random bytes (192 bits) have ~6.27e57 possibilities—
 *    impossible to guess or precompute with rainbow tables.
 * 2. Lookup & Speed: Alert ingestion endpoints receive bursts of telemetry where
 *    running bcrypt (~80ms CPU) on every request would bottleneck the event loop.
 *    SHA-256 runs in microseconds AND lets PostgreSQL look up `key_hash = $1` directly
 *    via a B-Tree unique index in O(log N) time.
 */
export function hashApiKey(rawKey) {
  return crypto.createHash('sha256').update(String(rawKey)).digest('hex');
}

/**
 * Generates a Stripe-style scoped ingestion API key (`aegis_live_<48_hex_chars>`).
 * Returns:
 *   - rawKey:    Shown to the ADMIN once on creation, never stored in Postgres.
 *   - keyPrefix: First 16 characters stored in plaintext for dashboard display.
 *   - keyHash:   SHA-256 digest stored in `api_keys.key_hash` for authentication.
 */
export function generateApiKey() {
  const randomHex = crypto.randomBytes(24).toString('hex');
  const rawKey = `${KEY_NAMESPACE}${randomHex}`;
  const keyPrefix = rawKey.slice(0, 16);
  const keyHash = hashApiKey(rawKey);

  return { rawKey, keyPrefix, keyHash };
}
