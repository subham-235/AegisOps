import { env, pipeline } from '@huggingface/transformers';
import { logger } from '../utils/logger.js';
import { stripDynamicNoise } from '../utils/normalizer.js';

if (process.env.HF_HOME) {
  env.cacheDir = process.env.HF_HOME;
}

export const EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDING_DIMENSIONS = 384;
const MAX_INPUT_CHARS = 1_000;

// Store the initialization Promise itself so multiple concurrent worker jobs
// calling generateEmbedding() on startup share ONE ONNX model instance in memory
// instead of loading the model 5 times.
let extractorPromise = null;

async function getExtractor() {
  if (!extractorPromise) {
    logger.info('ai:embeddings', `Loading local ONNX model (${EMBEDDING_MODEL})...`);
    extractorPromise = pipeline('feature-extraction', EMBEDDING_MODEL).catch((err) => {
      extractorPromise = null;
      throw err;
    });
  }
  return extractorPromise;
}

/**
 * Combines service name, noise-stripped error message, and up to the top 2
 * stack frames so embeddings focus on failure semantics rather than per-request
 * timestamps, UUIDs, IP addresses, or numeric IDs.
 */
export function buildAlertEmbeddingText(service, message, stackTrace) {
  const cleanedService = String(service || '').trim();
  const cleanedMessage = stripDynamicNoise(message);

  let topFrames = [];
  if (stackTrace) {
    const lines = String(stackTrace)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const atFrames = lines.filter((line) => /^at\s+/i.test(line));
    const candidates =
      atFrames.length > 0 ? atFrames : lines.length > 1 ? lines.slice(1) : lines;
    topFrames = candidates.slice(0, 2).map(stripDynamicNoise);
  }

  return [cleanedService, cleanedMessage, ...topFrames]
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_INPUT_CHARS);
}

/**
 * Generates a 384-dimensional unit-normalized embedding array locally via ONNX.
 *
 * WHY `{ pooling: 'mean', normalize: true }`?
 * - `pooling: 'mean'` averages token vectors across the whole sentence into one
 *   fixed 384d vector regardless of message length.
 * - `normalize: true` scales the vector to unit L2 length (||v|| = 1), which
 *   makes PostgreSQL's pgvector cosine distance (`<=>`) fast and mathematically
 *   consistent (`similarity = 1 - (a <=> b)` in [-1, 1], typically [0, 1]).
 */
export async function generateEmbedding(text) {
  const cleaned = String(text || '').trim().slice(0, MAX_INPUT_CHARS);
  if (!cleaned) {
    throw new Error('Cannot generate embedding for empty text');
  }

  const extractor = await getExtractor();
  const output = await extractor(cleaned, {
    pooling: 'mean',
    normalize: true,
  });

  const vector = Array.from(output.data);
  if (vector.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `Expected ${EMBEDDING_DIMENSIONS}-dim embedding, got ${vector.length}`
    );
  }

  return vector;
}

/**
 * Formats a 384-element JS float array into pgvector's string literal syntax
 * (`'[0.0123,-0.0456,...]'`) for parameterized `$N::vector` SQL queries.
 */
export function toPgVector(embeddingArray) {
  if (!Array.isArray(embeddingArray) || embeddingArray.length !== EMBEDDING_DIMENSIONS) {
    throw new Error(
      `toPgVector expected an array of ${EMBEDDING_DIMENSIONS} numbers`
    );
  }

  const formatted = embeddingArray.map((value) => {
    const num = Number(value);
    if (!Number.isFinite(num)) {
      throw new Error('Embedding contains non-finite number');
    }
    return num;
  });

  return `[${formatted.join(',')}]`;
}
