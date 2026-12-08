import { supabase } from '@/lib/supabase';
import type { CashClosing, CashClosingPreview, CashClosingStatus } from '@/types/database';

export async function getCashClosingPreview(
  closingDate: string,
  receptionistId?: string,
): Promise<CashClosingPreview> {
  const { data, error } = await supabase.rpc('get_cash_closing_preview', {
    p_closing_date: closingDate,
    p_receptionist_id: receptionistId ?? null,
  });

  if (error) throw new Error(error.message);
  return data as CashClosingPreview;
}

export async function submitCashClosing(params: {
  closing_date: string;
  opening_cash_balance: number;
  actual_cash_available: number;
  closing_notes?: string;
  opening_adjustment_reason?: string;
}): Promise<CashClosing> {
  const { data, error } = await supabase.rpc('submit_cash_closing', {
    p_closing_date: params.closing_date,
    p_opening_cash_balance: Number(params.opening_cash_balance),
    p_actual_cash_available: Number(params.actual_cash_available),
    p_closing_notes: params.closing_notes?.trim() || null,
    p_opening_adjustment_reason: params.opening_adjustment_reason?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return data as CashClosing;
}

export async function listCashClosings(filters?: {
  receptionistId?: string;
  status?: CashClosingStatus | 'ALL';
  startDate?: string;
  endDate?: string;
}): Promise<CashClosing[]> {
  let query = supabase
    .from('cash_closings')
    .select(
      `
      *,
      receptionist:profiles!cash_closings_receptionist_id_fkey(id, full_name, email),
      reviewer:profiles!cash_closings_reviewed_by_fkey(id, full_name, email)
      `,
    )
    .eq('is_superseded', false)
    .order('closing_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (filters?.receptionistId && filters.receptionistId !== 'ALL') {
    query = query.eq('receptionist_id', filters.receptionistId);
  }
  if (filters?.status && filters.status !== 'ALL') {
    query = query.eq('status', filters.status);
  }
  if (filters?.startDate) {
    query = query.gte('closing_date', filters.startDate);
  }
  if (filters?.endDate) {
    query = query.lte('closing_date', filters.endDate);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as CashClosing[];
}

export async function reviewCashClosing(
  closingId: string,
  status: 'APPROVED' | 'FLAGGED',
  adminNotes?: string,
): Promise<CashClosing> {
  const { data, error } = await supabase.rpc('review_cash_closing', {
    p_closing_id: closingId,
    p_status: status,
    p_admin_notes: adminNotes?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return data as CashClosing;
}

export async function authorizeCashClosingCorrection(
  receptionistId: string,
  closingDate: string,
  reason: string,
) {
  const { data, error } = await supabase.rpc('authorize_cash_closing_correction', {
    p_receptionist_id: receptionistId,
    p_closing_date: closingDate,
    p_reason: reason.trim(),
  });

  if (error) throw new Error(error.message);
  return data;
}
