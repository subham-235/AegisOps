import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  addBreadcrumb,
  clearBreadcrumbs,
  configureBreadcrumbs,
  getActiveScope,
  withScope,
} from './breadcrumbs.js';
import { createRedactSet, sanitizeEvent } from './sanitizer.js';
import { createBurstCoalescer, createCircuitBreaker } from './resilience.js';

export const DEFAULT_BASE_URL = 'https://aegisops-6mcp.onrender.com';
export const VALID_SEVERITIES = new Set(['CRITICAL', 'WARNING', 'INFO']);

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);
const SDK_KEY_PREFIX = 'sdk_';

let activeProcessHookHandlers = null;

function removeActiveProcessHooks() {
  if (!activeProcessHookHandlers) {
    return;
  }
  if (activeProcessHookHandlers.onUncaughtException) {
    process.off('uncaughtException', activeProcessHookHandlers.onUncaughtException);
  }
  if (activeProcessHookHandlers.onUnhandledRejection) {
    process.off('unhandledRejection', activeProcessHookHandlers.onUnhandledRejection);
  }
  activeProcessHookHandlers = null;
}

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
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

function resolveBaseUrl(baseUrl) {
  const optionUrl = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  const envUrl =
    typeof process.env.AEGISOPS_BASE_URL === 'string' ? process.env.AEGISOPS_BASE_URL.trim() : '';
  const selected = optionUrl || envUrl || DEFAULT_BASE_URL;
  return selected.replace(/\/+$/, '');
}

function truncateString(value, maxLength) {
  if (value === undefined || value === null) {
    return '';
  }
  const str = String(value);
  return str.length > maxLength ? str.slice(0, maxLength) : str;
}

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
  const exponential = baseDelayMs * 2 ** attempt;
  const jitterMultiplier = 0.5 + Math.random() * 0.5;
  return Math.round(exponential * jitterMultiplier);
}

