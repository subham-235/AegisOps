const AUTH_STORAGE_KEY = 'aegisops_auth';

let onTokenRefreshedCallback = null;
let onAuthExpiredCallback = null;
let inFlightRefreshPromise = null;

export function getStoredAuth() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setStoredAuth(authData) {
  if (!authData) {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    return;
  }
  localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authData));
}

export function clearStoredAuth() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
}

export function registerAuthHandlers({ onTokenRefreshed, onAuthExpired }) {
  onTokenRefreshedCallback = onTokenRefreshed;
  onAuthExpiredCallback = onAuthExpired;
}

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseJsonSafe(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').trim().replace(/\/+$/, '');

function resolveApiUrl(path) {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalizedPath}` : normalizedPath;
}

async function refreshAccessToken() {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async () => {
    const stored = getStoredAuth();
    if (!stored?.refreshToken) {
      throw new ApiError(401, 'NO_REFRESH_TOKEN', 'Session expired. Please log in again.');
    }

    let res;
    try {
      res = await fetch(resolveApiUrl('/api/v1/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: stored.refreshToken }),
        signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const message =
        err?.name === 'TimeoutError'
          ? 'Session refresh timed out. Please log in again.'
          : 'Network error while refreshing session.';
      throw new ApiError(504, 'REQUEST_TIMEOUT', message);
    }

    const data = await parseJsonSafe(res);
    if (!res.ok || !data?.accessToken) {
      clearStoredAuth();
      if (onAuthExpiredCallback) onAuthExpiredCallback();
      throw new ApiError(
        res.status,
        data?.code || 'REFRESH_FAILED',
        data?.message || 'Session expired. Please log in again.'
      );
    }

    const nextAuth = { ...stored, accessToken: data.accessToken };
    setStoredAuth(nextAuth);
    if (onTokenRefreshedCallback) onTokenRefreshedCallback(data.accessToken);
    return data.accessToken;
  })().finally(() => {
    inFlightRefreshPromise = null;
  });

  return inFlightRefreshPromise;
}

const SKIP_REFRESH_PATHS = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/register',
  '/api/v1/auth/register-org',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
]);

/**
 * Shared fetch wrapper for AegisOps API endpoints.
 * Automatically injects the Bearer access token and performs a single
 * transparent /api/v1/auth/refresh retry on 401 token expiration.
 */
export async function apiRequest(
  path,
  { method = 'GET', body, headers = {}, signal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}
) {
  const executeFetch = async (overrideToken = null) => {
    const stored = getStoredAuth();
    const token = overrideToken ?? stored?.accessToken;
    const requestHeaders = { ...headers };

    if (body !== undefined && !requestHeaders['Content-Type']) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    if (token) {
      requestHeaders.Authorization = `Bearer ${token}`;
    }

    let res;
    try {
      res = await fetch(resolveApiUrl(path), {
        method,
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: signal ?? AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new ApiError(
          504,
          'REQUEST_TIMEOUT',
          'Server request timed out. Please retry in a moment.'
        );
      }
      throw err;
    }
    const data = await parseJsonSafe(res);
    return { res, data };
  };

  let { res, data } = await executeFetch();

  if (res.status === 401 && !SKIP_REFRESH_PATHS.has(path)) {
    try {
      const freshToken = await refreshAccessToken();
      ({ res, data } = await executeFetch(freshToken));
    } catch (refreshErr) {
      if (refreshErr instanceof ApiError) {
        throw refreshErr;
      }
      throw new ApiError(401, 'UNAUTHORIZED', 'Session expired. Please log in again.');
    }
  }

  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.code || 'REQUEST_ERROR',
      data?.message || `Request failed with status ${res.status}`,
      data?.details || null
    );
  }

  return data;
}
