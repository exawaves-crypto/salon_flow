import { supabase } from '@/lib/supabase';
import type {
  DailySalaryStatus,
  PaymentMethod,
  StaffDailyAttendance,
  StaffDailySalary,
  StaffPortalSummary,
  StaffSalaryAdjustment,
  StaffSalaryPayment,
} from '@/types/database';

export async function listAttendanceForDate(workDate: string): Promise<StaffDailyAttendance[]> {
  const { data, error } = await supabase
    .from('staff_daily_attendance')
    .select('*')
    .eq('work_date', workDate);

  if (error) throw new Error(error.message);
  return (data ?? []) as StaffDailyAttendance[];
}

export async function listAttendanceRange(params: {
  startDate: string;
  endDate: string;
  staffId?: string;
}): Promise<StaffDailyAttendance[]> {
  let query = supabase
    .from('staff_daily_attendance')
    .select('*')
    .gte('work_date', params.startDate)
    .lte('work_date', params.endDate)
    .order('work_date', { ascending: false })
    .order('clock_in_at', { ascending: false });

  if (params.staffId && params.staffId !== 'ALL') {
    query = query.eq('staff_id', params.staffId);
  }

  const { data, error } = await query.limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []) as StaffDailyAttendance[];
}

export async function getMyStaffPortalSummary(): Promise<StaffPortalSummary> {
  const { data, error } = await supabase.rpc('get_my_staff_portal_summary');
  if (error) throw new Error(error.message);
  return data as StaffPortalSummary;
}

export async function staffClockIn(
  latitude: number | null,
  longitude: number | null,
  accuracyMeters?: number,
): Promise<StaffDailyAttendance> {
  const { data, error } = await supabase.rpc('staff_clock_in', {
    p_lat: latitude,
    p_lng: longitude,
    p_accuracy_m: accuracyMeters ?? null,
  });
  if (error) throw new Error(error.message);
  return data as StaffDailyAttendance;
}

export async function staffClockOut(
  latitude: number | null,
  longitude: number | null,
  accuracyMeters?: number,
): Promise<StaffDailyAttendance> {
  const { data, error } = await supabase.rpc('staff_clock_out', {
    p_lat: latitude,
    p_lng: longitude,
    p_accuracy_m: accuracyMeters ?? null,
  });
  if (error) throw new Error(error.message);
  return data as StaffDailyAttendance;
}

