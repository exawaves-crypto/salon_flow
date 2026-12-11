import { supabase } from '@/lib/supabase';
import type {
  AdminStaffDashboardSummary,
  SalaryMethod,
  StaffEmploymentStatus,
  StaffOption,
  StaffPerformanceSummary,
  StaffProfile,
  StaffProfileAnalytics,
  StaffSalarySetting,
} from '@/types/database';
import { formatINR } from '@/utils/format';

export const SALARY_METHOD_LABELS: Record<SalaryMethod, string> = {
  FIXED_DAILY: 'Fixed Daily Salary',
  PER_CUSTOMER: 'Per Customer',
  PERCENTAGE_COMMISSION: 'Percentage Commission',
  FIXED_PLUS_COMMISSION: 'Fixed Daily + Commission',
  CUSTOM_DAILY: 'Custom Daily Salary',
};

export const EMPLOYMENT_STATUS_LABELS: Record<StaffEmploymentStatus, string> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  ON_LEAVE: 'On Leave',
};

export function formatSalaryRateSummary(setting?: StaffSalarySetting | null): string {
  if (!setting) return 'Not configured';
  switch (setting.salary_method) {
    case 'FIXED_DAILY':
      return `${formatINR(setting.fixed_daily_amount)} / working day`;
    case 'PER_CUSTOMER':
      return `${formatINR(setting.per_customer_amount)} / customer`;
    case 'PERCENTAGE_COMMISSION':
      return `${Number(setting.commission_percentage)}% of net service`;
    case 'FIXED_PLUS_COMMISSION':
      return `${formatINR(setting.fixed_daily_amount)}/day + ${Number(setting.commission_percentage)}%`;
    case 'CUSTOM_DAILY':
      return 'Manual daily entry by Admin';
    default:
      return setting.salary_method;
  }
}

export async function listActiveStaffOptions(): Promise<StaffOption[]> {
  const { data, error } = await supabase.rpc('get_active_staff_options');
  if (error) throw new Error(error.message);
  return (data ?? []) as StaffOption[];
}

export async function listStaffProfiles(): Promise<StaffProfile[]> {
  const [{ data: profiles, error: pErr }, { data: settings, error: sErr }] = await Promise.all([
    supabase.from('staff_profiles').select('*').order('full_name', { ascending: true }),
    supabase
      .from('staff_salary_settings')
      .select('*')
      .order('effective_from', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);

  if (pErr) throw new Error(pErr.message);
  if (sErr) throw new Error(sErr.message);

  const latestByStaff = new Map<string, StaffSalarySetting>();
  ((settings ?? []) as StaffSalarySetting[]).forEach((s) => {
    if (!latestByStaff.has(s.staff_id)) {
      latestByStaff.set(s.staff_id, s);
    }
  });

  const rawProfiles = (profiles ?? []) as StaffProfile[];
  const linkedProfileIds = rawProfiles
    .map((sp) => sp.profile_id)
    .filter((id): id is string => Boolean(id));

  const loginMap = new Map<
    string,
    {
      id: string;
      email: string;
      is_active: boolean;
      role?: 'ADMIN' | 'RECEPTIONIST' | 'STAFF';
      account_status?: 'ACTIVE' | 'DEACTIVATED' | 'REQUIRES_ADMIN_REACTIVATION';
      requires_admin_reactivation?: boolean;
      must_change_password?: boolean;
      abandoned_at?: string | null;
      deactivated_at?: string | null;
      deactivated_reason?: string | null;
    }
  >();
  if (linkedProfileIds.length > 0) {
    const { data: loginRows, error: loginErr } = await supabase
      .from('profiles')
      .select(
        'id, email, is_active, role, account_status, requires_admin_reactivation, must_change_password, abandoned_at, deactivated_at, deactivated_reason',
      )
      .in('id', linkedProfileIds);
    if (loginErr) throw new Error(loginErr.message);
    (
      (loginRows ?? []) as Array<{
        id: string;
        email: string;
        is_active: boolean;
        role: 'ADMIN' | 'RECEPTIONIST' | 'STAFF';
        account_status?: 'ACTIVE' | 'DEACTIVATED' | 'REQUIRES_ADMIN_REACTIVATION';
        requires_admin_reactivation?: boolean;
        must_change_password?: boolean;
        abandoned_at?: string | null;
        deactivated_at?: string | null;
        deactivated_reason?: string | null;
      }>
    ).forEach((lr) => {
      loginMap.set(lr.id, lr);
    });
  }

  return rawProfiles.map((sp) => ({
    ...sp,
    current_salary_setting: latestByStaff.get(sp.id) ?? null,
    login_account: sp.profile_id ? (loginMap.get(sp.profile_id) ?? null) : null,
  }));
}

async function extractStaffEdgeError(error: unknown, fallback: string): Promise<string> {
  if (error && typeof error === 'object') {
    const errObj = error as { context?: Response; message?: string };
    if (errObj.context instanceof Response) {
      try {
        const json = (await errObj.context.json()) as { error?: string };
        if (json?.error) return json.error;
      } catch {
        // Ignore parse error
      }
    }
    if (errObj.message) return errObj.message;
  }
  return fallback;
}

export async function createStaffLoginAccount(
  staffId: string,
  email: string,
  password: string,
): Promise<{ id: string; email: string; is_active: boolean }> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'create_login',
      staff_id: staffId,
      email: email.trim().toLowerCase(),
      password,
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to create staff login'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as { id: string; email: string; is_active: boolean };
}

export async function toggleStaffLoginStatus(
  staffId: string,
  isActive: boolean,
): Promise<{ id: string; email: string; is_active: boolean }> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'toggle_status',
      staff_id: staffId,
      is_active: isActive,
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to update login status'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as { id: string; email: string; is_active: boolean };
}

