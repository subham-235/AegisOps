/**
 * Lightweight structured console logger for AegisOps server.
 * Keeps output readable during local learning and debugging without heavy dependencies.
 */
function formatLine(level, scope, message, meta) {
  const timestamp = new Date().toISOString();
  const base = `[${timestamp}] [${level}] [${scope}] ${message}`;
  if (meta !== undefined) {
    return `${base} ${JSON.stringify(meta)}`;
  }
  return base;
}

export const logger = {
  info(scope, message, meta) {
    console.log(formatLine('INFO', scope, message, meta));
  },
  warn(scope, message, meta) {
    console.warn(formatLine('WARN', scope, message, meta));
  },
  error(scope, message, meta) {
    console.error(formatLine('ERROR', scope, message, meta));
  },
};
