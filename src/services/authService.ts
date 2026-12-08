import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

export async function signInWithPassword(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });
  if (error) throw new Error(error.message);
  return data;
}

export async function signOutUser() {
  try {
    await supabase.rpc('log_auth_event', {
      p_action: 'LOGOUT',
      p_metadata: { source: 'web_client' },
    });
  } catch {
    // Do not block logout if logging fails
  }
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function requestPasswordReset(email: string) {
  const redirectTo = `${window.location.origin}/reset-password`;
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo,
  });
  if (error) throw new Error(error.message);
}

export async function updateOwnPassword(newPassword: string) {
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

export async function updateOwnAdminAccount(
  userId: string,
  payload: {
    currentEmail: string;
    email: string;
    phone?: string | null;
  },
): Promise<{ emailUpdatedImmediately: boolean; emailPendingConfirmation: boolean }> {
  const cleanEmail = payload.email.trim().toLowerCase();
  const prevEmail = payload.currentEmail.trim().toLowerCase();
  const cleanPhone = payload.phone?.trim() || null;

  let emailUpdatedImmediately = false;
  let emailPendingConfirmation = false;

  if (cleanEmail !== prevEmail) {
    const [{ data: conflictStaff }, { data: conflictProfile }] = await Promise.all([
      supabase
        .from('staff_profiles')
        .select('id')
        .ilike('email', cleanEmail)
        .or(`profile_id.is.null,profile_id.neq.${userId}`)
        .limit(1),
      supabase
        .from('profiles')
        .select('id')
        .ilike('email', cleanEmail)
        .neq('id', userId)
        .limit(1),
    ]);

    if ((conflictStaff ?? []).length > 0 || (conflictProfile ?? []).length > 0) {
      throw new Error('This email address is already registered to another team member or login.');
    }

    const { data, error: authErr } = await supabase.auth.updateUser({ email: cleanEmail });
    if (authErr) throw new Error(authErr.message);

    if (data.user?.email?.toLowerCase() === cleanEmail) {
      emailUpdatedImmediately = true;
    } else {
      emailPendingConfirmation = true;
    }
  }

  const profilePatch: { phone: string | null; email?: string } = {
    phone: cleanPhone,
  };
  if (emailUpdatedImmediately) {
    profilePatch.email = cleanEmail;
  }

  const { error: profileErr } = await supabase
    .from('profiles')
    .update(profilePatch)
    .eq('id', userId);

  if (profileErr) throw new Error(profileErr.message);

  return { emailUpdatedImmediately, emailPendingConfirmation };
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
    // Non-fatal
    console.warn('Failed to log login event:', error.message);
  }
}
