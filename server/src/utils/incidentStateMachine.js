import { AppError } from '../middleware/error.middleware.js';

/**
 * Finite State Machine for AegisOps incident lifecycles.
 * Enforces valid operational workflows so responders or automated agents cannot
 * jump directly from RESOLVED -> INVESTIGATING without reopening to OPEN first.
 */
export const ALLOWED_TRANSITIONS = Object.freeze({
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'RESOLVED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'RESOLVED', 'OPEN'],
  INVESTIGATING: ['RESOLVED', 'ACKNOWLEDGED'],
  RESOLVED: ['OPEN'],
});

/**
 * Validates whether an incident may transition from `currentStatus` to `nextStatus`.
 * Rejects both disallowed jumps (e.g. RESOLVED -> INVESTIGATING) and redundant
 * no-op self-transitions (e.g. OPEN -> OPEN) so `version` never increments needlessly.
 */
export function assertValidTransition(currentStatus, nextStatus) {
  const allowedNextStates = ALLOWED_TRANSITIONS[currentStatus] || [];

  if (!allowedNextStates.includes(nextStatus)) {
    throw new AppError(
      409,
      `Invalid state transition from ${currentStatus} to ${nextStatus}`,
      'INVALID_STATE_TRANSITION'
    );
  }
}
