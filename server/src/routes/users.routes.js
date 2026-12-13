import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';

import { query, withTransaction } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/error.middleware.js';

const router = Router();

const BCRYPT_SALT_ROUNDS = 10;

// All /api/v1/users routes require a valid JWT and isolate queries by req.user.orgId.
router.use(requireAuth);

const createUserSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z
    .string()
    .trim()
    .email('Please provide a valid email address')
    .transform((val) => val.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  role: z.enum(['RESPONDER', 'VIEWER'], {
    error: 'Role must be RESPONDER or VIEWER',
  }),
});

const userIdParamSchema = z.string().uuid('Invalid user ID');

const updateRoleSchema = z.object({
  role: z.enum(['ADMIN', 'RESPONDER', 'VIEWER'], {
    error: 'Role must be ADMIN, RESPONDER, or VIEWER',
  }),
});

/**
 * GET /api/v1/users
 * Lists all teammates inside the authenticated user's organization.
 * Accessible to ADMIN, RESPONDER, and VIEWER.
 */
router.get('/', async (req, res) => {
  const result = await query(
    `SELECT id, name, email, role, created_at
     FROM users
     WHERE org_id = $1
     ORDER BY created_at ASC;`,
    [req.user.orgId]
  );

  return res.status(200).json({ users: result.rows });
});

/**
 * POST /api/v1/users (ADMIN only)
 * Adds a new RESPONDER or VIEWER member to the caller's organization and
 * records MEMBER_ADDED inside the same PostgreSQL transaction.
 */
router.post('/', requireRole('ADMIN'), async (req, res) => {
  const { name, email, password, role } = createUserSchema.parse(req.body);
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  const newUser = await withTransaction(async (client) => {
    const insertResult = await client.query(
      `INSERT INTO users (org_id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, org_id, name, email, role, created_at;`,
      [req.user.orgId, name, email, passwordHash, role]
    );
    const created = insertResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'MEMBER_ADDED', 'USER', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        created.id,
        JSON.stringify({ email: created.email, role: created.role }),
      ]
    );

    return created;
  });

  return res.status(201).json({
    user: {
      id: newUser.id,
      orgId: newUser.org_id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      createdAt: newUser.created_at,
    },
  });
});

/**
 * PATCH /api/v1/users/:id/role (ADMIN only)
 * Updates a teammate's role inside the same organization.
 * Uses SELECT ... FOR UPDATE inside a transaction so two admins cannot
 * concurrently demote the organization's last remaining ADMIN.
 */
router.patch('/:id/role', requireRole('ADMIN'), async (req, res) => {
  const targetUserId = userIdParamSchema.parse(req.params.id);
  const { role: newRole } = updateRoleSchema.parse(req.body);

  const updatedUser = await withTransaction(async (client) => {
    // Scope lookup strictly by BOTH id and org_id so an ADMIN in Org A can never
    // read or modify a user belonging to Org B.
    const targetResult = await client.query(
      `SELECT id, name, email, role
       FROM users
       WHERE id = $1 AND org_id = $2
       FOR UPDATE;`,
      [targetUserId, req.user.orgId]
    );

    const target = targetResult.rows[0];
    if (!target) {
      throw new AppError(404, 'Team member not found in your organization');
    }

    // Safety guard: prevent an ADMIN from demoting themselves if they are the
    // sole ADMIN left in the organization (avoiding a locked-out tenant).
    if (
      target.id === req.user.userId &&
      target.role === 'ADMIN' &&
      newRole !== 'ADMIN'
    ) {
      const countResult = await client.query(
        `SELECT COUNT(*)::int AS admin_count
         FROM users
         WHERE org_id = $1 AND role = 'ADMIN';`,
        [req.user.orgId]
      );

      if (countResult.rows[0].admin_count <= 1) {
        throw new AppError(
          400,
          'Cannot demote yourself because you are the only ADMIN in this organization'
        );
      }
    }

    const updateResult = await client.query(
      `UPDATE users
       SET role = $1
       WHERE id = $2 AND org_id = $3
       RETURNING id, org_id, name, email, role, created_at;`,
      [newRole, targetUserId, req.user.orgId]
    );
    const updated = updateResult.rows[0];

    await client.query(
      `INSERT INTO audit_logs (org_id, actor_id, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'ROLE_UPDATED', 'USER', $3, $4::jsonb);`,
      [
        req.user.orgId,
        req.user.userId,
        updated.id,
        JSON.stringify({
          email: updated.email,
          previousRole: target.role,
          newRole: updated.role,
        }),
      ]
    );

    return updated;
  });

  return res.status(200).json({
    user: {
      id: updatedUser.id,
      orgId: updatedUser.org_id,
      name: updatedUser.name,
      email: updatedUser.email,
      role: updatedUser.role,
      createdAt: updatedUser.created_at,
    },
  });
});

export default router;
