import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';

const router = Router();

// Every /api/v1/org route requires a valid JWT and scopes queries strictly to req.user.orgId.
router.use(requireAuth);

const userIdParamSchema = z.string().uuid('Invalid member user ID');

const createInviteSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Please provide a valid work email address')
    .transform((val) => val.toLowerCase()),
  role: z
    .enum(['ADMIN', 'RESPONDER', 'VIEWER'], {
      error: 'Role must be ADMIN, RESPONDER, or VIEWER',
    })
    .default('RESPONDER'),
});

const updateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'RESPONDER', 'VIEWER'], {
    error: 'Role must be ADMIN, RESPONDER, or VIEWER',
  }),
});

const updateNotificationsSchema = z.object({
  enabled: z.boolean(),
});

/**
 * GET /api/v1/org/members
 * Returns the organization metadata, full employee roster sharing `req.user.orgId`,
 * and any pending (unaccepted, unexpired) team invites.
 */
router.get('/members', async (req, res) => {
  const [orgRes, membersRes, invitesRes] = await Promise.all([
    query(
      `SELECT id, name, slug, created_at
       FROM organizations
       WHERE id = $1
       LIMIT 1;`,
      [req.user.orgId]
    ),
    query(
      `SELECT id, name, email, role, email_notifications_enabled, created_at
       FROM users
       WHERE org_id = $1
       ORDER BY created_at ASC;`,
      [req.user.orgId]
    ),
    query(
      `SELECT
         i.id,
         i.email,
         i.invite_code,
         i.role,
         i.invited_by,
         u.name AS invited_by_name,
         i.expires_at,
         i.created_at
       FROM org_invites i
       LEFT JOIN users u ON u.id = i.invited_by
       WHERE i.org_id = $1
         AND i.accepted_at IS NULL
         AND i.expires_at > NOW()
       ORDER BY i.created_at DESC;`,
      [req.user.orgId]
    ),
  ]);

  const org = orgRes.rows[0];
  if (!org) {
    throw new AppError(404, 'Organization not found', 'NOT_FOUND');
  }

  const currentMember = membersRes.rows.find((m) => m.id === req.user.userId);

  return res.status(200).json({
    success: true,
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      createdAt: org.created_at,
    },
    currentUserNotificationsEnabled: currentMember
      ? Boolean(currentMember.email_notifications_enabled)
      : true,
    members: membersRes.rows.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: m.role,
      emailNotificationsEnabled: Boolean(m.email_notifications_enabled),
      createdAt: m.created_at,
    })),
    invites: invitesRes.rows.map((inv) => ({
      id: inv.id,
      email: inv.email,
      inviteCode: inv.invite_code,
      role: inv.role,
      invitedBy: inv.invited_by,
      invitedByName: inv.invited_by_name,
      expiresAt: inv.expires_at,
      createdAt: inv.created_at,
    })),
  });
});

/**
 * POST /api/v1/org/invites (ADMIN only)
 * Generates a single-use 7-day invite code allowing a colleague to join
 * `req.user.orgId` during registration instead of creating a separate company.
 */
router.post('/invites', requireRole('ADMIN'), async (req, res) => {
  const { email, role } = createInviteSchema.parse(req.body);

  const existingUser = await query(
    `SELECT id, org_id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1;`,
    [email]
  );

  if (existingUser.rowCount > 0) {
    throw new AppError(
      409,
      'An employee with this email already has an AegisOps account',
      'EMAIL_ALREADY_REGISTERED'
    );
  }

  const inviteCode = crypto.randomBytes(12).toString('hex');

  const createdInvite = await withTransaction(async (client) => {
    const insertRes = await client.query(
      `INSERT INTO org_invites (org_id, email, invite_code, role, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days')
       RETURNING id, org_id, email, invite_code, role, invited_by, expires_at, accepted_at, created_at;`,
      [req.user.orgId, email, inviteCode, role, req.user.userId]
    );
    const inv = insertRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'TEAM_INVITE_CREATED', 'ORG_INVITE', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        inv.id,
        JSON.stringify({ invitedEmail: inv.email, role: inv.role }),
      ]
    );

    return inv;
  });

  return res.status(201).json({
    success: true,
    invite: {
      id: createdInvite.id,
      email: createdInvite.email,
      inviteCode: createdInvite.invite_code,
      role: createdInvite.role,
      invitedBy: createdInvite.invited_by,
      expiresAt: createdInvite.expires_at,
      createdAt: createdInvite.created_at,
    },
    inviteUrl: `/register?invite=${createdInvite.invite_code}`,
  });
});

