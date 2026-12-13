import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env, requireEnv } from '../config/env.js';

/**
 * Converts a duration string like "15m", "7d", "12h", or "60s" into integer
 * seconds so Redis TTL (EX) matches JWT expiration cleanly.
 */
export function parseDurationToSeconds(duration, fallbackSeconds = 604_800) {
  if (typeof duration === 'number' && Number.isFinite(duration)) {
    return Math.max(1, Math.floor(duration));
  }

  const raw = String(duration || '').trim();
  const match = raw.match(/^(\d+)\s*([smhd])?$/i);
  if (!match) {
    return fallbackSeconds;
  }

  const value = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  const multipliers = { s: 1, m: 60, h: 3_600, d: 86_400 };
  return value * multipliers[unit];
}

export const REFRESH_TOKEN_TTL_SECONDS = parseDurationToSeconds(
  env.JWT_REFRESH_EXPIRES_IN,
  7 * 24 * 60 * 60
);

/**
 * Signs a short-lived access JWT (default 15m) carrying tenant + RBAC claims.
 * API routes read req.user directly from this signed token without hitting
 * PostgreSQL on every request.
 */
export function signAccessToken({ userId, orgId, role, email, name }) {
  const secret = requireEnv('JWT_ACCESS_SECRET');
  return jwt.sign(
    { userId, orgId, role, email, name: name || undefined, type: 'access' },
    secret,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
  );
}

/**
 * Signs a longer-lived refresh JWT (default 7d) with a unique `jti` ID.
 * Including `jti` guarantees each login generates a brand-new refresh token
 * even if called twice within the same second.
 */
export function signRefreshToken({ userId, orgId }) {
  const secret = requireEnv('JWT_REFRESH_SECRET');
  return jwt.sign(
    { userId, orgId, jti: crypto.randomUUID(), type: 'refresh' },
    secret,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN }
  );
}

export function verifyAccessToken(token) {
  const secret = requireEnv('JWT_ACCESS_SECRET');
  const payload = jwt.verify(token, secret);
  if (payload.type !== 'access') {
    throw new jwt.JsonWebTokenError('Invalid access token type');
  }
  return payload;
}

export function verifyRefreshToken(token) {
  const secret = requireEnv('JWT_REFRESH_SECRET');
  const payload = jwt.verify(token, secret);
  if (payload.type !== 'refresh') {
    throw new jwt.JsonWebTokenError('Invalid refresh token type');
  }
  return payload;
}

/**
 * Hashes a refresh token with SHA-256 before storing in Redis.
 * Storing only the hash prevents raw session tokens from leaking if Redis memory
 * or snapshots are ever inspected.
 */
export function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Constant-time string comparison to prevent timing attacks when validating
 * stored refresh token hashes.
 */
export function hashesMatch(hashA, hashB) {
  if (!hashA || !hashB) {
    return false;
  }
  const bufA = Buffer.from(hashA, 'utf8');
  const bufB = Buffer.from(hashB, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
