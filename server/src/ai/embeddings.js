import { env, pipeline } from '@huggingface/transformers';
import { logger } from '../utils/logger.js';

if (process.env.HF_HOME) {
  env.cacheDir = process.env.HF_HOME;
}

export const EMBEDDING_MODEL = 'Xenova/all-MiniLM-L6-v2';
export const EMBEDDING_DIMENSIONS = 384;
const MAX_INPUT_CHARS = 1_000;

// Cache the pending pipeline Promise so concurrent requests share ONE loaded
// local ONNX model in memory.
let extractorPromise = null;

function stripDynamicNoise(input) {
  if (!input) return '';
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
 * Combines service name, noise-stripped error message, and top 2 stack frames
 * for consistent 384d alert vector generation.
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
 * Generates a 384-dimensional unit-normalized embedding array locally via ONNX
 * (`Xenova/all-MiniLM-L6-v2`). Unit normalization lets pgvector `<=>` (cosine
 * distance) measure semantic similarity reliably with zero external API calls.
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
 * Formats a 384d JS array into PostgreSQL pgvector literal syntax `'[0.1,-0.2,...]'`.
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
