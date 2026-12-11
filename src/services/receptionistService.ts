import { supabase } from '@/lib/supabase';
import type { Profile } from '@/types/database';

export async function listReceptionists(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('role', 'RECEPTIONIST')
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as Profile[];
}

export async function listAllStaff(): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .order('full_name', { ascending: true });

  if (error) throw new Error(error.message);
  return (data ?? []) as Profile[];
}

async function extractEdgeFunctionError(error: unknown, fallback: string): Promise<string> {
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

export async function createReceptionist(input: {
  full_name: string;
  email: string;
  phone?: string;
  password: string;
}): Promise<Profile> {
  const { data, error } = await supabase.functions.invoke('create-receptionist', {
    body: {
      full_name: input.full_name.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone?.trim() || null,
      password: input.password,
    },
  });

  if (error) {
    throw new Error(await extractEdgeFunctionError(error, 'Failed to create receptionist'));
  }

  if (data?.error) throw new Error(data.error);
  return data.profile as Profile;
}

export async function toggleReceptionistStatus(userId: string, isActive: boolean): Promise<Profile> {
  const { data, error } = await supabase.functions.invoke('manage-receptionist', {
    body: {
      action: 'toggle_status',
      user_id: userId,
      is_active: isActive,
    },
  });

  if (error) {
    throw new Error(await extractEdgeFunctionError(error, 'Failed to update receptionist status'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as Profile;
}

export async function updateReceptionistProfile(
  userId: string,
  fullName: string,
  phone: string | null,
): Promise<Profile> {
  const { data, error } = await supabase.functions.invoke('manage-receptionist', {
    body: {
      action: 'update_profile',
      user_id: userId,
      full_name: fullName.trim(),
      phone: phone?.trim() || null,
    },
  });

  if (error) {
    throw new Error(await extractEdgeFunctionError(error, 'Failed to update receptionist profile'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as Profile;
}

export async function resetReceptionistPassword(
  userId: string,
  newPassword: string,
  options?: { confirmPassword?: string; requirePasswordChange?: boolean },
): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-receptionist', {
    body: {
      action: 'reset_password',
      user_id: userId,
      new_password: newPassword,
      confirm_password: options?.confirmPassword,
      require_password_change: options?.requirePasswordChange ?? false,
    },
  });

  if (error) {
    throw new Error(await extractEdgeFunctionError(error, 'Failed to reset receptionist password'));
  }
  if (data?.error) throw new Error(data.error);
}

export async function updateReceptionistEmail(
  userId: string,
  email: string,
): Promise<Profile> {
  const { data, error } = await supabase.functions.invoke('manage-receptionist', {
    body: {
      action: 'update_email',
      user_id: userId,
      email: email.trim().toLowerCase(),
    },
  });

  if (error) {
    throw new Error(await extractEdgeFunctionError(error, 'Failed to update receptionist email'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as Profile;
}
