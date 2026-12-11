import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

async function extractAuthEdgeError(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object') {
    const errObj = error as { context?: Response; message?: string };
    if (errObj.context instanceof Response) {
      try {
        const json = (await errObj.context.json()) as { error?: string };
        if (json?.error) return json.error;
      } catch {
        // ignore JSON parse failure
      }
    }
    if (errObj.message) return errObj.message;
  }
  return fallback;
}

export async function signInWithPassword(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function recordNormalLogout(sessionId?: string | null): Promise<void> {
  try {
    await supabase.rpc('record_normal_logout', {
      p_session_id: sessionId || null,
    });
  } catch {
    // Non-fatal fallback
  }
}

export async function signOutUser(sessionId?: string | null) {
  await recordNormalLogout(sessionId);
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function heartbeatUserSession(sessionId?: string | null): Promise<{
  ok: boolean;
  deactivated?: boolean;
  session_id?: string | null;
  timeout_minutes?: number;
  account_status?: string;
  requires_admin_reactivation?: boolean;
  reason?: string;
}> {
  const { data, error } = await supabase.rpc('heartbeat_user_session', {
    p_session_id: sessionId || null,
  });
  if (error) throw new Error(error.message);
  return (data ?? { ok: true }) as {
    ok: boolean;
    deactivated?: boolean;
    session_id?: string | null;
    timeout_minutes?: number;
    account_status?: string;
    requires_admin_reactivation?: boolean;
    reason?: string;
  };
}

export async function triggerSessionWatchdog(): Promise<{ deactivated_count?: number }> {
  try {
    const { data, error } = await supabase.functions.invoke('session-watchdog', { body: {} });
    if (error) return {};
    return (data ?? {}) as { deactivated_count?: number };
  } catch {
    return {};
  }
}

export async function changeOwnPassword(payload: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-own-account', {
    body: {
      action: 'change_own_password',
      current_password: payload.currentPassword,
      new_password: payload.newPassword,
      confirm_password: payload.confirmPassword,
    },
  });
  if (error) {
    throw new Error(await extractAuthEdgeError(error, 'Failed to change password'));
  }
  if (data?.error) throw new Error(data.error);
}

export async function changeOwnEmail(payload: {
  currentPassword: string;
  newEmail: string;
}): Promise<{ email: string }> {
  const { data, error } = await supabase.functions.invoke('manage-own-account', {
    body: {
      action: 'change_own_email',
      current_password: payload.currentPassword,
      new_email: payload.newEmail.trim().toLowerCase(),
    },
  });
  if (error) {
    throw new Error(await extractAuthEdgeError(error, 'Failed to change email'));
  }
  if (data?.error) throw new Error(data.error);
  return { email: String(data.email || payload.newEmail).trim().toLowerCase() };
}

export async function updateOwnPhone(userId: string, phone: string | null): Promise<void> {
  const { error } = await supabase
    .from('profiles')
    .update({ phone: phone?.trim() || null })
    .eq('id', userId);
  if (error) throw new Error(error.message);
}

export async function fetchOwnProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as Profile | null;
}

export async function logLoginEvent() {
  const { error } = await supabase.rpc('log_auth_event', {
    p_action: 'LOGIN',
    p_metadata: {
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
    },
  });
  if (error) {
    console.warn('Failed to log login event:', error.message);
  }
}
