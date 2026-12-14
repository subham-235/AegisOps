import { AsyncLocalStorage } from 'node:async_hooks';

const DEFAULT_MAX_BREADCRUMBS = 15;
const scopeStorage = new AsyncLocalStorage();

let maxBreadcrumbsLimit = DEFAULT_MAX_BREADCRUMBS;
let globalBreadcrumbs = [];

function isPlainRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeLimit(limit) {
  const num = Number(limit);
  if (Number.isInteger(num) && num > 0) {
    return num;
  }
  return DEFAULT_MAX_BREADCRUMBS;
}

function pushToRingBuffer(buffer, entry, limit) {
  buffer.push(entry);
  while (buffer.length > limit) {
    buffer.shift();
  }
}

export function configureBreadcrumbs(options = {}) {
  if (options.maxBreadcrumbs !== undefined) {
    maxBreadcrumbsLimit = normalizeLimit(options.maxBreadcrumbs);
    while (globalBreadcrumbs.length > maxBreadcrumbsLimit) {
      globalBreadcrumbs.shift();
    }
  }
  return maxBreadcrumbsLimit;
}

export function clearBreadcrumbs() {
  const store = scopeStorage.getStore();
  if (store) {
    store.breadcrumbs.length = 0;
    return;
  }
  globalBreadcrumbs = [];
}

export function addBreadcrumb({ category = 'custom', message = '', level = 'info', data } = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    category: String(category || 'custom'),
    message: message === undefined || message === null ? '' : String(message),
    level: String(level || 'info'),
    ...(data !== undefined ? { data } : {}),
  };

  const store = scopeStorage.getStore();
  if (store) {
    pushToRingBuffer(store.breadcrumbs, entry, store.maxBreadcrumbs ?? maxBreadcrumbsLimit);
    return entry;
  }

  pushToRingBuffer(globalBreadcrumbs, entry, maxBreadcrumbsLimit);
  return entry;
}

export function withScope(scopeData, fn) {
  let resolvedScope = scopeData;
  let callback = fn;

  if (typeof scopeData === 'function' && callback === undefined) {
    callback = scopeData;
    resolvedScope = {};
  }

  if (typeof callback !== 'function') {
    throw new TypeError('withScope requires a callback function');
  }

  const parent = scopeStorage.getStore();
  const normalizedScope = isPlainRecord(resolvedScope) ? resolvedScope : {};
  const {
    tags: scopeTags,
    extra: scopeExtra,
    breadcrumbs: scopeBreadcrumbs,
    ...directFields
  } = normalizedScope;

  const mergedTags = {
    ...(parent?.tags || {}),
    ...(isPlainRecord(scopeTags) ? scopeTags : {}),
  };

  const mergedExtra = {
    ...(parent?.extra || {}),
    ...(isPlainRecord(scopeExtra) ? scopeExtra : {}),
    ...directFields,
  };

  const activeLimit = parent?.maxBreadcrumbs ?? maxBreadcrumbsLimit;
  const parentCrumbs = parent ? parent.breadcrumbs : globalBreadcrumbs;
  const initialBreadcrumbs = [...parentCrumbs];

  if (Array.isArray(scopeBreadcrumbs)) {
    for (const crumb of scopeBreadcrumbs) {
      if (isPlainRecord(crumb)) {
        pushToRingBuffer(initialBreadcrumbs, crumb, activeLimit);
      }
    }
  } else {
    while (initialBreadcrumbs.length > activeLimit) {
      initialBreadcrumbs.shift();
    }
  }

  const nextStore = {
    tags: mergedTags,
    extra: mergedExtra,
    breadcrumbs: initialBreadcrumbs,
    maxBreadcrumbs: activeLimit,
  };

  return scopeStorage.run(nextStore, callback);
}

export function getActiveScope() {
  const store = scopeStorage.getStore();
  if (!store) {
    return {
      tags: {},
      extra: {},
      breadcrumbs: [...globalBreadcrumbs],
    };
  }
  return {
    tags: { ...store.tags },
    extra: { ...store.extra },
    breadcrumbs: [...store.breadcrumbs],
  };
}
