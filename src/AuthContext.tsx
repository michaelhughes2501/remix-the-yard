import React, { createContext, useContext, useState, useEffect } from 'react';
import { NEON_AUTH_ENABLED, currentToken, signOut } from './lib/neon-auth-client';

// Neon Auth tokens last 15 minutes, so the context picks up a fresh one often.
const TOKEN_REFRESH_MS = 60_000;

interface AuthContextType {
  user: any;
  token: string | null;
  login: (token: string, user: any) => void;
  logout: () => void;
  isLoading: boolean;
  updateUser: (updatedFields: any) => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<any>(null);
  const [token, setToken] = useState<string | null>(NEON_AUTH_ENABLED ? null : localStorage.getItem('token'));
  const [isLoading, setIsLoading] = useState(true);

  // With Neon Auth, the session lives with Neon Auth; read its token now and keep it fresh.
  useEffect(() => {
    if (!NEON_AUTH_ENABLED) return;
    let stopped = false;
    const refresh = async () => {
      const next = await currentToken().catch(() => null);
      if (!stopped) {
        setToken(next);
        if (!next) {
          setUser(null);
          setIsLoading(false);
        }
      }
    };
    refresh();
    const timer = setInterval(refresh, TOKEN_REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    // A refreshed Neon Auth token is for the same member, so there's no need to reload them.
    if (token && NEON_AUTH_ENABLED && user) return;
    if (token) {
      fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` }
      })
      .then(res => res.json())
      .then(data => {
        if (data.user) {
          setUser(data.user);
        } else {
          setToken(null);
          setUser(null);
          localStorage.removeItem('token');
        }
      })
      .catch(() => {
        setToken(null);
        setUser(null);
        localStorage.removeItem('token');
      })
      .finally(() => setIsLoading(false));
    } else if (!NEON_AUTH_ENABLED) {
      setIsLoading(false);
    }
  }, [token]);

  const login = (newToken: string, userData: any) => {
    if (!NEON_AUTH_ENABLED) localStorage.setItem('token', newToken);
    setToken(newToken);
    setUser(userData);
  };

  const logout = async () => {
    if (NEON_AUTH_ENABLED) {
      await signOut().catch(console.error);
    } else if (token) {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      }).catch(console.error);
    }
    localStorage.removeItem('token');
    setToken(null);
    setUser(null);
  };

  const updateUser = (updatedFields: any) => {
    setUser((prev: any) => prev ? { ...prev, ...updatedFields } : null);
  };

  return (
    <AuthContext.Provider value={{ user, token, login, logout, isLoading, updateUser }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
};
