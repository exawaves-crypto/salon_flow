import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { listApprovalRequests } from '@/services/approvalService';
import type { ApprovalRequest, ApprovalStatus } from '@/types/database';
import { formatINR, formatISTDate, formatISTDateTime, formatPaymentMethod } from '@/utils/format';

export function MyRequestsPage() {
  const [requests, setRequests] = useState<ApprovalRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ApprovalStatus>('ALL');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listApprovalRequests();
      setRequests(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load requests';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  useRefreshSignal(loadRequests);

  const filteredRequests = useMemo(
    () => (statusFilter === 'ALL' ? requests : requests.filter((r) => r.status === statusFilter)),
    [requests, statusFilter],
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">My Edit &amp; Delete Requests</h2>
          <p className="text-sm text-slate-500">
            Track the approval status of modification requests you submitted for your transactions.
          </p>
        </div>

        <Tabs
          value={statusFilter}
          onValueChange={(v) => setStatusFilter(v as 'ALL' | ApprovalStatus)}
        >
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="ALL">All ({requests.length})</TabsTrigger>
            <TabsTrigger value="PENDING">
              Pending ({requests.filter((r) => r.status === 'PENDING').length})
            </TabsTrigger>
            <TabsTrigger value="APPROVED">
              Approved ({requests.filter((r) => r.status === 'APPROVED').length})
            </TabsTrigger>
            <TabsTrigger value="REJECTED">
              Rejected ({requests.filter((r) => r.status === 'REJECTED').length})
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {loading ? (
        <LoadingState label="Loading your requests..." />
      ) : loadError ? (
        <ErrorState
          title="Unable to load your requests"
          description={loadError}
          onRetry={loadRequests}
        />
      ) : filteredRequests.length === 0 ? (
        <EmptyState
          title={requests.length === 0 ? 'No requests submitted yet' : 'No matching requests'}
          description={
            requests.length === 0
              ? 'You can request an edit or deletion from the My Transactions page.'
              : 'Switch the status filter above to see your other requests.'
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredRequests.map((req) => (
            <Card key={req.id}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CardTitle className="font-mono text-sm">
                      {req.original_data?.transaction_number || 'Transaction'}
                    </CardTitle>
                    <Badge variant={req.request_type === 'EDIT' ? 'default' : 'destructive'}>
                      {req.request_type}
                    </Badge>
                  </div>
                  <Badge
                    variant={
                      req.status === 'PENDING'
                        ? 'warning'
                        : req.status === 'APPROVED'
                          ? 'success'
                          : 'destructive'
                    }
                    className="gap-1"
                  >
                    {req.status === 'PENDING' && <Clock className="h-3 w-3" />}
                    {req.status === 'APPROVED' && <CheckCircle2 className="h-3 w-3" />}
                    {req.status === 'REJECTED' && <XCircle className="h-3 w-3" />}
                    {req.status}
                  </Badge>
                </div>
                <CardDescription>Submitted {formatISTDateTime(req.created_at)}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                <p className="text-slate-700 break-words">
                  <span className="font-medium text-slate-900">Original Amount:</span>{' '}
                  {formatINR(req.original_data?.amount)}{' '}
                  {req.request_type === 'EDIT' && req.requested_data?.amount !== undefined && (
                    <span className="text-primary font-medium">
                      &rarr; Proposed: {formatINR(req.requested_data.amount)}
                    </span>
                  )}
                </p>
                {req.request_type === 'EDIT' && req.requested_data && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    {req.requested_data.description && (
                      <span className="break-words">
                        <strong className="text-slate-800">Desc:</strong>{' '}
                        {String(req.requested_data.description)}
                      </span>
                    )}
                    {req.requested_data.customer_name && (
                      <span className="break-words">
                        <strong className="text-slate-800">Customer:</strong>{' '}
                        {String(req.requested_data.customer_name)}
                      </span>
                    )}
                    {req.requested_data.payment_method && (
                      <span>
                        <strong className="text-slate-800">Mode:</strong>{' '}
                        {formatPaymentMethod(String(req.requested_data.payment_method))}
                      </span>
                    )}
                    {req.requested_data.transaction_date && (
                      <span>
                        <strong className="text-slate-800">Date:</strong>{' '}
                        {formatISTDate(String(req.requested_data.transaction_date))}
                      </span>
                    )}
                  </div>
                )}
                <p className="text-slate-600 break-words">
                  <span className="font-medium text-slate-800">Reason:</span> {req.reason}
                </p>
                {req.status === 'REJECTED' && req.rejection_reason && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 break-words">
                    <strong>Admin Rejection Note:</strong> {req.rejection_reason}
                  </div>
                )}
                {req.reviewed_at && (
                  <p className="text-xs text-slate-400">
                    Reviewed {formatISTDateTime(req.reviewed_at)}
                    {req.reviewer?.full_name ? ` by ${req.reviewer.full_name}` : ''}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