/**
 * PATCH /api/v1/org/members/:userId/role (ADMIN only)
 * Updates a teammate's role inside `req.user.orgId` using `FOR UPDATE` row locking
 * to prevent concurrent demotion of the organization's last remaining ADMIN.
 */
router.patch('/members/:userId/role', requireRole('ADMIN'), async (req, res) => {
  const targetUserId = userIdParamSchema.parse(req.params.userId);
  const { role: newRole } = updateMemberRoleSchema.parse(req.body);

  const updated = await withTransaction(async (client) => {
    const targetRes = await client.query(
      `SELECT id, name, email, role
       FROM users
       WHERE id = $1 AND org_id = $2
       FOR UPDATE;`,
      [targetUserId, req.user.orgId]
    );

    const target = targetRes.rows[0];
    if (!target) {
      throw new AppError(404, 'Team member not found in your organization', 'NOT_FOUND');
    }

    if (target.role === 'ADMIN' && newRole !== 'ADMIN') {
      const adminCountRes = await client.query(
        `SELECT COUNT(*)::int AS admin_count
         FROM users
         WHERE org_id = $1 AND role = 'ADMIN';`,
        [req.user.orgId]
      );

      if (adminCountRes.rows[0].admin_count <= 1) {
        throw new AppError(
          400,
          'Cannot demote the only remaining ADMIN in this organization',
          'LAST_ADMIN_GUARD'
        );
      }
    }

    const updateRes = await client.query(
      `UPDATE users
       SET role = $1
       WHERE id = $2 AND org_id = $3
       RETURNING id, org_id, name, email, role, created_at;`,
      [newRole, targetUserId, req.user.orgId]
    );
    const member = updateRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'ROLE_UPDATED', 'USER', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        member.id,
        JSON.stringify({
          email: member.email,
          previousRole: target.role,
          newRole: member.role,
        }),
      ]
    );

    return member;
  });

  return res.status(200).json({
    success: true,
    member: {
      id: updated.id,
      orgId: updated.org_id,
      name: updated.name,
      email: updated.email,
      role: updated.role,
      createdAt: updated.created_at,
    },
  });
});

/**
 * PATCH /api/v1/org/me/notifications (Any authenticated org member)
 * Toggles whether the logged-in user receives automated incident paging emails
 * (only ADMIN & RESPONDER roles are eligible to receive incident emails).
 */
router.patch('/me/notifications', async (req, res) => {
  const { enabled } = updateNotificationsSchema.parse(req.body);

  const updated = await withTransaction(async (client) => {
    const updateRes = await client.query(
      `UPDATE users
       SET email_notifications_enabled = $1
       WHERE id = $2 AND org_id = $3
       RETURNING id, email, role, email_notifications_enabled;`,
      [enabled, req.user.userId, req.user.orgId]
    );

    if (updateRes.rowCount === 0) {
      throw new AppError(404, 'User account not found in organization', 'NOT_FOUND');
    }

    const row = updateRes.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'NOTIFICATION_PREF_UPDATED', 'USER', $2, $3::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        JSON.stringify({ emailNotificationsEnabled: Boolean(row.email_notifications_enabled) }),
      ]
    );

    return row;
  });

  return res.status(200).json({
    success: true,
    emailNotificationsEnabled: Boolean(updated.email_notifications_enabled),
  });
});

export default router;
