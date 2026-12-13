import { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';

import { env } from '../config/env.js';
import { prefixKey, redis } from '../db/redis.js';
import { verifyAccessToken } from '../utils/jwt.js';
import { logger } from '../utils/logger.js';

const REALTIME_EVENTS_CHANNEL = prefixKey('realtime:events');
const SOCKET_ADAPTER_PREFIX = `${env.REDIS_KEY_PREFIX}socket.io`;

let io = null;
let pubClient = null;
let subClient = null;
let workerSubClient = null;

async function safeCloseRedisClient(client) {
  if (!client || client.status === 'end') {
    return;
  }
  if (client.status === 'ready' || client.status === 'connect') {
    await client.quit();
  } else {
    client.disconnect();
  }
}

/**
 * Initializes Socket.io on top of the Node `http.Server` and wires two Redis
 * Pub/Sub bridges:
 *   1. `@socket.io/redis-adapter` (`aegisops:socket.io`) so multiple API instances
 *      behind a load balancer/NGINX share room broadcasts seamlessly.
 *   2. Dedicated `workerSubClient` subscribed to `aegisops:realtime:events` where
 *      the standalone `worker/` publishes `INCIDENT_CREATED` / `INCIDENT_UPDATED`.
 */
export async function initSocketServer(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: true,
      credentials: true,
    },
  });

  // Duplicate our existing ioredis client cleanly so we reuse connection options
  // while keeping dedicated pub/sub sockets as required by Redis Pub/Sub mode.
  pubClient = redis.duplicate();
  subClient = redis.duplicate();
  workerSubClient = redis.duplicate();

  for (const [label, client] of [
    ['socket:pub', pubClient],
    ['socket:sub', subClient],
    ['socket:workerSub', workerSubClient],
  ]) {
    client.on('error', (err) => {
      logger.error(label, 'Socket Redis client error', { message: err.message });
    });
  }

  io.adapter(
    createAdapter(pubClient, subClient, {
      key: SOCKET_ADAPTER_PREFIX,
    })
  );

  // Authenticate every WebSocket handshake using the user's JWT access token.
  // Rejects unauthenticated clients BEFORE any room subscription can happen.
  io.use((socket, next) => {
    try {
      const handshakeToken = socket.handshake.auth?.token;
      const headerAuth = socket.handshake.headers?.authorization;
      const bearerToken =
        typeof headerAuth === 'string' && /^Bearer\s+(.+)$/i.test(headerAuth)
          ? headerAuth.replace(/^Bearer\s+/i, '').trim()
          : '';

      const token =
        typeof handshakeToken === 'string' && handshakeToken.trim()
          ? handshakeToken.trim()
          : bearerToken;

      if (!token) {
        return next(new Error('Unauthorized: missing authentication token'));
      }

      const decoded = verifyAccessToken(token);
      if (!decoded?.userId || !decoded?.orgId || !decoded?.role) {
        return next(new Error('Unauthorized: invalid token claims'));
      }

      socket.user = {
        userId: decoded.userId,
        orgId: decoded.orgId,
        role: decoded.role,
        email: decoded.email,
        name: decoded.name || decoded.email,
      };

      return next();
    } catch (err) {
      return next(new Error(`Unauthorized: ${err.message}`));
    }
  });

  io.on('connection', (socket) => {
    // Multi-tenant isolation: place this socket exclusively inside its own
    // organization's room (`org:<orgId>`) so events never cross tenant boundaries.
    const orgRoom = `org:${socket.user.orgId}`;
    socket.join(orgRoom);

    logger.info('socket', 'Client connected to real-time room', {
      socketId: socket.id,
      userId: socket.user.userId,
      orgRoom,
    });

    // Forward live War Room typing indicators strictly to teammates in `orgRoom`
    // across all API replicas via `@socket.io/redis-adapter`.
    socket.on('incident:typing', (payload) => {
      const incidentId =
        typeof payload?.incidentId === 'string' ? payload.incidentId.trim() : '';
      if (!incidentId || incidentId.length > 64) {
        return;
      }
      const userName =
        typeof payload?.userName === 'string' && payload.userName.trim()
          ? payload.userName.trim().slice(0, 80)
          : socket.user.name || socket.user.email;

      socket.to(orgRoom).emit('incident:typing', {
        incidentId,
        userId: socket.user.userId,
        userName,
        timestamp: new Date().toISOString(),
      });
    });

    socket.on('disconnect', (reason) => {
      logger.info('socket', 'Client disconnected', {
        socketId: socket.id,
        orgRoom,
        reason,
      });
    });
  });

  // Subscribe to background worker notifications from Day 06
  await workerSubClient.subscribe(REALTIME_EVENTS_CHANNEL);
  workerSubClient.on('message', (channel, rawMessage) => {
    if (channel !== REALTIME_EVENTS_CHANNEL) {
      return;
    }

    try {
      const payload = JSON.parse(rawMessage);
      if (payload?.orgId && io) {
        const room = `org:${payload.orgId}`;
        // IMPORTANT HORIZONTAL-SCALING DETAIL:
        // Redis Pub/Sub ALREADY delivers `aegisops:realtime:events` to EVERY Express
        // instance. Using `io.local.to(...)` emits only to sockets connected to
        // THIS server instead of re-broadcasting via `@socket.io/redis-adapter`
        // (which would deliver N duplicate events when N API servers are running).
        if (payload.event === 'WAR_ROOM_MESSAGE') {
          io.local.to(room).emit('incident:message', payload);
        } else if (payload.event === 'AI_AGENT_STEP') {
          io.local.to(room).emit('AI_AGENT_STEP', payload);
        } else if (payload.event === 'AI_DIAGNOSIS_READY') {
          io.local.to(room).emit('AI_DIAGNOSIS_READY', payload);
        } else if (payload.event === 'AGENT_ACTION_PROPOSED') {
          io.local.to(room).emit('AGENT_ACTION_PROPOSED', payload);
        } else if (payload.event === 'POSTMORTEM_READY') {
          io.local.to(room).emit('POSTMORTEM_READY', payload);
        } else if (payload.event === 'AI_COPILOT_STATUS') {
          io.local.to(room).emit('AI_COPILOT_STATUS', payload);
        } else {
          io.local.to(room).emit('incident:event', payload);
        }
      }
    } catch (err) {
      logger.warn('socket', 'Failed to parse worker realtime event', {
        message: err.message,
      });
    }
  });

  logger.info('socket', 'Socket.io server & Redis Pub/Sub bridge initialized', {
    adapterPrefix: SOCKET_ADAPTER_PREFIX,
    workerChannel: REALTIME_EVENTS_CHANNEL,
  });

  return io;
}

/**
 * Emits a real-time Socket.io event strictly to all connected clients
 * belonging to `orgId`.
 */
export function emitToOrg(orgId, eventName, payload) {
  if (!io || !orgId) {
    return;
  }
  io.to(`org:${orgId}`).emit(eventName, payload);
}

/**
 * Gracefully closes Socket.io and its dedicated Redis Pub/Sub connections.
 */
export async function closeSocketServer() {
  if (io) {
    await new Promise((resolve) => {
      io.close(() => resolve());
    });
    io = null;
  }

  await Promise.allSettled([
    safeCloseRedisClient(workerSubClient),
    safeCloseRedisClient(pubClient),
    safeCloseRedisClient(subClient),
  ]);

  workerSubClient = null;
  pubClient = null;
  subClient = null;
  logger.info('socket', 'Socket.io & Redis Pub/Sub clients closed');
}
