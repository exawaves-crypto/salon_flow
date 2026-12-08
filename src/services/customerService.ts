import { supabase } from '@/lib/supabase';
import { sanitizeSearchTerm } from '@/services/transactionService';
import type { Customer, CustomerLookupResult, CustomerTransactionItem } from '@/types/database';
import { normalizePhone } from '@/utils/format';

export async function lookupCustomerByPhone(phone: string): Promise<CustomerLookupResult | null> {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;

  const { data, error } = await supabase.rpc('lookup_customer_by_phone', {
    p_phone: normalized,
  });

  if (error) throw new Error(error.message);
  return (data ?? null) as CustomerLookupResult | null;
}

export interface CustomerListFilters {
  search?: string;
  sortBy?: 'last_visit_date' | 'visit_count' | 'total_spent';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export async function listCustomers(filters: CustomerListFilters = {}): Promise<{
  rows: Customer[];
  total: number;
}> {
  const {
    search,
    sortBy = 'last_visit_date',
    sortOrder = 'desc',
    page = 1,
    pageSize = 20,
  } = filters;

  let query = supabase
    .from('customers')
    .select(
      `
      *,
      last_category:categories!customers_last_category_id_fkey(id, name)
      `,
      { count: 'exact' },
    )
    .gt('visit_count', 0);

  if (search && search.trim()) {
    const term = sanitizeSearchTerm(search);
    const digits = term.replace(/\D/g, '');
    if (term && digits.length >= 3) {
      query = query.or(
        `full_name.ilike.%${term}%,phone_display.ilike.%${term}%,phone_normalized.ilike.%${digits}%`,
      );
    } else if (term) {
      query = query.or(`full_name.ilike.%${term}%,phone_display.ilike.%${term}%`);
    } else if (digits.length >= 3) {
      query = query.ilike('phone_normalized', `%${digits}%`);
    }
  }

  query = query
    .order(sortBy, { ascending: sortOrder === 'asc', nullsFirst: false })
    .order('updated_at', { ascending: false });

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);

  return {
    rows: (data ?? []) as Customer[],
    total: count ?? 0,
  };
}

export async function getCustomerSummaryStats(): Promise<{
  totalCustomers: number;
  repeatCustomers: number;
  totalCustomerRevenue: number;
}> {
  const { data: rpcData, error: rpcErr } = await supabase.rpc('get_customer_summary_stats');
  if (!rpcErr && rpcData) {
    const stats = rpcData as {
      total_customers: number;
      repeat_customers: number;
      tracked_revenue: number;
    };
    return {
      totalCustomers: Number(stats.total_customers ?? 0),
      repeatCustomers: Number(stats.repeat_customers ?? 0),
      totalCustomerRevenue: Number(stats.tracked_revenue ?? 0),
    };
  }

  const { data, error } = await supabase
    .from('customers')
    .select('visit_count, total_spent')
    .gt('visit_count', 0);

  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{ visit_count: number; total_spent: number }>;

  return {
    totalCustomers: rows.length,
    repeatCustomers: rows.filter((r) => r.visit_count > 1).length,
    totalCustomerRevenue: rows.reduce((sum, r) => sum + Number(r.total_spent || 0), 0),
  };
}

export async function getCustomerTransactions(customerId: string): Promise<CustomerTransactionItem[]> {
  const { data, error } = await supabase.rpc('get_customer_transactions', {
    p_customer_id: customerId,
  });

  if (error) throw new Error(error.message);
  return (data ?? []) as CustomerTransactionItem[];
}

export async function updateCustomerDetails(
  id: string,
  payload: { full_name: string; phone_display: string },
): Promise<Customer> {
  const normalized = normalizePhone(payload.phone_display);
  if (!normalized) {
    throw new Error('Please enter a valid 10-digit phone number.');
  }

  const { data, error } = await supabase.rpc('admin_update_customer', {
    p_customer_id: id,
    p_full_name: payload.full_name.trim(),
    p_phone_display: payload.phone_display.trim(),
  });

  if (error) {
    throw new Error(error.message);
  }

  // Re-fetch with joined last_category for table display consistency
  const updated = data as Customer;
  const { data: fullRow } = await supabase
    .from('customers')
    .select(
      `
      *,
      last_category:categories!customers_last_category_id_fkey(id, name)
      `,
    )
    .eq('id', updated.id)
    .maybeSingle();

  return (fullRow as Customer | null) ?? updated;
}
