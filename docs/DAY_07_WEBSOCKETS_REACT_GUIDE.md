# Day 07 Guide: Socket.io + Redis Pub/Sub Real-Time Engine & React 19

Today we connected our isolated background `worker/` all the way to the React 19 dashboard so live outages appear and update in Chrome without ever clicking refresh.

---

## 1. End-to-End Real-Time Event Flow (Milliseconds)

```text
  1. worker/alert.processor.js commits incident to PostgreSQL
               │
               ▼
  2. pubRedis.publish('aegisops:realtime:events', JSON)
               │
               ▼
  3. server/src/realtime/socket.js (workerSubClient listening)
               │
               ▼
  4. io.to('org:<orgId>').emit('incident:event', payload)
               │
               ▼
  5. React useSocket() receives event -> updates React state + glow ring!
```

Notice why step 2 happens **after** PostgreSQL `COMMIT` in `worker/`:
- The moment React receives `incident:event`, PostgreSQL already has the committed row on disk.
- Even when 10 alerts arrive across 500ms, the UI increments `alertCount` from `1` → `10` smoothly in memory without polling `/api/v1/incidents`.

---

## 2. Why `@socket.io/redis-adapter` Is Required Behind NGINX

If you only run **1** Express server (`node src/index.js`), Socket.io keeps all connected browser sockets in local RAM.

But as soon as you scale horizontally to **2+ Express servers** behind an NGINX load balancer (Phase 4):
- Engineer A's browser might hold a WebSocket open to **Server 1**.
- Engineer B's browser might hold a WebSocket open to **Server 2**.
- When Engineer B clicks **Claim**, Server 2 calls `io.to('org:123').emit(...)`. Without an adapter, Engineer A on Server 1 would never see the update!

Adding `@socket.io/redis-adapter` (namespaced under `aegisops:socket.io`) bridges all Socket.io rooms across servers through Redis Pub/Sub so `io.to('org:123').emit(...)` reaches **every** connected engineer in that org regardless of which backend server they hit.

---

## 3. Multi-Tenant Isolation via JWT WebSocket Handshake Auth

A common WebSocket security bug is letting browsers connect freely and send `socket.emit('join', orgId)`—allowing any attacker to subscribe to another company's live outages!

In [server/src/realtime/socket.js](file:///c:/Users/deysu/OneDrive/Desktop/AegisOps/server/src/realtime/socket.js):
1. `io.use(...)` inspects `socket.handshake.auth.token` **during the initial WebSocket handshake**.
2. Missing, tampered, or expired JWTs are rejected immediately before any connection succeeds.
3. On success, `socket.join('org:' + socket.user.orgId)` places the client strictly into its own organization's room using the verified `orgId` signed inside the JWT—making cross-tenant eavesdropping impossible.
