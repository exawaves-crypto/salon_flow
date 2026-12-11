import { supabase } from '@/lib/supabase';
import type { SalonSettings } from '@/types/database';

export async function getSalonSettings(): Promise<SalonSettings> {
  const { data, error } = await supabase
    .from('salon_settings')
    .select('*')
    .limit(1)
    .single();

  if (error) throw new Error(error.message);
  return data as SalonSettings;
}

export async function updateSalonSettings(
  id: string,
  payload: {
    salon_name: string;
    address: string;
    phone: string;
    email: string;
    currency: string;
    timezone: string;
    opening_time: string;
    closing_time: string;
    updated_by: string;
  },
): Promise<SalonSettings> {
  const { data, error } = await supabase
    .from('salon_settings')
    .update({
      salon_name: payload.salon_name.trim(),
      address: payload.address.trim(),
      phone: payload.phone.trim(),
      email: payload.email.trim(),
      currency: payload.currency.trim(),
      timezone: payload.timezone.trim(),
      opening_time: payload.opening_time,
      closing_time: payload.closing_time,
      updated_by: payload.updated_by,
    })
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as SalonSettings;
}

export async function updateAttendanceSettings(
  id: string,
  payload: {
    branch_latitude: number | null;
    branch_longitude: number | null;
    attendance_radius_meters: number;
    geofence_enabled: boolean;
    full_day_min_hours: number;
    half_day_min_hours: number;
    inactivity_timeout_minutes?: number;
    auto_deactivate_abandoned_sessions?: boolean;
    clockout_grace_minutes?: number;
    auto_deactivate_missed_clockout?: boolean;
    updated_by: string;
  },
): Promise<SalonSettings> {
  const patch: Record<string, unknown> = {
    branch_latitude:
      payload.branch_latitude === null ? null : Number(payload.branch_latitude),
    branch_longitude:
      payload.branch_longitude === null ? null : Number(payload.branch_longitude),
    attendance_radius_meters: Math.round(Number(payload.attendance_radius_meters)),
    geofence_enabled: Boolean(payload.geofence_enabled),
    full_day_min_hours: Number(payload.full_day_min_hours),
    half_day_min_hours: Number(payload.half_day_min_hours),
    updated_by: payload.updated_by,
  };
  if (payload.inactivity_timeout_minutes !== undefined) {
    patch.inactivity_timeout_minutes = Math.round(Number(payload.inactivity_timeout_minutes));
  }
  if (payload.auto_deactivate_abandoned_sessions !== undefined) {
    patch.auto_deactivate_abandoned_sessions = Boolean(payload.auto_deactivate_abandoned_sessions);
  }
  if (payload.clockout_grace_minutes !== undefined) {
    patch.clockout_grace_minutes = Math.round(Number(payload.clockout_grace_minutes));
  }
  if (payload.auto_deactivate_missed_clockout !== undefined) {
    patch.auto_deactivate_missed_clockout = Boolean(payload.auto_deactivate_missed_clockout);
  }

  const { data, error } = await supabase
    .from('salon_settings')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as SalonSettings;
}
