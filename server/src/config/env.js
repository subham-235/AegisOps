import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Resolve server/.env explicitly using import.meta.url so commands work whether
// executed from the repo root or from inside the server/ folder.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envPath });

// Ensure every Redis key always ends up prefixed with "aegisops:" (with trailing colon)
// so shared Redis Cloud instances never suffer key collisions across projects.
const rawPrefix = (process.env.REDIS_KEY_PREFIX || 'aegisops:').trim();
const normalizedPrefix = rawPrefix.endsWith(':') ? rawPrefix : `${rawPrefix}:`;

export const env = {
  PORT: Number(process.env.PORT) || 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  RUN_EMBEDDED_WORKER: process.env.RUN_EMBEDDED_WORKER === 'true',
  CORS_ORIGIN: process.env.CORS_ORIGIN?.trim() || '',
  CORS_ORIGINS: (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  DATABASE_URL: process.env.DATABASE_URL?.trim() || '',
  PG_POOL_MAX: Math.max(1, Number(process.env.PG_POOL_MAX) || 15),
  REDIS_URL: process.env.REDIS_URL?.trim() || '',
  REDIS_KEY_PREFIX: normalizedPrefix,
  JWT_ACCESS_SECRET:
    process.env.JWT_ACCESS_SECRET?.trim() || process.env.JWT_SECRET?.trim() || '',
  JWT_REFRESH_SECRET:
    process.env.JWT_REFRESH_SECRET?.trim() || process.env.JWT_SECRET?.trim() || '',
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN?.trim() || '15m',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN?.trim() || '7d',
  INGEST_RATE_LIMIT_MAX: Number(process.env.INGEST_RATE_LIMIT_MAX) || 120,
  INGEST_RATE_LIMIT_WINDOW_MS: Number(process.env.INGEST_RATE_LIMIT_WINDOW_MS) || 60_000,
  GROQ_API_KEY: process.env.GROQ_API_KEY?.trim() || '',
  GROQ_MODEL: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
  SUPER_ADMIN_EMAILS: process.env.SUPER_ADMIN_EMAILS?.trim() || '',
};

/**
 * Returns true when GROQ_API_KEY holds a non-empty real key (not the .env.example placeholder).
 */
export function hasGroqApiKey() {
  const key = env.GROQ_API_KEY;
  return Boolean(key && key !== 'your_groq_api_key_here' && !key.startsWith('REPLACE_WITH'));
}

/**
 * Validates that a required environment variable is present before initializing
 * an external connection or cryptographic signer. Prevents drivers (like ioredis or pg)
 * from silently falling back to unexpected defaults when .env is incomplete.
 */
export function requireEnv(name) {
  const value = env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable "${name}". ` +
        `Copy server/.env.example to server/.env and fill in your credentials.`
    );
  }
  return value;
}
