import crypto from 'node:crypto';

export const VALID_SEVERITIES = new Set(['CRITICAL', 'WARNING', 'INFO']);
const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);
const SDK_KEY_PREFIX = 'sdk_';

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    // Avoid keeping Node.js alive solely for retry backoff timers during shutdown.
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });
}

function normalizeSeverity(severity) {
  const upper = String(severity || 'CRITICAL').trim().toUpperCase();
  if (VALID_SEVERITIES.has(upper)) {
    return upper;
  }
  if (upper === 'ERROR' || upper === 'FATAL' || upper === 'HIGH') {
    return 'CRITICAL';
  }
  if (upper === 'WARN' || upper === 'MEDIUM') {
    return 'WARNING';
  }
  if (upper === 'DEBUG' || upper === 'LOW' || upper === 'NOTICE') {
    return 'INFO';
  }
  return 'CRITICAL';
}

function normalizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || 'http://localhost:8080').trim();
  return raw.replace(/\/+$/, '');
}

function truncateString(value, maxLength) {
  if (value === undefined || value === null) {
    return '';
  }
  const str = String(value);
  return str.length > maxLength ? str.slice(0, maxLength) : str;
}

/**
 * Produces a deterministic `sdk_<sha256>` idempotency key (68 chars <= server 128-char cap).
 * If a caller supplies a custom `idempotencyKey`, it is hashed deterministically (or kept
 * as-is if already `sdk_<64-hex>`). Otherwise an event nonce is folded in before entering
 * the retry loop so HTTP/network retries reuse the exact same key without duplicating alerts,
 * while separate error occurrences still enqueue distinct jobs.
 */
function buildIdempotencyKey({ service, severity, message, stack, timestamp, customKey }) {
  if (customKey) {
    const trimmed = String(customKey).trim();
    if (/^sdk_[0-9a-f]{64}$/i.test(trimmed)) {
      return trimmed.toLowerCase();
    }
    const digest = crypto.createHash('sha256').update(trimmed).digest('hex');
    return `${SDK_KEY_PREFIX}${digest}`;
  }

  const fingerprint = JSON.stringify({
    service,
    severity,
    message,
    stack: stack || '',
    timestamp,
    nonce: crypto.randomUUID(),
  });
  const digest = crypto.createHash('sha256').update(fingerprint).digest('hex');
  return `${SDK_KEY_PREFIX}${digest}`;
}

function computeRetryDelayMs(attempt, baseDelayMs, retryAfterHeader) {
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(Math.round(seconds * 1000), 10_000);
    }
  }
  // Full/half exponential jitter prevents synchronized thundering-herd retries.
  const exponential = baseDelayMs * 2 ** attempt;
  const jitterMultiplier = 0.5 + Math.random() * 0.5;
  return Math.round(exponential * jitterMultiplier);
}

export class AegisOpsClient {
  constructor(options = {}) {
    if (!options.apiKey || typeof options.apiKey !== 'string') {
      throw new Error('AegisOpsClient requires a non-empty `apiKey` option');
    }

    this.apiKey = options.apiKey.trim();
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.ingestUrl = `${this.baseUrl}/api/v1/ingest`;
    this.service = truncateString(options.service || 'unknown-service', 80) || 'unknown-service';
    this.environment = String(options.environment || process.env.NODE_ENV || 'development');
    this.timeoutMs = Number.isFinite(Number(options.timeoutMs))
      ? Math.max(250, Number(options.timeoutMs))
      : 4_000;
    this.maxRetries = Number.isInteger(options.maxRetries)
      ? Math.max(0, options.maxRetries)
      : 3;
    this.baseRetryDelayMs = Number.isFinite(Number(options.baseRetryDelayMs))
      ? Math.max(25, Number(options.baseRetryDelayMs))
      : 200;
    this.debug = Boolean(options.debug);
    this.onError = typeof options.onError === 'function' ? options.onError : null;

    this.inFlight = new Set();
    this._globalHooks = null;

    if (options.captureUncaught) {
      this.installGlobalHandlers();
    }
  }

  _logDebug(message, meta) {
    if (this.debug) {
      console.debug(`[aegisops-sdk] ${message}`, meta || '');
    }
  }

  _reportInternalError(err, context) {
    if (this.onError) {
      try {
        this.onError(err, context);
      } catch {
        // Never let user error callbacks throw inside exception capture paths.
      }
      return;
    }
    if (this.debug) {
      console.error('[aegisops-sdk] Delivery failed:', err?.message || err, context || '');
    }
  }