export async function resetStaffLoginPassword(
  staffId: string,
  password: string,
  options?: { confirmPassword?: string; requirePasswordChange?: boolean },
): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'reset_password',
      staff_id: staffId,
      password,
      confirm_password: options?.confirmPassword,
      require_password_change: options?.requirePasswordChange ?? false,
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to reset password'));
  }
  if (data?.error) throw new Error(data.error);
}

export async function updateStaffLoginEmail(
  staffId: string,
  email: string,
): Promise<{ id: string; email: string; is_active: boolean }> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'update_email',
      staff_id: staffId,
      email: email.trim().toLowerCase(),
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to update login email'));
  }
  if (data?.error) throw new Error(data.error);
  return data.profile as { id: string; email: string; is_active: boolean };
}

export async function syncStaffLoginRole(staffId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'sync_role',
      staff_id: staffId,
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to sync portal role'));
  }
  if (data?.error) throw new Error(data.error);
}

export async function listStaffSalarySettings(staffId: string): Promise<StaffSalarySetting[]> {
  const { data, error } = await supabase
    .from('staff_salary_settings')
    .select('*')
    .eq('staff_id', staffId)
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as StaffSalarySetting[];
}

export interface SaveStaffInput {
  employee_code: string;
  full_name: string;
  phone: string;
  email?: string;
  designation: string;
  joining_date: string;
  employment_status: StaffEmploymentStatus;
  notes?: string;
  salary_method: SalaryMethod;
  fixed_daily_amount: number;
  per_customer_amount: number;
  commission_percentage: number;
  effective_from: string;
  salary_notes?: string;
  created_by?: string;
}

export async function isStaffEmailAvailable(
  email: string,
  excludeStaffId?: string,
): Promise<boolean> {
  const clean = email.trim().toLowerCase();
  if (!clean) return true;

  const { data, error } = await supabase.rpc('is_staff_email_available', {
    p_email: clean,
    p_exclude_staff_id: excludeStaffId || null,
  });
  if (!error && typeof data === 'boolean') {
    return data;
  }

  let staffQuery = supabase.from('staff_profiles').select('id').ilike('email', clean);
  if (excludeStaffId) {
    staffQuery = staffQuery.neq('id', excludeStaffId);
  }
  const [{ data: existingStaff }, { data: existingLogin }] = await Promise.all([
    staffQuery.limit(1),
    supabase.from('profiles').select('id').ilike('email', clean).limit(1),
  ]);

  if ((existingStaff ?? []).length > 0) return false;
  if ((existingLogin ?? []).length > 0) {
    if (!excludeStaffId) return false;
    const { data: ownRow } = await supabase
      .from('staff_profiles')
      .select('profile_id')
      .eq('id', excludeStaffId)
      .maybeSingle();
    const ownProfileId = (ownRow as { profile_id?: string | null } | null)?.profile_id;
    return Boolean(ownProfileId && existingLogin?.[0]?.id === ownProfileId);
  }
  return true;
}

export async function deleteStaffMember(staffId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('manage-staff-account', {
    body: {
      action: 'delete_staff',
      staff_id: staffId,
    },
  });
  if (error) {
    throw new Error(await extractStaffEdgeError(error, 'Failed to delete staff member'));
  }
  if (data?.error) throw new Error(data.error);
}

export async function deleteStaffProfile(staffId: string): Promise<void> {
  const { error } = await supabase.from('staff_profiles').delete().eq('id', staffId);
  if (error) throw new Error(error.message);
}

