import { supabase } from '@/lib/supabase';
import type {
  PaymentMethod,
  StaffAssignmentInput,
  Transaction,
  TransactionStaffAssignment,
  TransactionType,
} from '@/types/database';

export interface TransactionFilters {
  search?: string;
  startDate?: string;
  endDate?: string;
  transactionType?: TransactionType | 'ALL';
  categoryId?: string;
  paymentMethod?: PaymentMethod | 'ALL';
  createdBy?: string;
  includeDeleted?: boolean;
  sortBy?: 'transaction_date' | 'amount' | 'created_at';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface PaginatedTransactions {
  rows: Transaction[];
  total: number;
}

export function sanitizeSearchTerm(raw: string): string {
  return raw.trim().replace(/[,()*%]/g, '');
}

export async function listTransactions(filters: TransactionFilters = {}): Promise<PaginatedTransactions> {
  const {
    search,
    startDate,
    endDate,
    transactionType,
    categoryId,
    paymentMethod,
    createdBy,
    includeDeleted = false,
    sortBy = 'transaction_date',
    sortOrder = 'desc',
    page = 1,
    pageSize = 15,
  } = filters;

  let query = supabase
    .from('transactions')
    .select(
      `
      *,
      category:categories!transactions_category_id_fkey(id, name, category_type),
      creator:profiles!transactions_created_by_fkey(id, full_name, email)
      `,
      { count: 'exact' },
    );

  if (!includeDeleted) {
    query = query.eq('is_deleted', false);
  }
  if (transactionType && transactionType !== 'ALL') {
    query = query.eq('transaction_type', transactionType);
  }
  if (categoryId && categoryId !== 'ALL') {
    query = query.eq('category_id', categoryId);
  }
  if (paymentMethod && paymentMethod !== 'ALL') {
    query = query.eq('payment_method', paymentMethod);
  }
  if (createdBy && createdBy !== 'ALL') {
    query = query.eq('created_by', createdBy);
  }
  if (startDate) {
    query = query.gte('transaction_date', startDate);
  }
  if (endDate) {
    query = query.lte('transaction_date', endDate);
  }
  if (search && search.trim()) {
    const term = sanitizeSearchTerm(search);
    if (term) {
      query = query.or(
        `transaction_number.ilike.%${term}%,customer_name.ilike.%${term}%,customer_phone.ilike.%${term}%,description.ilike.%${term}%`,
      );
    }
  }

  query = query
    .order(sortBy, { ascending: sortOrder === 'asc' })
    .order('created_at', { ascending: false });

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  const { data, error, count } = await query;
  if (error) throw new Error(error.message);

  const txRows = (data ?? []) as Transaction[];
  await attachStaffAttributions(txRows);

  return {
    rows: txRows,
    total: count ?? 0,
  };
}

async function attachStaffAttributions(rows: Transaction[]): Promise<void> {
  const incomeIds = rows.filter((r) => r.transaction_type === 'INCOME').map((r) => r.id);
  if (incomeIds.length === 0) return;

  try {
    const { data, error } = await supabase.rpc('get_transaction_staff_attributions', {
      p_transaction_ids: incomeIds,
    });
    if (error || !data) return;

    const map = new Map<string, TransactionStaffAssignment[]>();
    (data as TransactionStaffAssignment[]).forEach((item) => {
      const existing = map.get(item.transaction_id) ?? [];
      existing.push(item);
      map.set(item.transaction_id, existing);
    });

    rows.forEach((row) => {
      row.staff_assignments = map.get(row.id) ?? [];
    });
  } catch {
    // Non-fatal on older DB snapshots or isolated mocks
  }
}

export async function listAllTransactionsForExport(
  filters: Omit<TransactionFilters, 'page' | 'pageSize'> = {},
): Promise<Transaction[]> {
  const {
    search,
    startDate,
    endDate,
    transactionType,
    categoryId,
    paymentMethod,
    createdBy,
    includeDeleted = false,
    sortBy = 'transaction_date',
    sortOrder = 'desc',
  } = filters;

  let query = supabase
    .from('transactions')
    .select(
      `
      *,
      category:categories!transactions_category_id_fkey(id, name, category_type),
      creator:profiles!transactions_created_by_fkey(id, full_name, email)
      `,
    )
    .order(sortBy, { ascending: sortOrder === 'asc' })
    .order('created_at', { ascending: false });

  if (!includeDeleted) query = query.eq('is_deleted', false);
  if (transactionType && transactionType !== 'ALL') query = query.eq('transaction_type', transactionType);
  if (categoryId && categoryId !== 'ALL') query = query.eq('category_id', categoryId);
  if (paymentMethod && paymentMethod !== 'ALL') query = query.eq('payment_method', paymentMethod);
  if (createdBy && createdBy !== 'ALL') query = query.eq('created_by', createdBy);
  if (startDate) query = query.gte('transaction_date', startDate);
  if (endDate) query = query.lte('transaction_date', endDate);
  if (search && search.trim()) {
    const term = sanitizeSearchTerm(search);
    if (term) {
      query = query.or(
        `transaction_number.ilike.%${term}%,customer_name.ilike.%${term}%,customer_phone.ilike.%${term}%,description.ilike.%${term}%`,
      );
    }
  }

  const { data, error } = await query.limit(5000);
  if (error) throw new Error(error.message);
  const txRows = (data ?? []) as Transaction[];
  await attachStaffAttributions(txRows);
  return txRows;
}

export interface CreateIncomeInput {
  customer_name?: string;
  customer_phone?: string;
  category_id: string;
  service_name?: string;
  description: string;
  amount: number;
  discount_amount?: number;
  coupon_code?: string | null;
  payment_method: PaymentMethod;
  transaction_date: string;
  notes?: string;
  idempotency_key: string;
  created_by: string;
  staff_assignments?: StaffAssignmentInput[];
}

export async function createIncomeTransaction(input: CreateIncomeInput): Promise<Transaction> {
  const gross = Number(input.amount);
  const couponCode = input.coupon_code?.trim().toUpperCase() || null;
  const discount = couponCode ? Number(input.discount_amount ?? 0) : 0;

  const { data, error } = await supabase.rpc('create_income_with_assignments', {
    p_category_id: input.category_id,
    p_customer_name: input.customer_name?.trim() || null,
    p_customer_phone: input.customer_phone?.trim() || null,
    p_service_name: input.service_name?.trim() || null,
    p_description: input.description.trim(),
    p_gross_amount: gross,
    p_discount_amount: discount,
    p_coupon_code: couponCode,
    p_payment_method: input.payment_method,
    p_transaction_date: input.transaction_date,
    p_notes: input.notes?.trim() || null,
    p_idempotency_key: input.idempotency_key,
    p_staff_assignments: input.staff_assignments ?? [],
  });

  if (error) {
    if (error.code === '23505' && error.message.includes('idempotency_key')) {
      throw new Error('Duplicate submission prevented: this income entry was already recorded.');
    }
    throw new Error(error.message);
  }
  return data as Transaction;
}

export interface CreateExpenseInput {
  category_id: string;
  amount: number;
  description: string;
  payment_method: PaymentMethod;
  transaction_date: string;
  notes?: string;
  receiptFile?: File | null;
  idempotency_key: string;
  created_by: string;
}

export async function uploadExpenseReceipt(userId: string, file: File): Promise<string> {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
  if (!allowedTypes.includes(file.type)) {
    throw new Error('Only JPG, PNG, WebP, or PDF receipts are allowed.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Receipt file size must be 5 MB or less.');
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || 'bin';
  const filePath = `${userId}/${crypto.randomUUID()}.${ext}`;

  const { error } = await supabase.storage.from('receipts').upload(filePath, file, {
    upsert: false,
    contentType: file.type,
  });

  if (error) throw new Error(`Receipt upload failed: ${error.message}`);
  return filePath;
}

export async function createExpenseTransaction(input: CreateExpenseInput): Promise<Transaction> {
  let receiptPath: string | null = null;
  if (input.receiptFile) {
    receiptPath = await uploadExpenseReceipt(input.created_by, input.receiptFile);
  }

  const { data, error } = await supabase
    .from('transactions')
    .insert({
      transaction_number: 'PENDING',
      transaction_type: 'EXPENSE',
      category_id: input.category_id,
      description: input.description.trim(),
      amount: Number(input.amount),
      payment_method: input.payment_method,
      transaction_date: input.transaction_date,
      notes: input.notes?.trim() || null,
      receipt_path: receiptPath,
      idempotency_key: input.idempotency_key,
      created_by: input.created_by,
    })
    .select(
      `
      *,
      category:categories!transactions_category_id_fkey(id, name, category_type),
      creator:profiles!transactions_created_by_fkey(id, full_name, email)
      `,
    )
    .single();

  if (error) {
    if (error.code === '23505' && error.message.includes('idempotency_key')) {
      throw new Error('Duplicate submission prevented: this expense entry was already recorded.');
    }
    throw new Error(error.message);
  }
  return data as Transaction;
}

export async function getReceiptSignedUrl(receiptPath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from('receipts')
    .createSignedUrl(receiptPath, 120);
  if (error || !data?.signedUrl) {
    throw new Error(error?.message || 'Unable to generate receipt preview URL.');
  }
  return data.signedUrl;
}

export interface AdminEditTransactionInput {
  id: string;
  category_id: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  service_name?: string | null;
  description: string;
  gross_amount?: number | null;
  discount_amount?: number;
  amount: number;
  payment_method: PaymentMethod;
  transaction_date: string;
  notes?: string | null;
  updated_by: string;
  staff_assignments?: StaffAssignmentInput[] | null;
}

export async function adminUpdateTransaction(input: AdminEditTransactionInput): Promise<Transaction> {
  const { data, error } = await supabase.rpc('admin_update_transaction_with_staff', {
    p_transaction_id: input.id,
    p_category_id: input.category_id,
    p_customer_name: input.customer_name?.trim() || null,
    p_customer_phone: input.customer_phone?.trim() || null,
    p_service_name: input.service_name?.trim() || null,
    p_description: input.description.trim(),
    p_gross_amount: input.gross_amount ?? null,
    p_discount_amount: Number(input.discount_amount ?? 0),
    p_amount: Number(input.amount),
    p_payment_method: input.payment_method,
    p_transaction_date: input.transaction_date,
    p_notes: input.notes?.trim() || null,
    p_staff_assignments: input.staff_assignments ?? null,
  });

  if (error) throw new Error(error.message);
  return data as Transaction;
}

export async function adminSoftDeleteTransaction(transactionId: string, reason?: string): Promise<Transaction> {
  const { data, error } = await supabase.rpc('admin_soft_delete_transaction', {
    p_transaction_id: transactionId,
    p_reason: reason?.trim() || null,
  });

  if (error) throw new Error(error.message);
  return data as Transaction;
}
