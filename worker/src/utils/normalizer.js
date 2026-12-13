import crypto from 'node:crypto';

/**
 * Strips dynamic runtime noise (timestamps, UUIDs, IPs, hex memory addresses,
 * line/column numbers, and numeric IDs) from an error string while preserving
 * the underlying error type and structure.
 *
 * Replacement order matters: ISO timestamps, UUIDs, IPs, and hex pointers are
 * matched BEFORE generic numbers so digits inside dates/UUIDs/IPs do not get
 * partially replaced first.
 */
export function stripDynamicNoise(input) {
  if (!input) {
    return '';
  }

  return String(input)
    .replace(
      /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/gi,
      '<TIMESTAMP>'
    )
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi,
      '<UUID>'
    )
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<IP>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<HEX>')
    .replace(/:(\d+):(\d+)\b/g, ':<LINE>:<COL>')
    .replace(/:(\d+)(?=\)|\s|$)/g, ':<LINE>')
    .replace(/#\d+\b/g, '#<NUM>')
    .replace(/([:=]\s*)\d+\b/g, '$1<NUM>')
    .replace(/\b\d+\b/g, '<NUM>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts and normalizes up to the top 3 stack frames from a stack trace.
 */
function extractTopStackFrames(stackTrace) {
  if (!stackTrace) {
    return [];
  }

  const lines = String(stackTrace)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return [];
  }

  // Prefer explicit stack frame lines (e.g. JS/Java "at ..." frames); otherwise
  // drop a repeated error header line if present and take the top 3 lines.
  const atFrames = lines.filter((line) => /^at\s+/i.test(line));
  const candidateLines =
    atFrames.length > 0 ? atFrames : lines.length > 1 ? lines.slice(1) : lines;

  return candidateLines.slice(0, 3).map(stripDynamicNoise);
}

/**
 * Generates a deterministic fingerprint (`sig_<24_hex_chars>`) for an alert.
 *
 * WHY EXACT-FINGERPRINT DEDUPLICATION + DAY 09 VECTOR SIMILARITY?
 * Today, deterministic SHA-256 fingerprinting collapses bursts of identical
 * crashes (even when user_id=4819 vs user_id=9012 or timestamps change) into
 * ONE PostgreSQL incident in <1ms with zero AI API cost.
 * On Day 09, we will layer `pgvector` semantic embeddings on top so differently
 * worded exceptions describing the same root outage correlate too!
 */
export function normalizeAlertSignature(service, message, stackTrace) {
  const normalizedService = String(service || '').trim().toLowerCase();
  const normalizedMessage = stripDynamicNoise(message);
  const topFrames = extractTopStackFrames(stackTrace);

  const canonicalInput = [
    normalizedService,
    normalizedMessage,
    ...topFrames,
  ].join('\n');

  const digest = crypto
    .createHash('sha256')
    .update(canonicalInput)
    .digest('hex');

  return `sig_${digest.slice(0, 24)}`;
}
