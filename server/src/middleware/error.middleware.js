import { ZodError } from 'zod';
import { logger } from '../utils/logger.js';

const DEFAULT_ERROR_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR',
};

/**
 * Operational application error carrying an HTTP status code and a stable
 * machine-readable error `code` (e.g., 'ALREADY_CLAIMED', 'INVALID_STATE_TRANSITION').
 */
export class AppError extends Error {
  constructor(statusCode, message, code = undefined, details = undefined) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code || DEFAULT_ERROR_CODES[statusCode] || 'REQUEST_ERROR';
    this.details = details;
  }
}

/**
 * Handles requests that do not match any registered Express route.
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: 'ROUTE_NOT_FOUND',
    error: 'Not Found',
    message: `Route ${req.method} ${req.originalUrl} does not exist`,
  });
}

/**
 * Maps PostgreSQL SQLSTATE error code 23505 (unique_violation) into a clean
 * human-readable conflict message without exposing internal table structures.
 */
function resolveUniqueConflictMessage(err) {
  const constraint = String(err.constraint || '').toLowerCase();
  const detail = String(err.detail || '').toLowerCase();

  if (constraint.includes('email') || detail.includes('(email)') || detail.includes('lower(email)')) {
    return 'An account with this email already exists';
  }
  if (constraint.includes('slug') || detail.includes('(slug)')) {
    return 'An organization with this slug already exists';
  }
  if (constraint.includes('uq_services_org_name')) {
    return 'A service with this name already exists in your organization';
  }
  return 'A record with this unique value already exists';
}

/**
 * Centralized Express error-handling middleware (4-argument signature).
 * Translates AppError, Zod validation issues, PostgreSQL constraints, and JWT
 * failures into consistent JSON error responses.
 */
export function errorHandler(err, req, res, _next) {
  // 1. Explicit operational AppError -> { success: false, code, message }
  if (err instanceof AppError) {
    logger.warn('http', 'Application error', {
      method: req.method,
      path: req.originalUrl,
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
    });

    return res.status(err.statusCode).json({
      success: false,
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  // 2. Zod schema validation failure -> 400 Bad Request
  if (err instanceof ZodError || err?.name === 'ZodError') {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));

    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      error: 'Validation Error',
      message: details[0]?.message || 'Invalid request payload',
      details,
    });
  }

  // 3. Malformed JSON body -> 400 Bad Request
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      code: 'MALFORMED_JSON',
      error: 'Bad Request',
      message: 'Malformed JSON request body',
    });
  }

  // 4. PostgreSQL unique constraint violation (23505) -> 409 Conflict
  if (err?.code === '23505') {
    return res.status(409).json({
      success: false,
      code: 'UNIQUE_VIOLATION',
      error: 'Conflict',
      message: resolveUniqueConflictMessage(err),
    });
  }

  // 5. PostgreSQL invalid input syntax (e.g. malformed UUID in route param) -> 400
  if (err?.code === '22P02') {
    return res.status(400).json({
      success: false,
      code: 'INVALID_IDENTIFIER',
      error: 'Bad Request',
      message: 'Invalid identifier format',
    });
  }

  // 6. PostgreSQL CHECK constraint violation -> 400 Bad Request
  if (err?.code === '23514') {
    return res.status(400).json({
      success: false,
      code: 'CONSTRAINT_VIOLATION',
      error: 'Bad Request',
      message: 'Input violates a database constraint',
    });
  }

  // 7. JWT expired or invalid signature -> 401 Unauthorized
  if (
    err?.name === 'TokenExpiredError' ||
    err?.name === 'JsonWebTokenError' ||
    err?.name === 'NotBeforeError'
  ) {
    return res.status(401).json({
      success: false,
      code: err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      error: 'Unauthorized',
      message:
        err.name === 'TokenExpiredError'
          ? 'Authentication token has expired'
          : 'Invalid authentication token',
    });
  }

  // 8. Fallback unexpected error -> 500 Internal Server Error
  const statusCode = err?.statusCode || err?.status || 500;

  if (statusCode >= 500) {
    logger.error('http', 'Unhandled server error', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      code: err?.code,
      message: err?.message,
    });
  } else {
    logger.warn('http', 'Request rejected', {
      method: req.method,
      path: req.originalUrl,
      statusCode,
      message: err?.message,
    });
  }

  return res.status(statusCode).json({
    success: false,
    code: statusCode >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
    error: statusCode >= 500 ? 'Internal Server Error' : err?.name || 'Request Error',
    message:
      statusCode >= 500 && process.env.NODE_ENV === 'production'
        ? 'An unexpected error occurred'
        : err?.message || 'An unexpected error occurred',
  });
}
