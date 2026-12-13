import { isSuperAdminEmail } from '../utils/superAdmin.js';
import { AppError } from './error.middleware.js';

/**
 * Restricts platform governance endpoints exclusively to emails configured
 * in `SUPER_ADMIN_EMAILS`. Must run after `requireAuth`.
 */
export function requireSuperAdmin(req, _res, next) {
  if (!req.user?.email) {
    return next(new AppError(401, 'Authentication required'));
  }

  if (!isSuperAdminEmail(req.user.email)) {
    return next(
      new AppError(403, 'Forbidden: platform super administrator access required', 'SUPER_ADMIN_ONLY')
    );
  }

  return next();
}
