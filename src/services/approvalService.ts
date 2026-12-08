import { supabase } from '@/lib/supabase';
import type {
  ApprovalRequest,
  ApprovalRequestType,
  ApprovalStatus,
  TransactionSnapshot,
} from '@/types/database';

export const APPROVALS_UPDATED_EVENT = 'salonflow:approvals-updated';

function notifyApprovalsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(APPROVALS_UPDATED_EVENT));
  }
}

export async function getPendingApprovalCount(): Promise<number> {
  const { count, error } = await supabase
    .from('approval_requests')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'PENDING');

  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function listPendingRequestMap(): Promise<Record<string, ApprovalRequestType>> {
  const { data, error } = await supabase
    .from('approval_requests')
    .select('transaction_id, request_type')
    .eq('status', 'PENDING');

  if (error) throw new Error(error.message);
  const map: Record<string, ApprovalRequestType> = {};
  (data ?? []).forEach((row: { transaction_id: string; request_type: ApprovalRequestType }) => {
    map[row.transaction_id] = row.request_type;
  });
  return map;
}

export async function listApprovalRequests(status?: ApprovalStatus): Promise<ApprovalRequest[]> {
  let query = supabase
    .from('approval_requests')
    .select(
      `
      *,
      transaction:transactions!approval_requests_transaction_id_fkey(
        id, transaction_number, transaction_type, amount, description, transaction_date, payment_method, is_deleted,
        category:categories!transactions_category_id_fkey(id, name, category_type)
      ),
      requester:profiles!approval_requests_requested_by_fkey(id, full_name, email),
      reviewer:profiles!approval_requests_reviewed_by_fkey(id, full_name, email)
      `,
    )
    .order('created_at', { ascending: false });

  if (status) {
    query = query.eq('status', status);
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as ApprovalRequest[];
}

export async function submitEditRequest(
  transactionId: string,
  requestedData: TransactionSnapshot,
  reason: string,
): Promise<ApprovalRequest> {
  const { data, error } = await supabase.rpc('create_approval_request', {
    p_transaction_id: transactionId,
    p_request_type: 'EDIT',
    p_requested_data: requestedData,
    p_reason: reason.trim(),
  });

  if (error) throw new Error(error.message);
  notifyApprovalsUpdated();
  return data as ApprovalRequest;
}

export async function submitDeleteRequest(
  transactionId: string,
  reason: string,
): Promise<ApprovalRequest> {
  const { data, error } = await supabase.rpc('create_approval_request', {
    p_transaction_id: transactionId,
    p_request_type: 'DELETE',
    p_requested_data: null,
    p_reason: reason.trim(),
  });

  if (error) throw new Error(error.message);
  notifyApprovalsUpdated();
  return data as ApprovalRequest;
}

export async function reviewApprovalRequest(
  requestId: string,
  decision: 'APPROVED' | 'REJECTED',
  rejectionReason?: string,
): Promise<ApprovalRequest> {
  const { data, error } = await supabase.rpc('review_approval_request', {
    p_request_id: requestId,
    p_decision: decision,
    p_rejection_reason: rejectionReason?.trim() || null,
  });

  if (error) throw new Error(error.message);
  notifyApprovalsUpdated();
  return data as ApprovalRequest;
}
