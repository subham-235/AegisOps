import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  apiRequest,
  clearStoredAuth,
  getStoredAuth,
  registerAuthHandlers,
  setStoredAuth,
} from '../utils/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [auth, setAuth] = useState(() => getStoredAuth());
  const syncedTokenRef = useRef(null);

  useEffect(() => {
    registerAuthHandlers({
      onTokenRefreshed: (newAccessToken) => {
        setAuth((prev) => (prev ? { ...prev, accessToken: newAccessToken } : prev));
      },
      onAuthExpired: () => {
        setAuth(null);
      },
    });
  }, []);

  useEffect(() => {
    const token = auth?.accessToken;
    if (!token || syncedTokenRef.current === token) return;
    syncedTokenRef.current = token;

    apiRequest('/api/v1/auth/me')
      .then((data) => {
        if (!data?.user) return;
        setAuth((prev) => {
          if (!prev) return prev;
          const nextAuth = {
            ...prev,
            user: data.user,
            organization: data.organization || prev.organization,
          };
          setStoredAuth(nextAuth);
          return nextAuth;
        });
      })
      .catch(() => {
        // Non-blocking profile sync for freshly deployed fields like isSuperAdmin
      });
  }, [auth?.accessToken]);

  const persistSession = useCallback((sessionData) => {
    const nextAuth = {
      user: sessionData.user,
      organization: sessionData.organization,
      accessToken: sessionData.accessToken,
      refreshToken: sessionData.refreshToken,
    };
    setStoredAuth(nextAuth);
    setAuth(nextAuth);
    return nextAuth;
  }, []);

  const login = useCallback(
    async ({ email, password }) => {
      const data = await apiRequest('/api/v1/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      return persistSession(data);
    },
    [persistSession]
  );

  const registerOrg = useCallback(
    async ({ orgName, name, email, password }) => {
      const data = await apiRequest('/api/v1/auth/register-org', {
        method: 'POST',
        body: { orgName, name, email, password },
      });
      return persistSession(data);
    },
    [persistSession]
  );

  const register = useCallback(
    async ({ name, email, password, orgName, inviteCode }) => {
      const data = await apiRequest('/api/v1/auth/register', {
        method: 'POST',
        body: {
          name,
          email,
          password,
          ...(inviteCode?.trim() ? { inviteCode: inviteCode.trim() } : { orgName }),
        },
      });
      return persistSession(data);
    },
    [persistSession]
  );

  const logout = useCallback(async () => {
    try {
      if (auth?.accessToken) {
        await apiRequest('/api/v1/auth/logout', { method: 'POST' });
      }
    } catch {
      // Clear local session even if server logout fails
    } finally {
      clearStoredAuth();
      setAuth(null);
    }
  }, [auth?.accessToken]);

  const value = {
    user: auth?.user || null,
    organization: auth?.organization || null,
    accessToken: auth?.accessToken || null,
    isAuthenticated: Boolean(auth?.accessToken && auth?.user),
    login,
    register,
    registerOrg,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