  /**
   * Sends a single event payload with retries, AbortSignal timeouts, and a stable
   * `sdk_<sha256>` idempotency key in both payload JSON and `Idempotency-Key` header.
   */
  async _sendWithRetries(payload) {
    const idempotencyKey = payload.idempotencyKey;
    const headers = {
      'Content-Type': 'application/json',
      'x-api-key': this.apiKey,
      'Idempotency-Key': idempotencyKey,
      'User-Agent': 'aegisops-sdk/1.0.0',
    };
    const serializedBody = JSON.stringify(payload);

    let lastStatus = null;
    let lastError = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        const response = await fetch(this.ingestUrl, {
          method: 'POST',
          headers,
          body: serializedBody,
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const data = await response.json().catch(() => null);
        lastStatus = response.status;

        if (response.ok) {
          this._logDebug('Alert delivered', {
            status: response.status,
            jobId: data?.jobId || null,
            deduplicated: Boolean(data?.deduplicated),
            attempts: attempt + 1,
          });
          return {
            ok: true,
            status: response.status,
            jobId: data?.jobId || null,
            deduplicated: Boolean(data?.deduplicated),
            idempotencyKey,
            attempts: attempt + 1,
            data,
          };
        }

        const errMessage =
          data?.message || data?.error || `HTTP ${response.status} from /api/v1/ingest`;
        lastError = new Error(errMessage);

        const isRetryable = RETRYABLE_STATUS_CODES.has(response.status);
        if (!isRetryable || attempt >= this.maxRetries) {
          this._reportInternalError(lastError, {
            status: response.status,
            idempotencyKey,
            attempts: attempt + 1,
          });
          return {
            ok: false,
            status: response.status,
            error: errMessage,
            idempotencyKey,
            attempts: attempt + 1,
            data,
          };
        }

        const retryAfter = response.headers.get('retry-after');
        const delayMs = computeRetryDelayMs(attempt, this.baseRetryDelayMs, retryAfter);
        this._logDebug('Retrying transient HTTP response', {
          status: response.status,
          attempt: attempt + 1,
          delayMs,
        });
        await sleep(delayMs);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt >= this.maxRetries) {
          this._reportInternalError(lastError, {
            status: lastStatus,
            idempotencyKey,
            attempts: attempt + 1,
          });
          return {
            ok: false,
            status: lastStatus,
            error: lastError.message,
            idempotencyKey,
            attempts: attempt + 1,
            data: null,
          };
        }

        const delayMs = computeRetryDelayMs(attempt, this.baseRetryDelayMs, null);
        this._logDebug('Retrying after network/timeout error', {
          message: lastError.message,
          attempt: attempt + 1,
          delayMs,
        });
        await sleep(delayMs);
      }
    }

