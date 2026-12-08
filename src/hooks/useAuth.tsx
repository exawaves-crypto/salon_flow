import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { fetchOwnProfile, logLoginEvent, signOutUser } from '@/services/authService';
import { getSalonSettings } from '@/services/settingsService';
import type { Profile, SalonSettings } from '@/types/database';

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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [salonSettings, setSalonSettings] = useState<SalonSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const loggedSessionRef = useRef<string | null>(null);
  const currentUserIdRef = useRef<string | null>(null);

  const loadUserContext = useCallback(
    async (activeSession: Session | null, logLogin: boolean, silentRevalidate = false) => {
      if (!activeSession?.user) {
        currentUserIdRef.current = null;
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
          await supabase.auth.signOut();
          currentUserIdRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAuthNotice('Account profile not found. Please contact the salon administrator.');
          setLoading(false);
          return;
        }

        if (!userProfile.is_active) {
          await supabase.auth.signOut();
          currentUserIdRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAuthNotice(
            'Your account has been deactivated. Contact the salon administrator to restore access.',
          );
          setLoading(false);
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
    [],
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
  }, [loadUserContext]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    const p = await fetchOwnProfile(user.id);
    if (p && p.is_active) {
      setProfile(p);
    } else if (p && !p.is_active) {
      await supabase.auth.signOut();
      setAuthNotice('Your account has been deactivated.');
    }
  }, [user]);

  const refreshSalonSettings = useCallback(async () => {
    const settings = await getSalonSettings();
    setSalonSettings(settings);
  }, []);

  const logout = useCallback(async () => {
    await signOutUser();
    setAuthNotice(null);
  }, []);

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
