# AegisOps API Server (Production Dockerfile)
#
# WHY `node:20-slim` (Debian glibc) INSTEAD OF `node:20-alpine` (musl)?
# `@huggingface/transformers` loads native `onnxruntime-node` bindings compiled
# against glibc + libstdc++. Alpine's musl libc breaks ONNX native binaries at load time.
FROM node:20-slim

WORKDIR /app

# Install only production dependencies cleanly from lockfile and grant `node` ownership of `/app`
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force \
  && mkdir -p /app/.cache/huggingface \
  && chown -R node:node /app

# Copy API source code owned by the non-root `node` user
COPY --chown=node:node . .

ENV NODE_ENV=production \
    PORT=5000 \
    HF_HOME=/app/.cache/huggingface

USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.js"]
