import { Router } from 'express';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { prefixKey, redis } from '../db/redis.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { generateApiKey } from '../utils/apiKey.js';

const router = Router();

// All API key management routes require a logged-in human JWT and strict org isolation.
router.use(requireAuth);

const createApiKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'API key name must be at least 2 characters')
    .max(80, 'API key name cannot exceed 80 characters'),
});

const keyIdParamSchema = z.string().uuid('Invalid API key ID');

/**
 * GET /api/v1/api-keys
 * Lists all API keys belonging to the authenticated user's organization.
 * Security: NEVER selects or returns `key_hash` or raw keys.
 */
router.get('/', async (req, res) => {
  const result = await query(
    `SELECT id, name, key_prefix, is_active, last_used_at, created_at
     FROM api_keys
     WHERE org_id = $1
     ORDER BY created_at DESC;`,
    [req.user.orgId]
  );

  return res.status(200).json({
    apiKeys: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      keyPrefix: row.key_prefix,
      isActive: row.is_active,
      lastUsedAt: row.last_used_at,
      createdAt: row.created_at,
    })),
  });
});

/**
 * POST /api/v1/api-keys (ADMIN only)
 * Generates a new Stripe-style scoped ingestion key (`aegis_live_<48_hex>`),
 * stores only its SHA-256 hash in PostgreSQL, logs API_KEY_CREATED, and returns
 * the raw key ONE time only.
 */
router.post('/', requireRole('ADMIN'), async (req, res) => {
  const { name } = createApiKeySchema.parse(req.body);
  const { rawKey, keyPrefix, keyHash } = generateApiKey();

  const createdKey = await withTransaction(async (client) => {
    const insertResult = await client.query(
      `INSERT INTO api_keys (org_id, name, key_prefix, key_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, org_id, name, key_prefix, is_active, last_used_at, created_at;`,
      [req.user.orgId, name, keyPrefix, keyHash]
    );
    const keyRow = insertResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'API_KEY_CREATED', 'API_KEY', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        keyRow.id,
        JSON.stringify({ name: keyRow.name, keyPrefix: keyRow.key_prefix }),
      ]
    );

    return keyRow;
  });

  return res.status(201).json({
    apiKey: {
      id: createdKey.id,
      orgId: createdKey.org_id,
      name: createdKey.name,
      keyPrefix: createdKey.key_prefix,
      isActive: createdKey.is_active,
      lastUsedAt: createdKey.last_used_at,
      createdAt: createdKey.created_at,
      rawKey,
    },
    warning: 'Copy this rawKey now. For security, it cannot be displayed again.',
  });
});

/**
 * DELETE /api/v1/api-keys/:id (ADMIN only)
 * Soft-revokes an API key (`is_active = FALSE`) inside PostgreSQL and
 * immediately deletes `aegisops:apikey:<keyHash>` from Redis Cloud so cached
 * ingestion permissions expire right away instead of lingering for up to 60s.
 */
router.delete('/:id', requireRole('ADMIN'), async (req, res) => {
  const keyId = keyIdParamSchema.parse(req.params.id);

  const revokedKey = await withTransaction(async (client) => {
    const updateResult = await client.query(
      `UPDATE api_keys
       SET is_active = FALSE
       WHERE id = $1 AND org_id = $2
       RETURNING id, name, key_prefix, key_hash, is_active;`,
      [keyId, req.user.orgId]
    );

    const row = updateResult.rows[0];
    if (!row) {
      throw new AppError(404, 'API key not found in your organization');
    }

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'API_KEY_REVOKED', 'API_KEY', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        row.id,
        JSON.stringify({ name: row.name, keyPrefix: row.key_prefix }),
      ]
    );

    return row;
  });

  // Immediately evict the active key entry from Redis Cloud cache.
  await redis.del(prefixKey(`apikey:${revokedKey.key_hash}`));

  return res.status(200).json({
    message: 'API key revoked successfully',
    apiKey: {
      id: revokedKey.id,
      name: revokedKey.name,
      keyPrefix: revokedKey.key_prefix,
      isActive: revokedKey.is_active,
    },
  });
});

export default router;
