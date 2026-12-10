'use client';

import React, { createContext, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { User, UserRole } from '@/types';
import { hasPermission, PERMISSIONS } from '@/lib/permissions';

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const IDLE_WARNING_MS = 28 * 60 * 1000;
const ACTIVITY_WRITE_THROTTLE_MS = 15 * 1000;
const AUTH_LAST_ACTIVITY_KEY = 'authLastActivityAt';
const ACTIVITY_EVENTS = ['click', 'keydown', 'mousedown', 'mousemove', 'scroll', 'touchstart'];

export interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  login: (email: string, password: string) => Promise<{ mfaRequired?: boolean; user?: User }>;
  verifyMfa: (code: string) => Promise<User>;
  logout: () => void;
  hasPermission: (permission: string) => boolean;
  refreshUser: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [showIdleWarning, setShowIdleWarning] = useState(false);
  const lastActivityWriteRef = useRef(0);

  const markActivity = useCallback((force = false) => {
    const now = Date.now();
    if (!force && now - lastActivityWriteRef.current < ACTIVITY_WRITE_THROTTLE_MS) {
      return;
    }

    lastActivityWriteRef.current = now;
    localStorage.setItem(AUTH_LAST_ACTIVITY_KEY, String(now));
    setShowIdleWarning(false);
  }, []);

  const getIdleDuration = useCallback(() => {
    const lastActivityAt = Number(localStorage.getItem(AUTH_LAST_ACTIVITY_KEY));
    if (!lastActivityAt) return 0;
    return Date.now() - lastActivityAt;
  }, []);

  const refreshUser = useCallback(async (setLoading = true) => {
    if (setLoading) {
      setIsLoading(true);
    }

    try {
      const response = await fetch('/api/auth/me');

      if (response.ok) {
        const userData = await response.json();
        setUser(userData);
      } else {
        localStorage.removeItem('authToken');
        localStorage.removeItem(AUTH_LAST_ACTIVITY_KEY);
        setUser(null);
      }
    } catch (error) {
      console.error('Failed to refresh user:', error);
      setUser(null);
    } finally {
      if (setLoading) {
        setIsLoading(false);
      }
    }
  }, []);

  // Initialize auth state on mount only
  useEffect(() => {
    refreshUser(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Login failed');
      }

      const { mfaRequired, user: userData } = await response.json();
      if (mfaRequired) { setUser(null); return { mfaRequired: true }; }
      localStorage.removeItem('authToken');
      markActivity(true);
      setUser(userData);
      return { user: userData as User };
    },
    [markActivity]
  );

  const verifyMfa = useCallback(async (code: string) => {
    const response = await fetch('/api/auth/mfa/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Verification failed');
    markActivity(true);
    setUser(result.user);
    return result.user as User;
  }, [markActivity]);

  useEffect(() => {
    if (user?.mfaSetupRequired && window.location.pathname !== '/account/security') window.location.replace('/account/security');
  }, [user, pathname]);

  const logout = useCallback(() => {
    void fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    localStorage.removeItem('authToken');
    localStorage.removeItem(AUTH_LAST_ACTIVITY_KEY);
    setShowIdleWarning(false);
    setUser(null);
  }, []);

  useEffect(() => {
    if (!user) {
      setShowIdleWarning(false);
      return;
    }

    if (!localStorage.getItem(AUTH_LAST_ACTIVITY_KEY)) {
      markActivity(true);
    }

    const checkIdleState = () => {
      const idleFor = getIdleDuration();

      if (idleFor >= IDLE_TIMEOUT_MS) {
        logout();
        return;
      }

      setShowIdleWarning(idleFor >= IDLE_WARNING_MS);
    };

    const handleActivity = () => {
      const idleFor = getIdleDuration();

      if (idleFor >= IDLE_TIMEOUT_MS) {
        logout();
        return;
      }

      if (idleFor >= IDLE_WARNING_MS) {
        setShowIdleWarning(true);
        return;
      }

      markActivity();
    };

    ACTIVITY_EVENTS.forEach((eventName) => {
      window.addEventListener(eventName, handleActivity, { passive: true });
    });
    window.addEventListener('focus', checkIdleState);
    document.addEventListener('visibilitychange', checkIdleState);

    const intervalId = window.setInterval(() => {
      checkIdleState();
    }, 15 * 1000);

    return () => {
      ACTIVITY_EVENTS.forEach((eventName) => {
        window.removeEventListener(eventName, handleActivity);
      });
      window.removeEventListener('focus', checkIdleState);
      document.removeEventListener('visibilitychange', checkIdleState);
      window.clearInterval(intervalId);
    };
  }, [getIdleDuration, logout, markActivity, user]);

  const checkPermission = useCallback(
    (permission: string) => {
      if (!user) return false;
      return hasPermission(user.role, permission as any);
    },
    [user]
  );

  const value: AuthContextType = {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    verifyMfa,
    logout,
    hasPermission: checkPermission,
    refreshUser,
  };

  return (
    <AuthContext.Provider value={value}>
      {user?.mfaEnrollmentDeadline && !user.mfaSetupRequired && pathname !== '/account/security' && <div role="status" className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">Authenticator setup is required by {new Date(user.mfaEnrollmentDeadline).toLocaleString()}. <a href="/account/security" className="font-semibold underline">Set up two-factor authentication</a></div>}
      {user?.mfaSetupRequired && pathname !== '/account/security' ? <p className="p-8">Opening account security...</p> : children}
      {showIdleWarning && user && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 px-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl shadow-slate-950/20">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <span className="text-xl font-black">!</span>
            </div>
            <h2 className="text-xl font-bold text-slate-950">Still working?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              You have been inactive for a while. For security, you will be signed out soon unless you stay signed in.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => markActivity(true)}
                className="inline-flex flex-1 items-center justify-center rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700"
              >
                Stay signed in
              </button>
              <button
                type="button"
                onClick={logout}
                className="inline-flex flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-600 shadow-sm transition hover:border-rose-200 hover:text-rose-600"
              >
                Sign out now
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  );
}