export async function calculateDailySalaries(
  workDate: string,
  staffId?: string,
  recalculateApproved = false,
): Promise<StaffDailySalary[]> {
  const { data, error } = await supabase.rpc('calculate_staff_daily_salaries', {
    p_work_date: workDate,
    p_staff_id: staffId || null,
    p_recalculate_approved: recalculateApproved,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as StaffDailySalary[];
}

export async function recalculateDailySalaryRow(
  dailySalaryId: string,
  reason?: string,
): Promise<StaffDailySalary> {
  const { data, error } = await supabase.rpc('recalculate_staff_daily_salary_row', {
    p_daily_salary_id: dailySalaryId,
    p_reason: reason?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return data as StaffDailySalary;
}

export async function listDailySalaries(filters: {
  workDate?: string;
  status?: DailySalaryStatus | 'ALL';
  staffId?: string;
  limit?: number;
} = {}): Promise<StaffDailySalary[]> {
  let query = supabase
    .from('staff_daily_salary')
    .select(
      `
      *,
      staff:staff_profiles!staff_daily_salary_staff_id_fkey(id, employee_code, full_name, designation, employment_status)
      `,
    )
    .order('work_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (filters.workDate) {
    query = query.eq('work_date', filters.workDate);
  }
  if (filters.status && filters.status !== 'ALL') {
    query = query.eq('status', filters.status);
  }
  if (filters.staffId && filters.staffId !== 'ALL') {
    query = query.eq('staff_id', filters.staffId);
  }
  if (filters.limit) {
    query = query.limit(filters.limit);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as StaffDailySalary[];
  const paidIds = rows.filter((r) => r.status === 'PAID').map((r) => r.id);

  if (paidIds.length > 0) {
    const [{ data: payments }, { data: corrections }] = await Promise.all([
      supabase.from('staff_salary_payments').select('*').in('daily_salary_id', paidIds),
      supabase
        .from('staff_salary_adjustments')
        .select('daily_salary_id, adjustment_amount')
        .in('daily_salary_id', paidIds),
    ]);

    const payMap = new Map<string, StaffSalaryPayment>();
    ((payments ?? []) as StaffSalaryPayment[]).forEach((p) => {
      payMap.set(p.daily_salary_id, p);
    });

    const corrMap = new Map<string, number>();
    ((corrections ?? []) as Array<{ daily_salary_id: string; adjustment_amount: number }>).forEach(
      (c) => {
        corrMap.set(
          c.daily_salary_id,
          Number(corrMap.get(c.daily_salary_id) ?? 0) + Number(c.adjustment_amount || 0),
        );
      },
    );

    rows.forEach((r) => {
      const payment = payMap.get(r.id) ?? null;
      const corrTotal = corrMap.get(r.id) ?? 0;
      const basePaid = Number(payment?.paid_amount ?? r.final_payable_amount ?? 0);
      r.payment = payment;
      r.paid_correction_total = corrTotal;
      r.effective_settled_amount = Math.max(0, basePaid + corrTotal);
    });
  }

  return rows;
}

export async function adjustDailySalary(
  dailySalaryId: string,
  adjustmentAmount: number,
  reason: string,
  adminNotes?: string,
): Promise<StaffDailySalary> {
  const { data, error } = await supabase.rpc('adjust_staff_daily_salary', {
    p_daily_salary_id: dailySalaryId,
    p_adjustment_amount: Number(adjustmentAmount),
    p_reason: reason.trim(),
    p_admin_notes: adminNotes?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return data as StaffDailySalary;
}

export async function approveDailySalaries(
  dailySalaryIds: string[],
  adminNotes?: string,
): Promise<StaffDailySalary[]> {
  const { data, error } = await supabase.rpc('approve_staff_daily_salaries', {
    p_daily_salary_ids: dailySalaryIds,
    p_admin_notes: adminNotes?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as StaffDailySalary[];
}

export async function payDailySalaries(
  dailySalaryIds: string[],
  paymentMethod: PaymentMethod,
  paymentDate: string,
  notes?: string,
): Promise<StaffSalaryPayment[]> {
  const { data, error } = await supabase.rpc('pay_staff_daily_salaries', {
    p_daily_salary_ids: dailySalaryIds,
    p_payment_method: paymentMethod,
    p_payment_date: paymentDate,
    p_notes: notes?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as StaffSalaryPayment[];
}

export async function recordPaidSalaryCorrection(
  dailySalaryId: string,
  adjustmentAmount: number,
  reason: string,
  paymentMethod?: PaymentMethod,
  paymentDate?: string,
): Promise<StaffSalaryAdjustment> {
  const { data, error } = await supabase.rpc('record_paid_salary_correction', {
    p_daily_salary_id: dailySalaryId,
    p_adjustment_amount: Number(adjustmentAmount),
    p_reason: reason.trim(),
    p_payment_method: paymentMethod || null,
    p_payment_date: paymentDate || null,
  });

  if (error) throw new Error(error.message);
  return data as StaffSalaryAdjustment;
}

export async function getStaffDayTransactions(
  staffId: string,
  workDate: string,
): Promise<Array<{
  id: string;
  transaction_number: string;
  transaction_date: string;
  created_at: string;
  customer_name: string | null;
  customer_phone: string | null;
  category_name: string;
  service_name: string | null;
  description: string;
  transaction_amount: number;
  assignment_role: 'PRIMARY' | 'ASSISTING';
  allocation_percentage: number;
  attributed_amount: number;
  payment_method: PaymentMethod;
}>> {
  const { data, error } = await supabase.rpc('get_staff_day_transactions', {
    p_staff_id: staffId,
    p_work_date: workDate,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{
    id: string;
    transaction_number: string;
    transaction_date: string;
    created_at: string;
    customer_name: string | null;
    customer_phone: string | null;
    category_name: string;
    service_name: string | null;
    description: string;
    transaction_amount: number;
    assignment_role: 'PRIMARY' | 'ASSISTING';
    allocation_percentage: number;
    attributed_amount: number;
    payment_method: PaymentMethod;
  }>;
}
