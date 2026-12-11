import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { listApprovalRequests, reviewApprovalRequest } from '@/services/approvalService';
import { listCategories } from '@/services/categoryService';
import type { ApprovalRequest, Category, TransactionSnapshot } from '@/types/database';
import { formatINR, formatISTDate, formatISTDateTime, formatPaymentMethod } from '@/utils/format';

export function ApprovalsPage() {
  const { profile } = useAuth();
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'PENDING' | 'APPROVED' | 'REJECTED'>('PENDING');

  const [approveTarget, setApproveTarget] = useState<ApprovalRequest | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ApprovalRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [processing, setProcessing] = useState(false);

  const catMap = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => map.set(c.id, c.name));
    return map;
  }, [categories]);

  const [loadError, setLoadError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [reqs, cats] = await Promise.all([listApprovalRequests(), listCategories(undefined, true)]);
      setRequests(reqs);
      setCategories(cats);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load approval requests';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useRefreshSignal(loadData);

  const counts = useMemo(() => {
    return {
      PENDING: requests.filter((r) => r.status === 'PENDING').length,
      APPROVED: requests.filter((r) => r.status === 'APPROVED').length,
      REJECTED: requests.filter((r) => r.status === 'REJECTED').length,
    };
  }, [requests]);

  const filtered = useMemo(
    () => requests.filter((r) => r.status === activeTab),
    [requests, activeTab],
  );

  const APPROVAL_PAGE_SIZE = 20;
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(filtered.length / APPROVAL_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRequests = useMemo(
    () => filtered.slice((safePage - 1) * APPROVAL_PAGE_SIZE, safePage * APPROVAL_PAGE_SIZE),
    [filtered, safePage],
  );

  const handleApprove = async () => {
    if (!approveTarget) return;
    setProcessing(true);
    try {
      await reviewApprovalRequest(approveTarget.id, 'APPROVED');
      toast.success(
        `${approveTarget.request_type === 'EDIT' ? 'Edit' : 'Delete'} request approved and applied.`,
      );
      setApproveTarget(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to approve request');
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async () => {
    if (!rejectTarget) return;
    if (rejectionReason.trim().length < 3) {
      toast.error('Please enter a rejection reason (at least 3 characters).');
      return;
    }
    setProcessing(true);
    try {
      await reviewApprovalRequest(rejectTarget.id, 'REJECTED', rejectionReason);
      toast.success('Request rejected. Original transaction preserved.');
      setRejectTarget(null);
      setRejectionReason('');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reject request');
    } finally {
      setProcessing(false);
    }
  };

  const renderSnapshot = (
    data: TransactionSnapshot | null,
    compareTo?: TransactionSnapshot | null,
  ) => {
    if (!data) return <p className="text-xs text-slate-500 italic">None</p>;
    const diffClass = (changed: boolean) =>
      changed
        ? 'rounded bg-amber-100/80 px-1.5 py-0.5 font-semibold text-amber-950 break-words'
        : 'text-slate-800 break-words';

    return (
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        {data.amount !== undefined && (
          <>
            <dt className="text-slate-500">Amount:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && Number(compareTo.amount) !== Number(data.amount)),
              )}
            >
              {formatINR(data.amount)}
            </dd>
          </>
        )}
        {data.category_id && (
          <>
            <dt className="text-slate-500">Category:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && compareTo.category_id !== data.category_id),
              )}
            >
              {catMap.get(data.category_id) || '—'}
            </dd>
          </>
        )}
        {data.payment_method && (
          <>
            <dt className="text-slate-500">Payment:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && compareTo.payment_method !== data.payment_method),
              )}
            >
              {formatPaymentMethod(data.payment_method)}
            </dd>
          </>
        )}
        {data.transaction_date && (
          <>
            <dt className="text-slate-500">Date:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && compareTo.transaction_date !== data.transaction_date),
              )}
            >
              {formatISTDate(data.transaction_date)}
            </dd>
          </>
        )}
        {data.description && (
          <>
            <dt className="text-slate-500">Description:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && compareTo.description !== data.description),
              )}
            >
              {data.description}
            </dd>
          </>
        )}
        {data.customer_name !== undefined && data.customer_name && (
          <>
            <dt className="text-slate-500">Customer:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && (compareTo.customer_name || '') !== (data.customer_name || '')),
              )}
            >
              {data.customer_name}
            </dd>
          </>
        )}
        {data.service_name && (
          <>
            <dt className="text-slate-500">Service:</dt>
            <dd
              className={diffClass(
                Boolean(compareTo && (compareTo.service_name || '') !== (data.service_name || '')),
              )}
            >
              {data.service_name}
            </dd>
          </>
        )}
        {data.discount_amount !== undefined && Number(data.discount_amount) > 0 && (
          <>
            <dt className="text-slate-500">Discount:</dt>
            <dd className="text-amber-800 font-medium">
              -{formatINR(Number(data.discount_amount))}
            </dd>
          </>
        )}
        {data.staff_assignments && data.staff_assignments.length > 0 && (
          <>
            <dt className="text-slate-500">Staff Split:</dt>
            <dd
              className={diffClass(
                Boolean(
                  compareTo &&
                    JSON.stringify(compareTo.staff_assignments ?? []) !==
                      JSON.stringify(data.staff_assignments ?? []),
                ),
              )}
            >
              {data.staff_assignments.length} staff (
              {data.staff_assignments.map((s) => `${s.allocation_percentage}%`).join(' / ')})
            </dd>
          </>
        )}
      </dl>
    );
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Approval Requests</h2>
        <p className="text-sm text-slate-500">
          Review receptionist edit and deletion requests. All approvals execute atomically with
          full audit logging.
        </p>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList className="w-full sm:w-fit flex-wrap h-auto gap-1">
          <TabsTrigger value="PENDING" className="gap-1.5 flex-1 sm:flex-none">
            <Clock className="h-3.5 w-3.5 text-amber-600" />
            Pending ({counts.PENDING})
          </TabsTrigger>
          <TabsTrigger value="APPROVED" className="gap-1.5 flex-1 sm:flex-none">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            Approved ({counts.APPROVED})
          </TabsTrigger>
          <TabsTrigger value="REJECTED" className="gap-1.5 flex-1 sm:flex-none">
            <XCircle className="h-3.5 w-3.5 text-rose-600" />
            Rejected ({counts.REJECTED})
          </TabsTrigger>
        </TabsList>

        <TabsContent value={activeTab}>
          {loading ? (
            <LoadingState label="Loading approval requests..." />
          ) : loadError ? (
            <ErrorState
              title="Failed to load approval requests"
              description={loadError}
              onRetry={loadData}
            />
          ) : filtered.length === 0 ? (
            <EmptyState
              title={`No ${activeTab.toLowerCase()} requests`}
              description="Requests submitted by receptionists will appear here."
            />
          ) : (
            <div className="space-y-4">
              {pagedRequests.map((req) => {
                const isSelf = req.requested_by === profile?.id;
                return (
                  <Card key={req.id}>
                    <CardHeader className="pb-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <CardTitle className="text-base font-mono">
                              {req.original_data?.transaction_number || req.transaction?.transaction_number || 'Transaction'}
                            </CardTitle>
                            <Badge variant={req.request_type === 'EDIT' ? 'default' : 'destructive'}>
                              {req.request_type} REQUEST
                            </Badge>
                            <Badge
                              variant={
                                req.status === 'PENDING'
                                  ? 'warning'
                                  : req.status === 'APPROVED'
                                    ? 'success'
                                    : 'destructive'
                              }
                            >
                              {req.status}
                            </Badge>
                          </div>
                          <CardDescription className="mt-1">
                            Requested by <strong>{req.requester?.full_name || 'Receptionist'}</strong>{' '}
                            on {formatISTDateTime(req.created_at)}
                          </CardDescription>
                        </div>

                        {req.status === 'PENDING' && (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Button
                                size="sm"
                                variant="emerald"
                                disabled={isSelf}
                                title={isSelf ? 'Self-approval is blocked' : 'Approve request'}
                                onClick={() => setApproveTarget(req)}
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="text-rose-700 border-rose-200 hover:bg-rose-50"
                                onClick={() => {
                                  setRejectTarget(req);
                                  setRejectionReason('');
                                }}
                              >
                                <XCircle className="h-4 w-4" />
                                Reject
                              </Button>
                            </div>
                            {isSelf && (
                              <p className="text-[11px] font-medium text-amber-700">
                                Self-approval is blocked — another Admin must approve.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-4">
                      <div className="rounded-lg bg-slate-50 p-3 text-sm break-words">
                        <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Requester Reason:{' '}
                        </span>
                        <span className="text-slate-800">{req.reason}</span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-slate-200 p-3.5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                            Original Transaction Snapshot
                          </p>
                          {renderSnapshot(req.original_data)}
                        </div>

                        <div className="rounded-lg border border-slate-200 p-3.5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
                            {req.request_type === 'EDIT'
                              ? 'Proposed Changes (Highlighted)'
                              : 'Requested Action'}
                          </p>
                          {req.request_type === 'EDIT' ? (
                            renderSnapshot(req.requested_data, req.original_data)
                          ) : (
                            <p className="text-xs text-rose-700 font-medium">
                              Soft-delete this transaction and exclude from financial totals.
                            </p>
                          )}
                        </div>
                      </div>

                      {req.status !== 'PENDING' && (
                        <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3">
                          <span>
                            Reviewed by <strong>{req.reviewer?.full_name || 'Admin'}</strong> at{' '}
                            {formatISTDateTime(req.reviewed_at)}
                          </span>
                          {req.rejection_reason && (
                            <span className="text-rose-700">
                              Rejection Reason: <strong>{req.rejection_reason}</strong>
                            </span>
                          )}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                );
              })}

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span>
                    Page {safePage} of {totalPages} &middot; {filtered.length} requests
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Approve Confirmation */}
      <AlertDialog open={Boolean(approveTarget)} onOpenChange={(o) => !o && setApproveTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Confirm {approveTarget?.request_type === 'EDIT' ? 'Edit' : 'Delete'} Approval
            </AlertDialogTitle>
            <AlertDialogDescription>
              {approveTarget?.request_type === 'EDIT'
                ? 'This will atomically update the transaction with the proposed values and record both old and new values in the audit log.'
                : 'This will soft-delete the transaction while preserving the original database row and writing an audit log.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={processing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleApprove();
              }}
              disabled={processing}
              className="bg-emerald-600 hover:bg-emerald-700"
            >
              {processing ? 'Processing...' : 'Approve & Apply'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reject Dialog */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Approval Request</DialogTitle>
            <DialogDescription>
              The original transaction will remain completely unchanged. Provide a clear reason for
              the receptionist.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="rejection-reason">Rejection Reason *</Label>
            <Textarea
              id="rejection-reason"
              rows={3}
              placeholder="Explain why this request is rejected..."
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectTarget(null)} disabled={processing}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleReject} disabled={processing}>
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Confirm Rejection'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