export class AegisOpsClient {
  constructor(options = {}) {
    const rawApiKey =
      options.apiKey !== undefined ? options.apiKey : process.env.AEGISOPS_API_KEY;
    if (!rawApiKey || typeof rawApiKey !== 'string' || !rawApiKey.trim()) {
      throw new Error('AegisOpsClient requires a non-empty `apiKey` option');
    }

    this.apiKey = rawApiKey.trim();
    this.baseUrl = resolveBaseUrl(options.baseUrl);
    this.ingestUrl = `${this.baseUrl}/api/v1/ingest`;
    this.service =
      truncateString(
        options.service || process.env.AEGISOPS_SERVICE || 'unknown-service',
        80
      ) || 'unknown-service';
    this.environment = String(
      options.environment ||
        process.env.AEGISOPS_ENVIRONMENT ||
        process.env.NODE_ENV ||
        'development'
    );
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
    this.redactSet = createRedactSet(options.redactKeys);
    this.beforeSend = typeof options.beforeSend === 'function' ? options.beforeSend : null;

    configureBreadcrumbs({ maxBreadcrumbs: options.maxBreadcrumbs });

    this.coalescer = createBurstCoalescer({
      windowMs: options.coalesceWindowMs ?? 5_000,
      maxKeys: options.coalesceMaxKeys ?? 500,
    });

    this.circuitBreaker = createCircuitBreaker({
      threshold: options.circuitBreakerThreshold ?? 5,
      cooldownMs: options.circuitBreakerCooldownMs ?? 30_000,
    });

    this.inFlight = new Set();
    this._globalHooks = null;

    if (Boolean(options.autoCaptureProcessErrors ?? options.captureUncaught)) {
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
      }
      return;
    }
    if (this.debug) {
      console.error('[aegisops-sdk] Delivery failed:', err?.message || err, context || '');
    }
  }

  getCircuitBreakerState() {
    return this.circuitBreaker.getState();
  }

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
          this.circuitBreaker.recordOutcome({ ok: true, status: response.status });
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
          this.circuitBreaker.recordOutcome({ ok: false, status: response.status });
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
          this.circuitBreaker.recordOutcome({ ok: false, status: lastStatus });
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

    this.circuitBreaker.recordOutcome({ ok: false, status: lastStatus });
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
    let settledViaBreaker = false;
    const promise = this._sendWithRetries(payload)
      .then((result) => {
        settledViaBreaker = true;
        return result;
      })
      .catch((err) => {
        if (!settledViaBreaker) {
          this.circuitBreaker.recordOutcome({ ok: false, status: null });
        }
        throw err;
      })
      .finally(() => {
        this.inFlight.delete(promise);
      });
    this.inFlight.add(promise);
    return promise;
  }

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

    const callerMetadata = isPlainRecord(metadata) ? metadata : {};
    const activeScope = getActiveScope();

    const mergedTags = {
      ...activeScope.tags,
      ...(isPlainRecord(callerMetadata.tags) ? callerMetadata.tags : {}),
    };
    const mergedExtra = {
      ...activeScope.extra,
      ...(isPlainRecord(callerMetadata.extra) ? callerMetadata.extra : {}),
    };
    const mergedBreadcrumbs = [
      ...activeScope.breadcrumbs,
      ...(Array.isArray(callerMetadata.breadcrumbs) ? callerMetadata.breadcrumbs : []),
    ];

    const rawMetadata = {
      environment: this.environment,
      sdk: 'aegisops-sdk/1.0.0',
      ...callerMetadata,
      ...(Object.keys(mergedTags).length > 0 ? { tags: mergedTags } : {}),
      ...(Object.keys(mergedExtra).length > 0 ? { extra: mergedExtra } : {}),
      ...(mergedBreadcrumbs.length > 0 ? { breadcrumbs: mergedBreadcrumbs } : {}),
    };

    const rawPayload = {
      service: resolvedService,
      severity: resolvedSeverity,
      message: resolvedMessage,
      ...(resolvedStack ? { stack: resolvedStack } : {}),
      metadata: rawMetadata,
      timestamp: resolvedTimestamp,
      idempotencyKey: resolvedIdempotencyKey,
    };

    let eventPayload = sanitizeEvent(rawPayload, this.redactSet);

    if (this.beforeSend) {
      try {
        const hookResult = this.beforeSend(eventPayload);
        if (hookResult === null || hookResult === false) {
          return Promise.resolve({
            ok: false,
            dropped: true,
            reason: 'beforeSend',
            status: null,
            jobId: null,
            deduplicated: false,
            idempotencyKey: eventPayload.idempotencyKey,
          });
        }
        if (hookResult && typeof hookResult === 'object') {
          eventPayload = hookResult;
        }
      } catch (err) {
        this._reportInternalError(err, { phase: 'beforeSend' });
        return Promise.resolve({
          ok: false,
          dropped: true,
          reason: 'beforeSend_error',
          error: err?.message || 'beforeSend failed',
          status: null,
          jobId: null,
          deduplicated: false,
          idempotencyKey: eventPayload.idempotencyKey,
        });
      }
    }

    const coalesceDecision = this.coalescer.shouldDrop({
      service: eventPayload.service,
      severity: eventPayload.severity,
      message: eventPayload.message,
    });
    if (coalesceDecision.dropped) {
      this._logDebug('Dropped duplicate event within coalesce window', {
        fingerprint: coalesceDecision.fingerprint,
      });
      return Promise.resolve({
        ok: false,
        dropped: true,
        coalesced: true,
        reason: 'coalesced',
        status: null,
        jobId: null,
        deduplicated: true,
        idempotencyKey: eventPayload.idempotencyKey,
      });
    }

    const gate = this.circuitBreaker.canRequest();
    if (!gate.allowed) {
      this._logDebug('Short-circuited request while circuit breaker is open', {
        state: gate.state,
      });
      return Promise.resolve({
        ok: false,
        dropped: true,
        circuitOpen: true,
        reason: 'circuit_breaker_open',
        status: null,
        jobId: null,
        deduplicated: false,
        idempotencyKey: eventPayload.idempotencyKey,
      });
    }

    return this._trackDispatch(eventPayload);
  }

  captureException(error, context = {}) {
    const normalizedError =
      error instanceof Error
        ? error
        : new Error(typeof error === 'string' ? error : JSON.stringify(error) || 'Unknown error');

    const baseMetadata = isPlainRecord(context?.metadata) ? context.metadata : {};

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

  wrapHandler(fn, options = {}) {
    return wrapHandler(fn, { ...options, client: this });
  }

  installGlobalHandlers() {
    if (this._globalHooks && activeProcessHookHandlers === this._globalHooks) {
      return;
    }

    removeActiveProcessHooks();

    let handlingUncaught = false;

    const onUncaughtException = (err) => {
      if (handlingUncaught) {
        return;
      }
      handlingUncaught = true;

      process.off('uncaughtException', onUncaughtException);
      if (activeProcessHookHandlers?.onUncaughtException === onUncaughtException) {
        activeProcessHookHandlers.onUncaughtException = null;
      }
      if (this._globalHooks?.onUncaughtException === onUncaughtException) {
        this._globalHooks.onUncaughtException = null;
      }

      const capturePromise = this.captureException(err, {
        severity: 'CRITICAL',
        metadata: { hook: 'uncaughtException', pid: process.pid },
      });

      Promise.allSettled([capturePromise, this.flush(2_500)]).finally(() => {
        process.nextTick(() => {
          throw err;
        });
      });
    };

    const onUnhandledRejection = (reason) => {
      const capturePromise = this.captureException(reason, {
        severity: 'CRITICAL',
        metadata: { hook: 'unhandledRejection', pid: process.pid },
      });
      void Promise.allSettled([capturePromise, this.flush(2_500)]);
    };

    process.on('uncaughtException', onUncaughtException);
    process.on('unhandledRejection', onUnhandledRejection);

    const hooks = { onUncaughtException, onUnhandledRejection };
    this._globalHooks = hooks;
    activeProcessHookHandlers = hooks;
  }

  unhookGlobalHandlers() {
    if (!this._globalHooks) {
      return;
    }
    if (this._globalHooks.onUncaughtException) {
      process.off('uncaughtException', this._globalHooks.onUncaughtException);
    }
    if (this._globalHooks.onUnhandledRejection) {
      process.off('unhandledRejection', this._globalHooks.onUnhandledRejection);
    }
    if (activeProcessHookHandlers === this._globalHooks) {
      activeProcessHookHandlers = null;
    }
    this._globalHooks = null;
  }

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
  removeActiveProcessHooks();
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

export function expressErrorHandler(options = {}) {
  const minStatus = options?.minStatus ?? 500;
  return function aegisOpsExpressMiddleware(err, req, res, next) {
    if (!defaultClient) {
      return next(err);
    }
    return defaultClient.expressErrorHandler({ minStatus })(err, req, res, next);
  };
}

export function wrapHandler(fn, options = {}) {
  if (typeof fn !== 'function') {
    throw new TypeError('wrapHandler requires a function handler');
  }
  const handlerName = options.name || options.handlerName || fn.name || 'anonymous';
  const scopeData = {
    tags: {
      ...(isPlainRecord(options.tags) ? options.tags : {}),
      handler: handlerName,
    },
    extra: {
      ...(isPlainRecord(options.extra) ? options.extra : {}),
    },
  };

  return async function wrappedAegisOpsHandler(...args) {
    const startMs = performance.now();
    return withScope(scopeData, async () => {
      try {
        return await fn.apply(this, args);
      } catch (err) {
        const durationMs = Number((performance.now() - startMs).toFixed(2));
        const activeClient = options.client || defaultClient;
        if (activeClient) {
          const capturePromise = activeClient.captureException(err, {
            service: options.service,
            severity: options.severity || 'CRITICAL',
            metadata: {
              ...(isPlainRecord(options.metadata) ? options.metadata : {}),
              handlerName,
              durationMs,
            },
          });
          if (options.flushOnError === true) {
            await Promise.allSettled([capturePromise]);
            await activeClient.flush(options.flushTimeoutMs ?? 2_000);
          }
        }
        throw err;
      }
    });
  };
}

export async function flush(timeoutMs = 5_000) {
  if (!defaultClient) {
    return { flushed: true, drained: 0, remaining: 0, results: [] };
  }
  return defaultClient.flush(timeoutMs);
}

export { addBreadcrumb, withScope, getActiveScope, clearBreadcrumbs, configureBreadcrumbs };

export default {
  DEFAULT_BASE_URL,
  AegisOpsClient,
  VALID_SEVERITIES,
  initAegisOps,
  getAegisOpsClient,
  captureException,
  captureAlert,
  expressErrorHandler,
  wrapHandler,
  addBreadcrumb,
  withScope,
  flush,
};
