import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import {
  fetchOwnProfile,
  heartbeatUserSession,
  logLoginEvent,
  signOutUser,
  triggerSessionWatchdog,
} from '@/services/authService';
import { getSalonSettings } from '@/services/settingsService';
import type { Profile, SalonSettings } from '@/types/database';

const SESSION_STORAGE_KEY = 'salonflow_tracked_session_id';

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  salonSettings: SalonSettings | null;
  loading: boolean;
  authNotice: string | null;
  clearAuthNotice: () => void;
  refreshProfile: () => Promise<void>;
  refreshSalonSettings: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function isProfileBlocked(p: Profile): string | null {
  if (p.requires_admin_reactivation || p.account_status === 'REQUIRES_ADMIN_REACTIVATION') {
    return (
      p.deactivated_reason ||
      'Your account was automatically deactivated because you clocked in and did not clock out after shop closing time. Please ask the salon administrator to reactivate your account.'
    );
  }
  if (!p.is_active || p.account_status === 'DEACTIVATED') {
    return 'Your account has been deactivated. Contact the salon administrator to restore access.';
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [salonSettings, setSalonSettings] = useState<SalonSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const loggedSessionRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string | null>(null);
  const trackedSessionIdRef = useRef<string | null>(
    typeof window !== 'undefined' ? window.sessionStorage.getItem(SESSION_STORAGE_KEY) : null,
  );

  const clearTrackedSessionId = useCallback(() => {
    trackedSessionIdRef.current = null;
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  }, []);

  const setTrackedSessionId = useCallback((id: string | null | undefined) => {
    trackedSessionIdRef.current = id || null;
    if (typeof window !== 'undefined') {
      if (id) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, id);
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    }
  }, []);

  const forceDeactivatedSignOut = useCallback(
    async (message: string) => {
      clearTrackedSessionId();
      try {
        await supabase.auth.signOut();
      } catch {
        // Ignore signOut failure on already-revoked session
      }
      currentUserIdRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setSalonSettings(null);
      setAuthNotice(message);
      setLoading(false);
    },
    [clearTrackedSessionId],
  );

  const runSessionHeartbeat = useCallback(
    async (isExplicitLogin = false): Promise<boolean> => {
      try {
        // On explicit login after a previous browser close without logout, start a fresh session ID if none exists
        const sidToSend = isExplicitLogin ? null : trackedSessionIdRef.current;
        const hb = await heartbeatUserSession(sidToSend);
        if (hb.deactivated) {
          await triggerSessionWatchdog();
          await forceDeactivatedSignOut(
            hb.reason ||
            'Your account was automatically deactivated because you clocked in and did not clock out after shop closing time. Contact the salon administrator to reactivate it.',
          );
          return false;
        }
        if (hb.session_id) {
          setTrackedSessionId(hb.session_id);
        }
        return true;
      } catch {
        // Network hiccup or temporary offline condition must NOT immediately deactivate an active user
        return true;
      }
    },
    [forceDeactivatedSignOut, setTrackedSessionId],
  );

  const loadUserContext = useCallback(
    async (activeSession: Session | null, logLogin: boolean, silentRevalidate = false) => {
      if (!activeSession?.user) {
        currentUserIdRef.current = null;
        clearTrackedSessionId();
        setSession(null);
        setUser(null);
        setProfile(null);
        setSalonSettings(null);
        setLoading(false);
        return;
      }

      if (!silentRevalidate) {
        setLoading(true);
      }
      try {
        const userProfile = await fetchOwnProfile(activeSession.user.id);

        if (!userProfile) {
          await forceDeactivatedSignOut(
            'Account profile not found. Please contact the salon administrator.',
          );
          return;
        }

        const blockedMsg = isProfileBlocked(userProfile);
        if (blockedMsg) {
          await forceDeactivatedSignOut(blockedMsg);
          return;
        }

        const sessionAlive = await runSessionHeartbeat(logLogin);
        if (!sessionAlive) {
          return;
        }

        let resolvedProfile = userProfile;
        const sessionEmail = activeSession.user.email?.trim().toLowerCase();
        if (sessionEmail && resolvedProfile.email.trim().toLowerCase() !== sessionEmail) {
          try {
            await supabase.rpc('sync_own_verified_email');
            const refreshed = await fetchOwnProfile(activeSession.user.id);
            if (refreshed) resolvedProfile = refreshed;
          } catch {
            // Non-fatal if RPC is pending deployment
          }
        }

        currentUserIdRef.current = activeSession.user.id;
        setSession(activeSession);
        setUser(activeSession.user);
        setProfile(resolvedProfile);

        if (logLogin && loggedSessionRef.current !== activeSession.access_token) {
          loggedSessionRef.current = activeSession.access_token;
          await logLoginEvent();
        }

        try {
          const settings = await getSalonSettings();
          setSalonSettings(settings);
        } catch {
          // Non-fatal if settings not yet readable
        }
      } catch (err) {
        console.error('Error loading user profile:', err);
        if (!silentRevalidate) {
          currentUserIdRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
        }
      } finally {
        if (!silentRevalidate) {
          setLoading(false);
        }
      }
    },
    [clearTrackedSessionId, forceDeactivatedSignOut, runSessionHeartbeat],
  );

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      loadUserContext(data.session, false, false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'SIGNED_IN') {
        const sameUser = Boolean(
          nextSession?.user?.id && currentUserIdRef.current === nextSession.user.id,
        );
        loadUserContext(nextSession, true, sameUser);
      } else if (event === 'SIGNED_OUT') {
        loggedSessionRef.current = null;
        currentUserIdRef.current = null;
        clearTrackedSessionId();
        setSession(null);
        setUser(null);
        setProfile(null);
        setSalonSettings(null);
        setLoading(false);
      } else if (
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED' ||
        event === 'PASSWORD_RECOVERY'
      ) {
        const silent = event !== 'PASSWORD_RECOVERY' && currentUserIdRef.current !== null;
        loadUserContext(nextSession, false, silent);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [clearTrackedSessionId, loadUserContext]);

  // Periodic heartbeat & abandoned-session sweep while authenticated
  useEffect(() => {
    if (!isSupabaseConfigured || !profile?.id) return;

    const ping = () => {
      void runSessionHeartbeat(false);
      if (profile.role === 'ADMIN') {
        void triggerSessionWatchdog();
      }
    };

    const interval = window.setInterval(ping, 60_000);
    const onVisibility = () => {
      if (!document.hidden) {
        ping();
      }
    };
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', ping);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', ping);
    };
  }, [profile?.id, profile?.role, runSessionHeartbeat]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const p = await fetchOwnProfile(user.id);
    if (p) {
      const blocked = isProfileBlocked(p);
      if (blocked) {
        await forceDeactivatedSignOut(blocked);
        return;
      }
      setProfile(p);
    }
  }, [forceDeactivatedSignOut, user]);

  const refreshSalonSettings = useCallback(async () => {
    const settings = await getSalonSettings();
    setSalonSettings(settings);
  }, []);

  const logout = useCallback(async () => {
    const sid = trackedSessionIdRef.current;
    clearTrackedSessionId();
    await signOutUser(sid);
    setAuthNotice(null);
  }, [clearTrackedSessionId]);

  const clearAuthNotice = useCallback(() => setAuthNotice(null), []);

  return (
    <AuthContext.Provider
      value={{
        session,
        user,
        profile,
        salonSettings,
        loading,
        authNotice,
        clearAuthNotice,
        refreshProfile,
        refreshSalonSettings,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
