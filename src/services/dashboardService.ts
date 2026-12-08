import { supabase } from '@/lib/supabase';
import type {
  AdminDashboardSummary,
  FinancialReportSummary,
  PaymentMethod,
  ReceptionistDashboardSummary,
  TransactionType,
} from '@/types/database';

export async function getAdminDashboardSummary(
  startDate: string,
  endDate: string,
): Promise<AdminDashboardSummary> {
  const { data, error } = await supabase.rpc('admin_dashboard_summary', {
    p_start_date: startDate,
    p_end_date: endDate,
  });

  if (error) throw new Error(error.message);
  return data as AdminDashboardSummary;
}

export async function getReceptionistDashboardSummary(): Promise<ReceptionistDashboardSummary> {
  const { data, error } = await supabase.rpc('receptionist_dashboard_summary');
  if (error) throw new Error(error.message);
  return data as ReceptionistDashboardSummary;
}

export async function getFinancialReportSummary(params: {
  startDate: string;
  endDate: string;
  transactionType?: TransactionType | 'ALL';
  categoryId?: string;
  paymentMethod?: PaymentMethod | 'ALL';
  receptionistId?: string;
}): Promise<FinancialReportSummary> {
  const { data, error } = await supabase.rpc('financial_report_summary', {
    p_start_date: params.startDate,
    p_end_date: params.endDate,
    p_transaction_type:
      params.transactionType && params.transactionType !== 'ALL' ? params.transactionType : null,
    p_category_id:
      params.categoryId && params.categoryId !== 'ALL' ? params.categoryId : null,
    p_payment_method:
      params.paymentMethod && params.paymentMethod !== 'ALL' ? params.paymentMethod : null,
    p_receptionist_id:
      params.receptionistId && params.receptionistId !== 'ALL' ? params.receptionistId : null,
  });

  if (error) throw new Error(error.message);
  return data as FinancialReportSummary;
}
