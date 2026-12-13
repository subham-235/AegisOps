# AegisOps React 19 + NGINX Gateway (Multi-Stage Production Dockerfile)
# Built with repo root context (`context: .`, `dockerfile: client/Dockerfile`) so
# NGINX loads `nginx/nginx.conf` directly into the final image cleanly.

# ---- Stage 1: Build optimized React 19 + Vite + Tailwind bundle ----
FROM node:20-slim AS builder

WORKDIR /app

COPY client/package*.json ./
RUN npm ci --legacy-peer-deps

COPY client/ ./
RUN npm run build

# ---- Stage 2: Serve static SPA + reverse-proxy API & Socket.io via NGINX ----
FROM nginx:1.27-alpine AS production

COPY nginx/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
