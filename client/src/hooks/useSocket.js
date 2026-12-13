import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { useAuth } from '../context/AuthContext.jsx';

const SocketContext = createContext(null);

/**
 * Maintains ONE shared Socket.io connection per authenticated browser tab.
 * Passing `auth: { token: accessToken }` lets the backend JWT middleware verify
 * identity during the handshake and isolate events to room `org:<orgId>`.
 */
export function SocketProvider({ children }) {
  const { accessToken, isAuthenticated } = useAuth();
  const [connectionStatus, setConnectionStatus] = useState('disconnected');
  const socketRef = useRef(null);
  const listenersRef = useRef(new Map());

  useEffect(() => {
    if (!isAuthenticated || !accessToken) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setConnectionStatus('disconnected');
      return undefined;
    }

    setConnectionStatus('reconnecting');

    const socketOrigin = (
      import.meta.env.VITE_SOCKET_URL ||
      import.meta.env.VITE_API_URL ||
      ''
    )
      .trim()
      .replace(/\/+$/, '');

    const socket = io(socketOrigin || '/', {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
    });

    socketRef.current = socket;

    socket.on('connect', () => {
      setConnectionStatus('connected');
    });

    socket.on('disconnect', () => {
      setConnectionStatus('disconnected');
    });

    socket.on('connect_error', () => {
      setConnectionStatus('reconnecting');
    });

    socket.io.on('reconnect_attempt', () => {
      setConnectionStatus('reconnecting');
    });

    socket.io.on('reconnect', () => {
      setConnectionStatus('connected');
    });

    // Forward registered events to all active React subscribers cleanly
    const dispatchEvent = (eventName) => (payload) => {
      const handlers = listenersRef.current.get(eventName);
      if (!handlers) return;
      for (const handler of handlers) {
        handler(payload);
      }
    };

    const onIncidentEvent = dispatchEvent('incident:event');
    const onIncidentMessage = dispatchEvent('incident:message');
    const onIncidentTyping = dispatchEvent('incident:typing');
    const onAiCopilotStatus = dispatchEvent('AI_COPILOT_STATUS');

    socket.on('incident:event', onIncidentEvent);
    socket.on('incident:message', onIncidentMessage);
    socket.on('incident:typing', onIncidentTyping);
    socket.on('AI_COPILOT_STATUS', onAiCopilotStatus);

    return () => {
      socket.off('incident:event', onIncidentEvent);
      socket.off('incident:message', onIncidentMessage);
      socket.off('incident:typing', onIncidentTyping);
      socket.off('AI_COPILOT_STATUS', onAiCopilotStatus);
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setConnectionStatus('disconnected');
    };
  }, [accessToken, isAuthenticated]);

  const subscribe = useCallback((eventName, handler) => {
    if (!listenersRef.current.has(eventName)) {
      listenersRef.current.set(eventName, new Set());
    }
    const set = listenersRef.current.get(eventName);
    set.add(handler);

    return () => {
      set.delete(handler);
      if (set.size === 0) {
        listenersRef.current.delete(eventName);
      }
    };
  }, []);

  const emitTyping = useCallback((incidentId, userName) => {
    if (!socketRef.current?.connected || !incidentId) {
      return;
    }
    socketRef.current.emit('incident:typing', {
      incidentId,
      userName,
    });
  }, []);

  return createElement(
    SocketContext.Provider,
    { value: { connectionStatus, subscribe, emitTyping } },
    children
  );
}

export function useSocket() {
  const ctx = useContext(SocketContext);
  if (!ctx) {
    throw new Error('useSocket must be used inside a SocketProvider');
  }
  return ctx;
}
