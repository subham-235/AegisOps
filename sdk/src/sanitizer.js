export const DEFAULT_REDACT_KEYS = [
  'authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'secret',
  'token',
  'apikey',
  'api_key',
  'access_token',
  'refresh_token',
  'client_secret',
  'credit_card',
  'ssn',
];

export function createRedactSet(customKeys = []) {
  const redactSet = new Set(DEFAULT_REDACT_KEYS);
  if (Array.isArray(customKeys)) {
    for (const key of customKeys) {
      if (key !== undefined && key !== null) {
        const normalized = String(key).trim().toLowerCase();
        if (normalized) {
          redactSet.add(normalized);
        }
      }
    }
  }
  return redactSet;
}

export function sanitizeValue(value, redactSet, ancestors = new WeakSet()) {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'function' || typeof value === 'symbol') {
    return undefined;
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (ancestors.has(value)) {
    return '[Circular]';
  }

  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeValue(item, redactSet, ancestors));
    }

    if (value instanceof Map) {
      const result = {};
      for (const [entryKey, entryValue] of value.entries()) {
        const keyStr = String(entryKey);
        if (redactSet.has(keyStr.toLowerCase())) {
          result[keyStr] = '[REDACTED]';
        } else {
          const sanitized = sanitizeValue(entryValue, redactSet, ancestors);
          if (sanitized !== undefined) {
            result[keyStr] = sanitized;
          }
        }
      }
      return result;
    }

    if (value instanceof Set) {
      return Array.from(value).map((item) => sanitizeValue(item, redactSet, ancestors));
    }

    const result = {};
    if (value instanceof Error) {
      result.name = value.name;
      result.message = value.message;
      if (value.code !== undefined) {
        result.code = String(value.code);
      }
    }

    for (const [key, entryValue] of Object.entries(value)) {
      if (redactSet.has(String(key).toLowerCase())) {
        result[key] = '[REDACTED]';
      } else {
        const sanitized = sanitizeValue(entryValue, redactSet, ancestors);
        if (sanitized !== undefined) {
          result[key] = sanitized;
        }
      }
    }

    return result;
  } finally {
    ancestors.delete(value);
  }
}

export function sanitizeEvent(event, redactSet) {
  if (!event || typeof event !== 'object') {
    return event;
  }
  return {
    ...event,
    metadata:
      event.metadata && typeof event.metadata === 'object'
        ? sanitizeValue(event.metadata, redactSet)
        : {},
  };
}
