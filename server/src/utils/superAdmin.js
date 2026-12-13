import { env } from '../config/env.js';

/**
 * Parses comma-separated SUPER_ADMIN_EMAILS into a normalized lowercase Set.
 */
export function parseSuperAdminEmails() {
  return new Set(
    String(env.SUPER_ADMIN_EMAILS || '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Returns true when the given email is explicitly configured as a Platform Super Admin.
 */
export function isSuperAdminEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return false;
  return parseSuperAdminEmails().has(normalized);
}
