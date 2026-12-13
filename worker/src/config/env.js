import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

// Resolve worker/.env explicitly using import.meta.url so commands work whether
// invoked from the repo root or from inside worker/.
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const envPath = path.resolve(__dirname, '../../.env');

dotenv.config({ path: envPath });

const rawPrefix = (process.env.REDIS_KEY_PREFIX || 'aegisops:').trim();
const normalizedPrefix = rawPrefix.endsWith(':') ? rawPrefix : `${rawPrefix}:`;

export const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL: process.env.DATABASE_URL?.trim() || '',
  PG_POOL_MAX: Math.max(1, Number(process.env.PG_POOL_MAX) || 10),
  WORKER_CONCURRENCY: Math.max(1, Number(process.env.WORKER_CONCURRENCY) || 5),
  REDIS_URL: process.env.REDIS_URL?.trim() || '',
  REDIS_KEY_PREFIX: normalizedPrefix,
  GROQ_API_KEY: process.env.GROQ_API_KEY?.trim() || '',
  GROQ_MODEL: process.env.GROQ_MODEL?.trim() || 'llama-3.3-70b-versatile',
  SMTP_HOST: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
  SMTP_PORT: Number(process.env.SMTP_PORT) || 465,
  SMTP_USER: process.env.SMTP_USER?.trim() || '',
  SMTP_PASS: process.env.SMTP_PASS?.trim() || '',
  EMAIL_FROM: process.env.EMAIL_FROM?.trim() || 'AegisOps Alerts <noreply@aegisops.local>',
  APP_BASE_URL: process.env.APP_BASE_URL?.trim() || 'http://localhost:8080',
};

/**
 * Returns true when GROQ_API_KEY holds a non-empty real key (not the .env.example placeholder).
 */
export function hasGroqApiKey() {
  const key = env.GROQ_API_KEY;
  return Boolean(key && key !== 'your_groq_api_key_here' && !key.startsWith('REPLACE_WITH'));
}

/**
 * Validates that a required environment variable is configured before connecting
 * to PostgreSQL or Redis Cloud.
 */
export function requireEnv(name) {
  const value = env[name];
  if (!value) {
    throw new Error(
      `Missing required environment variable "${name}". ` +
        `Copy worker/.env.example to worker/.env and copy DATABASE_URL & REDIS_URL from server/.env.`
    );
  }
  return value;
}
