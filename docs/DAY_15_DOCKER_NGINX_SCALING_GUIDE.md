# Day 15 Guide: Dockerization, NGINX Load Balancing & Horizontal Scaling

## 1. How NGINX Distributes API Traffic & Proxies WebSockets

In `docker-compose.yml`, the React 19 production bundle and NGINX reverse proxy sit inside `gateway` (`http://localhost:8080`), acting as the single entry door for browsers and ingestion clients:

- **HTTP API Round-Robin (`location /api/`):** `upstream aegisops_api` lists `api-1:5000` and `api-2:5000` with `keepalive 32;`. NGINX alternates incoming API calls cleanly across both Express replicas. Every API response carries `X-AegisOps-Instance` and `GET /api/v1/health` returns `instanceId` (`os.hostname()`), so you can watch requests alternate between container IDs in real time.
- **WebSocket Upgrade (`location /socket.io/`):** WebSockets start as HTTP `GET` requests asking to upgrade the TCP connection cleanly. Forwarding `Upgrade $http_upgrade`, `Connection "upgrade"`, `proxy_http_version 1.1`, and `proxy_read_timeout 86400s` ensures live War Room tabs stay open all day without hitting NGINX's default 60-second idle disconnect.
- **SPA Routing (`location /`):** `try_files $uri $uri/ /index.html;` ensures refreshing deep client routes such as `/incidents/<uuid>`, `/runbooks`, or `/chaos` never triggers an NGINX `404`.

---

## 2. Why `@socket.io/redis-adapter` Syncs Events Across Containers

When `gateway` load balances across `api-1` and `api-2`:
- Engineer A's browser tab may open its WebSocket on `api-1`.
- Engineer B's browser tab (or a REST `POST /api/v1/incidents/:id/messages` call) may land on `api-2`.

Without an external pub/sub bus, `api-2`'s in-memory `io.to('org:...').emit(...)` would never reach Engineer A's socket on `api-1`. Because `server/src/realtime/socket.js` binds **`@socket.io/redis-adapter`** over Redis Cloud (`aegisops:socket.io`), every emission automatically publishes across Redis so **both** `api-1` and `api-2` deliver real-time events to their connected browser tabs simultaneously.

Similarly, background `worker` replicas publish `INCIDENT_CREATED`, `AI_AGENT_STEP`, and `AGENT_ACTION_PROPOSED` events to Redis channel `aegisops:realtime:events`, which every API container subscribes to and fans out to its connected organization rooms.

---

## 3. Why `node:20-slim` (glibc) Over `node:20-alpine` (musl)

Our semantic embedding pipeline (`@huggingface/transformers` running `Xenova/all-MiniLM-L6-v2` locally) executes native C++ binaries via `onnxruntime-node`. Those prebuilt native binaries link against standard GNU C libraries (**`glibc`** and **`libstdc++`**).

Alpine Linux strips out `glibc` in favor of `musl libc`, which frequently triggers cryptic dynamic linker errors when loading ONNX shared objects. Using **`node:20-slim`** (minimal Debian Bookworm with `glibc`) keeps container sizes lean while running ONNX inference reliably with zero native build toolchains required, and `HF_HOME=/app/.cache/huggingface` lets the non-root `node` user cache model files cleanly.

---

## 4. Connection Budget Math & Cluster Verification

Because both API replicas and both Worker replicas connect externally to your managed Neon PostgreSQL and Redis Cloud instances:
- **`PG_POOL_MAX=5`** on `api-1`, `api-2`, and `worker` (`replicas: 2`) caps total cluster connections at `4 * 5 = 20` PostgreSQL slots—preventing connection exhaustion under horizontal scale.
- **`WORKER_CONCURRENCY=4`** per worker replica drains `ingest-alerts` up to `8` concurrent jobs across the fleet while PostgreSQL `SELECT ... FOR UPDATE` locks keep incident correlation and dedup race-condition-free.

### Verify the Full Cluster

1. Ensure Docker Desktop is started.
2. Build and launch all 4 services (5 containers total: `api-1`, `api-2`, `worker-1`, `worker-2`, `gateway`):
   ```powershell
   docker compose up --build -d
   ```
3. Prove NGINX balances across both API containers:
   ```powershell
   npm --prefix server run verify:cluster
   ```
4. Open `http://localhost:8080`, navigate to `/chaos`, trigger **25-Alert Traffic Storm**, and inspect both worker replicas processing jobs concurrently:
   ```powershell
   docker compose logs -f worker
   ```
5. Shut down cleanly when finished:
   ```powershell
   docker compose down
   ```