export async function createStaffProfile(input: SaveStaffInput): Promise<StaffProfile> {
  const { data: created, error } = await supabase
    .from('staff_profiles')
    .insert({
      employee_code: input.employee_code.trim().toUpperCase(),
      full_name: input.full_name.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim().toLowerCase() || null,
      designation: input.designation.trim(),
      joining_date: input.joining_date,
      employment_status: input.employment_status,
      notes: input.notes?.trim() || null,
      created_by: input.created_by || null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      if (error.message?.toLowerCase().includes('email')) {
        throw new Error('This email address is already assigned to another team member.');
      }
      throw new Error('An employee with this Employee ID already exists.');
    }
    throw new Error(error.message);
  }

  const profileRow = created as StaffProfile;

  const { data: salarySetting, error: salErr } = await supabase
    .from('staff_salary_settings')
    .upsert(
      {
        staff_id: profileRow.id,
        salary_method: input.salary_method,
        fixed_daily_amount: Number(input.fixed_daily_amount || 0),
        per_customer_amount: Number(input.per_customer_amount || 0),
        commission_percentage: Number(input.commission_percentage || 0),
        effective_from: input.effective_from,
        notes: input.salary_notes?.trim() || null,
        created_by: input.created_by || null,
      },
      { onConflict: 'staff_id,effective_from' },
    )
    .select('*')
    .single();

  if (salErr) {
    // Clean up orphaned profile row so failed create never leaves staff without salary config
    await supabase.from('staff_profiles').delete().eq('id', profileRow.id);
    throw new Error(salErr.message);
  }

  return {
    ...profileRow,
    current_salary_setting: salarySetting as StaffSalarySetting,
  };
}

export async function updateStaffProfile(
  staffId: string,
  input: SaveStaffInput,
): Promise<StaffProfile> {
  const { data: updated, error } = await supabase
    .from('staff_profiles')
    .update({
      employee_code: input.employee_code.trim().toUpperCase(),
      full_name: input.full_name.trim(),
      phone: input.phone.trim(),
      email: input.email?.trim().toLowerCase() || null,
      designation: input.designation.trim(),
      joining_date: input.joining_date,
      employment_status: input.employment_status,
      notes: input.notes?.trim() || null,
    })
    .eq('id', staffId)
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      if (error.message?.toLowerCase().includes('email')) {
        throw new Error('This email address is already assigned to another team member.');
      }
      throw new Error('Another employee already uses this Employee ID.');
    }
    throw new Error(error.message);
  }

  const { data: salarySetting, error: salErr } = await supabase
    .from('staff_salary_settings')
    .upsert(
      {
        staff_id: staffId,
        salary_method: input.salary_method,
        fixed_daily_amount: Number(input.fixed_daily_amount || 0),
        per_customer_amount: Number(input.per_customer_amount || 0),
        commission_percentage: Number(input.commission_percentage || 0),
        effective_from: input.effective_from,
        notes: input.salary_notes?.trim() || null,
        created_by: input.created_by || null,
      },
      { onConflict: 'staff_id,effective_from' },
    )
    .select('*')
    .single();

  if (salErr) throw new Error(salErr.message);

  const updatedRow = updated as StaffProfile;
  if (updatedRow.profile_id) {
    await syncStaffLoginRole(updatedRow.id);
    if (updatedRow.employment_status === 'INACTIVE') {
      await toggleStaffLoginStatus(updatedRow.id, false);
    } else if (updatedRow.employment_status === 'ACTIVE') {
      await toggleStaffLoginStatus(updatedRow.id, true);
    }
  }

  return {
    ...updatedRow,
    current_salary_setting: salarySetting as StaffSalarySetting,
  };
}

export async function updateStaffEmploymentStatus(
  staffId: string,
  status: StaffEmploymentStatus,
): Promise<StaffProfile> {
  const { data, error } = await supabase
    .from('staff_profiles')
    .update({ employment_status: status })
    .eq('id', staffId)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  const updatedRow = data as StaffProfile;
  if (updatedRow.profile_id) {
    if (status === 'INACTIVE') {
      await toggleStaffLoginStatus(updatedRow.id, false);
    } else if (status === 'ACTIVE') {
      await toggleStaffLoginStatus(updatedRow.id, true);
    }
  }
  return updatedRow;
}

export async function getStaffPerformanceSummary(params: {
  startDate: string;
  endDate: string;
  staffId?: string;
  categoryId?: string;
}): Promise<StaffPerformanceSummary> {
  const { data, error } = await supabase.rpc('get_staff_performance_summary', {
    p_start_date: params.startDate,
    p_end_date: params.endDate,
    p_staff_id: params.staffId && params.staffId !== 'ALL' ? params.staffId : null,
    p_category_id: params.categoryId && params.categoryId !== 'ALL' ? params.categoryId : null,
  });

  if (error) throw new Error(error.message);
  return data as StaffPerformanceSummary;
}

export async function getStaffProfileAnalytics(
  staffId: string,
  startDate?: string,
  endDate?: string,
): Promise<StaffProfileAnalytics> {
  const { data, error } = await supabase.rpc('get_staff_profile_analytics', {
    p_staff_id: staffId,
    p_start_date: startDate || null,
    p_end_date: endDate || null,
  });

  if (error) throw new Error(error.message);
  return data as StaffProfileAnalytics;
}

export async function getAdminStaffDashboardSummary(
  startDate: string,
  endDate: string,
): Promise<AdminStaffDashboardSummary> {
  const { data, error } = await supabase.rpc('admin_staff_dashboard_summary', {
    p_start_date: startDate,
    p_end_date: endDate,
  });

  if (error) throw new Error(error.message);
  return data as AdminStaffDashboardSummary;
}
