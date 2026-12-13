import { verifyAccessToken } from '../utils/jwt.js';
import { AppError } from './error.middleware.js';

/**
 * Verifies the "Authorization: Bearer <access_token>" header and attaches
 * the authenticated tenant + role context onto req.user.
 *
 * Notice we do NOT read orgId from req.body or req.query on protected routes—
 * req.user.orgId comes exclusively from the cryptographically signed JWT so a
 * caller can never spoof another organization's tenant ID.
 */
export function requireAuth(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return next(new AppError(401, 'Missing Authorization header'));
  }

  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return next(
      new AppError(401, 'Authorization header must use "Bearer <token>" format')
    );
  }

  const token = match[1].trim();
  const decoded = verifyAccessToken(token);

  if (!decoded?.userId || !decoded?.orgId || !decoded?.role) {
    return next(new AppError(401, 'Authentication token is missing required claims'));
  }

  req.user = {
    userId: decoded.userId,
    orgId: decoded.orgId,
    role: decoded.role,
    email: decoded.email,
    name: decoded.name || decoded.email,
  };

  return next();
}

/**
 * Higher-order RBAC middleware factory.
 * Example: router.post('/', requireRole('ADMIN'), handler)
 *
 * Rejects authenticated users whose role is not listed in `allowedRoles`
 * with HTTP 403 Forbidden.
 */
export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      return next(new AppError(401, 'Authentication required'));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError(
          403,
          `Forbidden: requires one of [${allowedRoles.join(', ')}], but your role is ${req.user.role}`
        )
      );
    }

    return next();
  };
}
