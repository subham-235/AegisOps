import crypto from 'node:crypto';

const TRANSPORT_FAILURE_STATUS_CODES = new Set([429, 502, 503, 504]);

export function createBurstCoalescer({ windowMs = 5_000, maxKeys = 500 } = {}) {
  const resolvedWindowMs = Number.isFinite(Number(windowMs)) ? Math.max(0, Number(windowMs)) : 5_000;
  const resolvedMaxKeys = Number.isInteger(maxKeys) && maxKeys > 0 ? maxKeys : 500;
  const seenFingerprints = new Map();

  function computeFingerprint({ service, severity, message }) {
    return crypto
      .createHash('sha256')
      .update(`${service || ''}\u0000${severity || ''}\u0000${message || ''}`)
      .digest('hex');
  }

  function pruneExpired(now) {
    for (const [key, timestamp] of seenFingerprints.entries()) {
      if (now - timestamp >= resolvedWindowMs) {
        seenFingerprints.delete(key);
      }
    }
  }

  return {
    shouldDrop(event, now = Date.now()) {
      if (resolvedWindowMs <= 0) {
        return { dropped: false, fingerprint: null };
      }

      const fingerprint = computeFingerprint(event);
      const existingTimestamp = seenFingerprints.get(fingerprint);

      if (existingTimestamp !== undefined && now - existingTimestamp < resolvedWindowMs) {
        return { dropped: true, fingerprint };
      }

      if (existingTimestamp !== undefined) {
        seenFingerprints.delete(fingerprint);
      }

      if (seenFingerprints.size >= resolvedMaxKeys) {
        pruneExpired(now);
      }

      while (seenFingerprints.size >= resolvedMaxKeys) {
        const oldestKey = seenFingerprints.keys().next().value;
        seenFingerprints.delete(oldestKey);
      }

      seenFingerprints.set(fingerprint, now);
      return { dropped: false, fingerprint };
    },

    size() {
      return seenFingerprints.size;
    },

    clear() {
      seenFingerprints.clear();
    },
  };
}

export function createCircuitBreaker({ threshold = 5, cooldownMs = 30_000 } = {}) {
  const resolvedThreshold = Number.isInteger(threshold) && threshold > 0 ? threshold : 5;
  const resolvedCooldownMs = Number.isFinite(Number(cooldownMs)) ? Math.max(0, Number(cooldownMs)) : 30_000;

  let state = 'CLOSED';
  let consecutiveFailures = 0;
  let openedAt = 0;
  let halfOpenProbeInFlight = false;

  function evaluateState(now = Date.now()) {
    if (state === 'OPEN' && now - openedAt >= resolvedCooldownMs) {
      state = 'HALF_OPEN';
      halfOpenProbeInFlight = false;
    }
    return state;
  }

  function resetToClosed() {
    state = 'CLOSED';
    consecutiveFailures = 0;
    openedAt = 0;
    halfOpenProbeInFlight = false;
  }

  return {
    canRequest(now = Date.now()) {
      const current = evaluateState(now);
      if (current === 'CLOSED') {
        return { allowed: true, isProbe: false, state: 'CLOSED' };
      }
      if (current === 'HALF_OPEN') {
        if (!halfOpenProbeInFlight) {
          halfOpenProbeInFlight = true;
          return { allowed: true, isProbe: true, state: 'HALF_OPEN' };
        }
        return { allowed: false, isProbe: false, state: 'HALF_OPEN' };
      }
      return { allowed: false, isProbe: false, state: 'OPEN' };
    },

    recordOutcome({ ok, status }, now = Date.now()) {
      if (ok) {
        resetToClosed();
        return;
      }

      const isTransportFailure =
        status === null || status === undefined || TRANSPORT_FAILURE_STATUS_CODES.has(status);

      if (state === 'HALF_OPEN') {
        halfOpenProbeInFlight = false;
        if (isTransportFailure) {
          state = 'OPEN';
          openedAt = now;
          consecutiveFailures = resolvedThreshold;
        } else {
          resetToClosed();
        }
        return;
      }

      if (isTransportFailure) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= resolvedThreshold) {
          state = 'OPEN';
          openedAt = now;
        }
      } else {
        consecutiveFailures = 0;
      }
    },

    getState(now = Date.now()) {
      evaluateState(now);
      return {
        state,
        consecutiveFailures,
        openedAt,
        halfOpenProbeInFlight,
      };
    },
  };
}
