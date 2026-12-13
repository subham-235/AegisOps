# AegisOps BullMQ Background Worker (Production Dockerfile)
#
# Uses `node:20-slim` (glibc) so local ONNX embeddings (`Xenova/all-MiniLM-L6-v2`)
# run reliably inside the container alongside BullMQ and LangChain Groq.
FROM node:20-slim

WORKDIR /app

# Install production dependencies deterministically and prepare writable /app + HF cache for `node`
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force \
  && mkdir -p /app/.cache/huggingface \
  && chown -R node:node /app

# Copy worker application code owned by non-root `node` user
COPY --chown=node:node . .

ENV NODE_ENV=production \
    HF_HOME=/app/.cache/huggingface

USER node

CMD ["node", "src/index.js"]