    return {
      ok: false,
      status: lastStatus,
      error: lastError?.message || 'Ingestion failed',
      idempotencyKey,
      attempts: this.maxRetries + 1,
      data: null,
    };
  }

  _trackDispatch(payload) {
    const promise = this._sendWithRetries(payload).finally(() => {
      this.inFlight.delete(promise);
    });
    this.inFlight.add(promise);
    return promise;
  }

  /**
   * Captures a custom operational alert (`CRITICAL`, `WARNING`, or `INFO`).
   */
  captureAlert({
    message,
    severity = 'WARNING',
    stack,
    stackTrace,
    metadata = {},
    service,
    timestamp,
    idempotencyKey,
  } = {}) {
    const resolvedService = truncateString(service || this.service, 80) || this.service;
    const resolvedSeverity = normalizeSeverity(severity);
    const resolvedMessage =
      truncateString(message || 'Operational alert triggered', 2_000) ||
      'Operational alert triggered';
    const rawStack = stackTrace ?? stack;
    const resolvedStack = rawStack ? truncateString(rawStack, 15_000) : undefined;
    const resolvedTimestamp = timestamp || new Date().toISOString();

    const resolvedIdempotencyKey = buildIdempotencyKey({
      service: resolvedService,
      severity: resolvedSeverity,
      message: resolvedMessage,
      stack: resolvedStack,
      timestamp: resolvedTimestamp,
      customKey: idempotencyKey,
    });

    const payload = {
      service: resolvedService,
      severity: resolvedSeverity,
      message: resolvedMessage,
      ...(resolvedStack ? { stack: resolvedStack } : {}),
      metadata: {
        environment: this.environment,
        sdk: 'aegisops-sdk/1.0.0',
        ...(metadata && typeof metadata === 'object' ? metadata : {}),
      },
      timestamp: resolvedTimestamp,
      idempotencyKey: resolvedIdempotencyKey,
    };

    return this._trackDispatch(payload);
  }

  /**
   * Captures an Error instance or thrown value and reports its stack trace.
   */
  captureException(error, context = {}) {
    const normalizedError =
      error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : JSON.stringify(error) || 'Unknown error');

    const baseMetadata =
      context?.metadata && typeof context.metadata === 'object' ? context.metadata : {};

    return this.captureAlert({
      service: context.service || this.service,
      severity: context.severity || 'CRITICAL',
      message: `${normalizedError.name || 'Error'}: ${normalizedError.message || 'Unhandled exception'}`,
      stack: normalizedError.stack || `${normalizedError.name}: ${normalizedError.message}`,
      timestamp: context.timestamp,
      idempotencyKey: context.idempotencyKey,
      metadata: {
        errorName: normalizedError.name || 'Error',
        ...(normalizedError.code ? { errorCode: String(normalizedError.code) } : {}),
        ...baseMetadata,
      },
    });
  }

  /**
   * Drop-in Express 4-argument error-handling middleware.
   * Captures 5xx server failures automatically with HTTP request context before
   * delegating back to the downstream error handler via `next(err)`.
   */
  expressErrorHandler({ minStatus = 500 } = {}) {
    const client = this;
    return function aegisOpsExpressErrorHandler(err, req, res, next) {
      const statusCode = Number(
        err?.statusCode ||
          err?.status ||
          (res?.statusCode && res.statusCode >= 400 ? res.statusCode : 500)
      );

      if (statusCode >= minStatus) {
        void client.captureException(err, {
          severity: 'CRITICAL',
          metadata: {
            source: 'express',
            method: req?.method || 'UNKNOWN',
            path: req?.originalUrl || req?.url || '/',
            route: req?.route?.path || null,
            statusCode,
          },
        });
      }

      next(err);
    };
  }

  installGlobalHandlers() {
    if (this._globalHooks) {
      return;
    }

    const onUncaughtException = (err) => {
      void this.captureException(err, {
        severity: 'CRITICAL',
        metadata: { hook: 'uncaughtException', pid: process.pid },
      });
    };

    const onUnhandledRejection = (reason) => {
      void this.captureException(reason, {
        severity: 'CRITICAL',
        metadata: { hook: 'unhandledRejection', pid: process.pid },
      });
    };

    process.on('uncaughtException', onUncaughtException);
    process.on('unhandledRejection', onUnhandledRejection);
    this._globalHooks = { onUncaughtException, onUnhandledRejection };
  }

  unhookGlobalHandlers() {
    if (!this._globalHooks) {
      return;
    }
    process.off('uncaughtException', this._globalHooks.onUncaughtException);
    process.off('unhandledRejection', this._globalHooks.onUnhandledRejection);
    this._globalHooks = null;
  }

  /**
   * Waits for all in-flight SDK requests to finish or until `timeoutMs` elapses.
   */
  async flush(timeoutMs = 5_000) {
    const pending = Array.from(this.inFlight);
    if (pending.length === 0) {
      return { flushed: true, drained: 0, remaining: 0, results: [] };
    }

    let timer = null;
    try {
      const outcome = await Promise.race([
        Promise.allSettled(pending).then((settled) => ({
          timedOut: false,
          results: settled.map((entry) =>
            entry.status === 'fulfilled' ? entry.value : { ok: false, error: entry.reason?.message }
          ),
        })),
        new Promise((resolve) => {
          timer = setTimeout(
            () => resolve({ timedOut: true, results: [] }),
            Math.max(50, Number(timeoutMs) || 5_000)
          );
          if (typeof timer.unref === 'function') {
            timer.unref();
          }
        }),
      ]);

      return {
        flushed: !outcome.timedOut,
        drained: pending.length - this.inFlight.size,
        remaining: this.inFlight.size,
        results: outcome.results,
      };
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }
}

let defaultClient = null;

function requireDefaultClient() {
  if (!defaultClient) {
    throw new Error('AegisOps SDK has not been initialized. Call initAegisOps({ apiKey, ... }) first.');
  }
  return defaultClient;
}

export function initAegisOps(options = {}) {
  if (defaultClient) {
    defaultClient.unhookGlobalHandlers();
  }
  defaultClient = new AegisOpsClient(options);
  return defaultClient;
}

export function getAegisOpsClient() {
  return defaultClient;
}

export function captureException(error, context = {}) {
  return requireDefaultClient().captureException(error, context);
}

export function captureAlert(payload = {}) {
  return requireDefaultClient().captureAlert(payload);
}

/**
 * Returns a 4-argument Express error middleware bound dynamically to the active singleton
 * (so `app.use(expressErrorHandler())` works whether `initAegisOps()` ran before or after
 * middleware registration).
 */
export function expressErrorHandler(options = {}) {
  const minStatus = options?.minStatus ?? 500;
  return function aegisOpsExpressMiddleware(err, req, res, next) {
    if (!defaultClient) {
      return next(err);
    }
    return defaultClient.expressErrorHandler({ minStatus })(err, req, res, next);
  };
}

export async function flush(timeoutMs = 5_000) {
  if (!defaultClient) {
    return { flushed: true, drained: 0, remaining: 0, results: [] };
  }
  return defaultClient.flush(timeoutMs);
}

export default {
  AegisOpsClient,
  VALID_SEVERITIES,
  initAegisOps,
  getAegisOpsClient,
  captureException,
  captureAlert,
  expressErrorHandler,
  flush,
};
