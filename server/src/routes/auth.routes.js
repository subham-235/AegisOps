import crypto from 'node:crypto';
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { prefixKey, runRedisCommand } from '../db/redis.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';
import { logger } from '../utils/logger.js';
import { isSuperAdminEmail } from '../utils/superAdmin.js';
import {
  hashesMatch,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/jwt.js';

const router = Router();

const BCRYPT_SALT_ROUNDS = 10;

const registerOrgSchema = z.object({
  orgName: z.string().trim().min(2, 'Organization name must be at least 2 characters').max(80),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z
    .string()
    .trim()
    .email('Please provide a valid email address')
    .transform((val) => val.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z
    .string()
    .trim()
    .email('Please provide a valid email address')
    .transform((val) => val.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  orgName: z.string().trim().max(80).optional(),
  inviteCode: z.string().trim().max(64).optional(),
});

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Please provide a valid email address')
    .transform((val) => val.toLowerCase()),
  password: z.string().min(1, 'Password is required'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

function buildSlugBase(orgName) {
  const cleaned = orgName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'org';
}

function formatUser(row) {
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    email: row.email,
    role: row.role,
    isSuperAdmin: isSuperAdminEmail(row.email),
    emailNotificationsEnabled:
      row.email_notifications_enabled !== undefined
        ? Boolean(row.email_notifications_enabled)
        : true,
    createdAt: row.created_at,
  };
}

function formatOrg(row) {
  return {
    id: row.org_id || row.id,
    name: row.org_name || row.name,
    slug: row.org_slug || row.slug,
    createdAt: row.org_created_at || row.created_at,
  };
}

/**
 * Stores SHA-256(refreshToken) in Redis Cloud under `aegisops:refresh:<userId>`.
 * Keeping active refresh tokens in Redis lets us revoke sessions immediately
 * on logout or rotation, even though JWTs themselves are stateless.
 */
async function storeRefreshToken(userId, refreshToken) {
  const key = prefixKey(`refresh:${userId}`);
  const tokenHash = hashRefreshToken(refreshToken);

  try {
    // Bounded Redis write so brief Redis Cloud reconnects never stall login or
    // registration until NGINX throws a 60s 504 Gateway Timeout.
    await runRedisCommand(
      (client) => client.set(key, tokenHash, 'EX', REFRESH_TOKEN_TTL_SECONDS),
      1500
    );
  } catch (err) {
    logger.warn('auth', 'Could not store refresh token in Redis Cloud; continuing login', {
      userId,
      message: err.message,
    });
  }
}

/**
 * Shared atomic helper creating a new organization, its founding ADMIN user,
 * and an ORG_CREATED audit trail entry inside one PostgreSQL transaction.
 */
async function createOrganizationAndAdmin({ orgName, name, email, passwordHash }) {
  return withTransaction(async (client) => {
    const baseSlug = buildSlugBase(orgName);
    const existingSlug = await client.query(
      'SELECT 1 FROM organizations WHERE slug = $1 LIMIT 1;',
      [baseSlug]
    );

    const finalSlug =
      existingSlug.rowCount > 0
        ? `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`
        : baseSlug;

    const orgResult = await client.query(
      `INSERT INTO organizations (name, slug)
       VALUES ($1, $2)
       RETURNING id, name, slug, created_at;`,
      [orgName, finalSlug]
    );
    const createdOrg = orgResult.rows[0];

    const userResult = await client.query(
      `INSERT INTO users (org_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, 'ADMIN')
       RETURNING id, org_id, name, email, role, email_notifications_enabled, created_at;`,
      [createdOrg.id, name, email, passwordHash]
    );
    const createdUser = userResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'ORG_CREATED', 'ORGANIZATION', $3, $4::jsonb);`,
      [
        createdOrg.id,
        createdUser.id,
        createdOrg.id,
        JSON.stringify({
          orgName: createdOrg.name,
          slug: createdOrg.slug,
          adminEmail: createdUser.email,
        }),
      ]
    );

    return { organization: createdOrg, user: createdUser };
  });
}

async function issueAuthSessionResponse({ user, organization }) {
  const accessToken = signAccessToken({
    userId: user.id,
    orgId: organization.id,
    role: user.role,
    email: user.email,
    name: user.name,
  });
  const refreshToken = signRefreshToken({
    userId: user.id,
    orgId: organization.id,
  });

  await storeRefreshToken(user.id, refreshToken);

  return {
    user: formatUser(user),
    organization: formatOrg(organization),
    accessToken,
    refreshToken,
  };
}

/**
 * POST /api/v1/auth/register
 * Unified multi-employee registration endpoint:
 *   - If `inviteCode` is provided, joins the existing company workspace (`org_id`)
 *     under `invite.role` and marks the single-use invite accepted atomically.
 *   - Otherwise requires `orgName` and creates a new company workspace as ADMIN.
 */
router.post('/register', async (req, res) => {
  const parsed = registerSchema.parse(req.body);
  const inviteCode = (parsed.inviteCode || '').trim();
  const orgName = (parsed.orgName || '').trim();

  if (!inviteCode && orgName.length < 2) {
    throw new AppError(
      400,
      'Organization name must be at least 2 characters when creating a new company workspace',
      'ORG_NAME_REQUIRED'
    );
  }

  // Hash password BEFORE acquiring a PostgreSQL pool connection.
  const passwordHash = await bcrypt.hash(parsed.password, BCRYPT_SALT_ROUNDS);

  if (inviteCode) {
    const { organization, user } = await withTransaction(async (client) => {
      // Lock ONLY the invite row (`FOR UPDATE OF i`) so two simultaneous tabs cannot
      // redeem the same single-use invite code twice.
      const inviteRes = await client.query(
        `SELECT
           i.id,
           i.org_id,
           i.email AS invited_email,
           i.role,
           i.expires_at,
           i.accepted_at,
           o.name       AS org_name,
           o.slug       AS org_slug,
           o.created_at AS org_created_at
         FROM org_invites i
         INNER JOIN organizations o ON o.id = i.org_id
         WHERE i.invite_code = $1
         FOR UPDATE OF i;`,
        [inviteCode]
      );

      const invite = inviteRes.rows[0];
      if (!invite) {
        throw new AppError(404, 'Invalid company invite code', 'INVALID_INVITE');
      }
      if (invite.accepted_at) {
        throw new AppError(409, 'This invite code has already been accepted', 'INVITE_ALREADY_USED');
      }
      if (new Date(invite.expires_at) <= new Date()) {
        throw new AppError(410, 'This invite code has expired', 'INVITE_EXPIRED');
      }

      const userResult = await client.query(
        `INSERT INTO users (org_id, name, email, password_hash, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, org_id, name, email, role, email_notifications_enabled, created_at;`,
        [invite.org_id, parsed.name, parsed.email, passwordHash, invite.role]
      );
      const createdUser = userResult.rows[0];

      await client.query(
        `UPDATE org_invites SET accepted_at = NOW() WHERE id = $1;`,
        [invite.id]
      );

      await client.query(
        `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
         VALUES ($1, $2, 'MEMBER_JOINED_VIA_INVITE', 'USER', $2, $3::jsonb);`,
        [
          invite.org_id,
          createdUser.id,
          JSON.stringify({
            inviteId: invite.id,
            invitedEmail: invite.invited_email,
            registeredEmail: createdUser.email,
            role: createdUser.role,
          }),
        ]
      );

      return {
        organization: {
          id: invite.org_id,
          name: invite.org_name,
          slug: invite.org_slug,
          created_at: invite.org_created_at,
        },
        user: createdUser,
      };
    });

    const session = await issueAuthSessionResponse({ user, organization });
    return res.status(201).json({ ...session, joinedViaInvite: true });
  }

  const { organization, user } = await createOrganizationAndAdmin({
    orgName,
    name: parsed.name,
    email: parsed.email,
    passwordHash,
  });
  const session = await issueAuthSessionResponse({ user, organization });
  return res.status(201).json({ ...session, joinedViaInvite: false });
});

/**
 * POST /api/v1/auth/register-org
 * Legacy endpoint kept compatible for direct org creation scripts.
 */
router.post('/register-org', async (req, res) => {
  const { orgName, name, email, password } = registerOrgSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  const { organization, user } = await createOrganizationAndAdmin({
    orgName,
    name,
    email,
    passwordHash,
  });

  const session = await issueAuthSessionResponse({ user, organization });
  return res.status(201).json(session);
});

/**
 * POST /api/v1/auth/login
 * Authenticates a user via email + password using an INNER JOIN across users
 * and organizations so both user claims and tenant metadata load in one round-trip.
 */
router.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);

  const result = await query(
    `SELECT
       u.id,
       u.org_id,
       u.name,
       u.email,
       u.password_hash,
       u.role,
       u.email_notifications_enabled,
       u.created_at,
       o.name       AS org_name,
       o.slug       AS org_slug,
       o.created_at AS org_created_at
     FROM users u
     INNER JOIN organizations o ON u.org_id = o.id
     WHERE LOWER(u.email) = LOWER($1)
     LIMIT 1;`,
    [email]
  );

  const row = result.rows[0];
  if (!row) {
    throw new AppError(401, 'Invalid email or password');
  }

  const passwordValid = await bcrypt.compare(password, row.password_hash);
  if (!passwordValid) {
    throw new AppError(401, 'Invalid email or password');
  }

  const accessToken = signAccessToken({
    userId: row.id,
    orgId: row.org_id,
    role: row.role,
    email: row.email,
    name: row.name,
  });
  const refreshToken = signRefreshToken({
    userId: row.id,
    orgId: row.org_id,
  });

  // Rotate refresh token in Redis Cloud and record login event in audit_logs.
  await storeRefreshToken(row.id, refreshToken);
  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'USER_LOGIN', 'USER', $2, $3::jsonb);`,
    [row.org_id, row.id, JSON.stringify({ email: row.email })]
  );

  return res.status(200).json({
    user: formatUser(row),
    organization: formatOrg(row),
    accessToken,
    refreshToken,
  });
});

/**
 * POST /api/v1/auth/refresh
 * Validates the incoming refresh JWT against the hashed token stored in Redis
 * (`aegisops:refresh:<userId>`) and issues a fresh short-lived access token.
 */
router.post('/refresh', async (req, res) => {
  const { refreshToken } = refreshSchema.parse(req.body);

  const decoded = verifyRefreshToken(refreshToken);

  let storedHash;
  try {
    storedHash = await runRedisCommand(
      (client) => client.get(prefixKey(`refresh:${decoded.userId}`)),
      1500
    );
  } catch (err) {
    logger.warn('auth', 'Redis Cloud unavailable during session refresh', {
      userId: decoded.userId,
      message: err.message,
    });
    throw new AppError(
      503,
      'Authentication store is temporarily reconnecting. Please retry in a moment.',
      'AUTH_STORE_UNAVAILABLE'
    );
  }

  if (!storedHash || !hashesMatch(storedHash, hashRefreshToken(refreshToken))) {
    throw new AppError(401, 'Refresh token is invalid or has been revoked');
  }

  // Re-fetch current user role from PostgreSQL so any role updates take effect
  // immediately when refreshing the access token.
  const result = await query(
    `SELECT u.id, u.org_id, u.name, u.email, u.role
     FROM users u
     INNER JOIN organizations o ON u.org_id = o.id
     WHERE u.id = $1 AND u.org_id = $2
     LIMIT 1;`,
    [decoded.userId, decoded.orgId]
  );

  const user = result.rows[0];
  if (!user) {
    throw new AppError(401, 'User account no longer exists');
  }

  const accessToken = signAccessToken({
    userId: user.id,
    orgId: user.org_id,
    role: user.role,
    email: user.email,
    name: user.name,
  });

  return res.status(200).json({ accessToken });
});

/**
 * POST /api/v1/auth/logout
 * Immediately revokes the active session by deleting `aegisops:refresh:<userId>`
 * from Redis Cloud and recording USER_LOGOUT in audit_logs.
 */
router.post('/logout', requireAuth, async (req, res) => {
  try {
    await runRedisCommand(
      (client) => client.del(prefixKey(`refresh:${req.user.userId}`)),
      1500
    );
  } catch (err) {
    logger.warn('auth', 'Redis Cloud unavailable during refresh token revocation', {
      userId: req.user.userId,
      message: err.message,
    });
  }

  await query(
    `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'USER_LOGOUT', 'USER', $2, $3::jsonb);`,
    [req.user.orgId, req.user.userId, JSON.stringify({ email: req.user.email })]
  );

  return res.status(200).json({ message: 'Logged out successfully' });
});

/**
 * GET /api/v1/auth/me
 * Returns the logged-in user profile, their organization details, and their
 * last 5 audit_logs entries.
 */
router.get('/me', requireAuth, async (req, res) => {
  const [profileResult, auditResult] = await Promise.all([
    query(
      `SELECT
         u.id,
         u.org_id,
         u.name,
         u.email,
         u.role,
         u.created_at,
         o.name       AS org_name,
         o.slug       AS org_slug,
         o.created_at AS org_created_at
       FROM users u
       INNER JOIN organizations o ON u.org_id = o.id
       WHERE u.id = $1 AND u.org_id = $2
       LIMIT 1;`,
      [req.user.userId, req.user.orgId]
    ),
    query(
      `SELECT id, action, entity_type, entity_id, details, created_at
       FROM audit_logs
       WHERE org_id = $1 AND actor_id = $2
       ORDER BY created_at DESC
       LIMIT 5;`,
      [req.user.orgId, req.user.userId]
    ),
  ]);

  const row = profileResult.rows[0];
  if (!row) {
    throw new AppError(404, 'Authenticated user record not found');
  }

  return res.status(200).json({
    user: formatUser(row),
    organization: formatOrg(row),
    recentAuditLogs: auditResult.rows,
  });
});

export default router;
