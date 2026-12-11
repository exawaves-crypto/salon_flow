import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Loader2,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import {
  authorizeCashClosingCorrection,
  listCashClosings,
  reviewCashClosing,
} from '@/services/cashClosingService';
import { exportCashClosings } from '@/services/exportService';
import { listAllStaff } from '@/services/receptionistService';
import type { CashClosing, CashClosingStatus, Profile } from '@/types/database';
import { formatINR, formatISTDate, toISTDateString } from '@/utils/format';

export function AdminCashClosingsPage() {
  const { salonSettings } = useAuth();
  const [closings, setClosings] = useState<CashClosing[]>([]);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);

  const [receptionistFilter, setReceptionistFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<CashClosingStatus | 'ALL'>('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Review Modal
  const [reviewTarget, setReviewTarget] = useState<CashClosing | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVED' | 'FLAGGED'>('APPROVED');
  const [adminNotes, setAdminNotes] = useState('');
  const [saving, setSaving] = useState(false);

  // Correction Modal
  const [correctionTarget, setCorrectionTarget] = useState<CashClosing | null>(null);
  const [correctionReason, setCorrectionReason] = useState('');

  useEffect(() => {
    listAllStaff()
      .then(setStaff)
      .catch(() => {});
  }, []);

  const [loadError, setLoadError] = useState<string | null>(null);
  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const CLOSING_PAGE_SIZE = 20;
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(closings.length / CLOSING_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedClosings = closings.slice(
    (safePage - 1) * CLOSING_PAGE_SIZE,
    safePage * CLOSING_PAGE_SIZE,
  );

  const loadClosings = useCallback(async () => {
    if (invalidDateRange) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listCashClosings({
        receptionistId: receptionistFilter,
        status: statusFilter,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
      });
      setClosings(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load cash closings';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [invalidDateRange, receptionistFilter, statusFilter, startDate, endDate]);

  useEffect(() => {
    loadClosings();
  }, [loadClosings]);

  useRefreshSignal(loadClosings);

  const handleReview = async () => {
    if (!reviewTarget) return;
    setSaving(true);
    try {
      await reviewCashClosing(reviewTarget.id, reviewDecision, adminNotes);
      toast.success(`Cash closing marked as ${reviewDecision}`);
      setReviewTarget(null);
      setAdminNotes('');
      await loadClosings();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Review failed');
    } finally {
      setSaving(false);
    }
  };

  const handleAuthorizeCorrection = async () => {
    if (!correctionTarget) return;
    if (correctionReason.trim().length < 3) {
      toast.error('Please enter a reason (min 3 characters).');
      return;
    }
    setSaving(true);
    try {
      await authorizeCashClosingCorrection(
        correctionTarget.receptionist_id,
        correctionTarget.closing_date,
        correctionReason,
      );
      toast.success('Correction unlocked. The receptionist can now submit an updated closing.');
      setCorrectionTarget(null);
      setCorrectionReason('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to authorize correction');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    if (closings.length === 0) {
      toast.info('No cash closings to export.');
      return;
    }
    try {
      await exportCashClosings(format, closings, {
        salon: salonSettings,
        title: 'Daily Cash Closing Report',
        dateRangeLabel:
          startDate || endDate ? `${startDate || 'Start'} to ${endDate || 'Present'}` : 'All Dates',
        fileNameBase: `salonflow-cash-closings-${toISTDateString()}`,
      });
      toast.success(`Exported cash closings as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Daily Cash Closings</h2>
          <p className="text-sm text-slate-500">
            Audit receptionist cash reconciliations, flag discrepancies, or unlock corrections.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => handleExport('csv')}>
            <Download className="h-4 w-4" /> CSV
          </Button>
          <Button size="sm" variant="outline" onClick={() => handleExport('xlsx')}>
            <FileSpreadsheet className="h-4 w-4" /> XLSX
          </Button>
          <Button size="sm" variant="outline" onClick={() => handleExport('pdf')}>
            <FileText className="h-4 w-4" /> PDF
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
          <CardTitle className="text-sm font-semibold text-slate-700">Filters</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setReceptionistFilter('ALL');
              setStatusFilter('ALL');
              setStartDate('');
              setEndDate('');
            }}
          >
            Reset Filters
          </Button>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <Label htmlFor="closing-staff-filter" className="text-xs text-slate-600">
              Staff Member
            </Label>
            <Select value={receptionistFilter} onValueChange={setReceptionistFilter}>
              <SelectTrigger id="closing-staff-filter">
                <SelectValue placeholder="All Receptionists" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Staff</SelectItem>
                {staff.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.full_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="closing-status-filter" className="text-xs text-slate-600">
              Status
            </Label>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as CashClosingStatus | 'ALL')}
            >
              <SelectTrigger id="closing-status-filter">
                <SelectValue placeholder="All Statuses" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="SUBMITTED">Submitted</SelectItem>
                <SelectItem value="APPROVED">Approved</SelectItem>
                <SelectItem value="FLAGGED">Flagged</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="closing-start-date" className="text-xs text-slate-600">
              From Date
            </Label>
            <Input
              id="closing-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              aria-label="Start Date"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="closing-end-date" className="text-xs text-slate-600">
              To Date
            </Label>
            <Input
              id="closing-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              aria-label="End Date"
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {invalidDateRange ? (
            <div className="p-6">
              <EmptyState
                title="Invalid date range"
                description="From Date cannot be after To Date."
              />
            </div>
          ) : loading ? (
            <LoadingState label="Loading cash closings..." />
          ) : loadError ? (
            <div className="p-6">
              <ErrorState
                title="Failed to load cash closings"
                description={loadError}
                onRetry={loadClosings}
              />
            </div>
          ) : closings.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No cash closings found" />
            </div>
          ) : (
            <>
              {/* Mobile / Tablet Card View (< xl) */}
              <div className="divide-y divide-slate-100 xl:hidden">
                {pagedClosings.map((c) => {
                  const hasVariance = Math.abs(c.cash_difference) >= 0.01;
                  return (
                    <div key={c.id} className="p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">
                            {c.receptionist?.full_name || '—'}
                          </p>
                          <p className="text-xs text-slate-500">{formatISTDate(c.closing_date)}</p>
                        </div>
                        <Badge
                          variant={
                            c.status === 'APPROVED'
                              ? 'success'
                              : c.status === 'FLAGGED'
                                ? 'destructive'
                                : 'warning'
                          }
                        >
                          {c.status}
                        </Badge>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div>
                          <span className="text-slate-500">Opening: </span>
                          <strong>{formatINR(c.opening_cash_balance)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Cash In / Out: </span>
                          <strong>
                            <span className="text-emerald-700">{formatINR(c.total_cash_income)}</span>
                            {' / '}
                            <span className="text-rose-700">{formatINR(c.total_cash_expenses)}</span>
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Expected: </span>
                          <strong>{formatINR(c.expected_closing_cash)}</strong>
                        </div>
                        <div>
                          <span className="text-slate-500">Actual: </span>
                          <strong>{formatINR(c.actual_cash_available)}</strong>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500">Difference: </span>
                          <strong
                            className={
                              !hasVariance
                                ? 'text-emerald-700'
                                : c.cash_difference < 0
                                  ? 'text-rose-700'
                                  : 'text-amber-700'
                            }
                          >
                            {formatINR(c.cash_difference)}{' '}
                            {hasVariance && (c.cash_difference < 0 ? '(Shortage)' : '(Excess)')}
                          </strong>
                        </div>
                        {c.admin_notes && (
                          <p className="col-span-2 text-slate-600 break-words">
                            <span className="font-medium">Admin Note:</span> {c.admin_notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                          onClick={() => {
                            setReviewTarget(c);
                            setReviewDecision('APPROVED');
                            setAdminNotes(c.admin_notes || '');
                          }}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-rose-700 border-rose-200 hover:bg-rose-50"
                          onClick={() => {
                            setReviewTarget(c);
                            setReviewDecision('FLAGGED');
                            setAdminNotes(c.admin_notes || '');
                          }}
                        >
                          <AlertTriangle className="h-3.5 w-3.5" /> Flag
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setCorrectionTarget(c);
                            setCorrectionReason('');
                          }}
                        >
                          <Unlock className="h-3.5 w-3.5 text-indigo-600" /> Unlock
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View (>= xl) */}
              <div className="hidden xl:block">
                <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Receptionist</TableHead>
                  <TableHead>Opening</TableHead>
                  <TableHead>Cash In</TableHead>
                  <TableHead>Cash Out</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Actual</TableHead>
                  <TableHead>Difference</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pagedClosings.map((c) => {
                  const hasVariance = Math.abs(c.cash_difference) >= 0.01;
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium whitespace-nowrap">
                        {formatISTDate(c.closing_date)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {c.receptionist?.full_name || '—'}
                        {c.opening_balance_adjusted && (
                          <span className="block text-[11px] text-amber-700">
                            Opening adjusted
                          </span>
                        )}
                      </TableCell>
                      <TableCell>{formatINR(c.opening_cash_balance)}</TableCell>
                      <TableCell className="text-emerald-700">
                        {formatINR(c.total_cash_income)}
                      </TableCell>
                      <TableCell className="text-rose-700">
                        {formatINR(c.total_cash_expenses)}
                      </TableCell>
                      <TableCell className="font-medium">
                        {formatINR(c.expected_closing_cash)}
                      </TableCell>
                      <TableCell className="font-semibold">
                        {formatINR(c.actual_cash_available)}
                      </TableCell>
                      <TableCell
                        className={`font-bold whitespace-nowrap ${
                          !hasVariance
                            ? 'text-emerald-700'
                            : c.cash_difference < 0
                              ? 'text-rose-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {formatINR(c.cash_difference)}
                        {hasVariance && (
                          <span className="block text-[10px] font-medium">
                            {c.cash_difference < 0 ? 'Shortage' : 'Excess'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            c.status === 'APPROVED'
                              ? 'success'
                              : c.status === 'FLAGGED'
                                ? 'destructive'
                                : 'warning'
                          }
                        >
                          {c.status}
                        </Badge>
                        {c.admin_notes && (
                          <p className="text-xs text-slate-500 mt-1 max-w-[160px] truncate">
                            {c.admin_notes}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                            onClick={() => {
                              setReviewTarget(c);
                              setReviewDecision('APPROVED');
                              setAdminNotes(c.admin_notes || '');
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-rose-700 border-rose-200 hover:bg-rose-50"
                            onClick={() => {
                              setReviewTarget(c);
                              setReviewDecision('FLAGGED');
                              setAdminNotes(c.admin_notes || '');
                            }}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" /> Flag
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            title="Authorize Correction"
                            aria-label={`Authorize cash closing correction for ${c.receptionist?.full_name || c.closing_date}`}
                            onClick={() => {
                              setCorrectionTarget(c);
                              setCorrectionReason('');
                            }}
                          >
                            <Unlock className="h-4 w-4 text-indigo-600" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
              </div>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-600">
                  <span>
                    Page {safePage} of {totalPages} &middot; {closings.length} records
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
            </>
          )}
        </CardContent>
      </Card>

      {/* Review Dialog */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(o) => !o && setReviewTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {reviewDecision === 'APPROVED' ? 'Approve Cash Closing' : 'Flag Discrepancy'}
            </DialogTitle>
            <DialogDescription>
              {reviewTarget?.receptionist?.full_name} — {formatISTDate(reviewTarget?.closing_date)} (
              Diff: {formatINR(reviewTarget?.cash_difference)})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="admin-notes">Admin Review Notes</Label>
            <Textarea
              id="admin-notes"
              rows={3}
              placeholder="Add verification comments or discrepancy notes..."
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReviewTarget(null)} disabled={saving}>
              Cancel
            </Button>
            <Button
              variant={reviewDecision === 'APPROVED' ? 'emerald' : 'destructive'}
              onClick={handleReview}
              disabled={saving}
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : `Confirm ${reviewDecision}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Authorize Correction Dialog */}
      <Dialog open={Boolean(correctionTarget)} onOpenChange={(o) => !o && setCorrectionTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Authorize Cash Closing Correction</DialogTitle>
            <DialogDescription>
              Allow <strong>{correctionTarget?.receptionist?.full_name}</strong> to re-submit their
              cash closing for <strong>{formatISTDate(correctionTarget?.closing_date)}</strong>.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="correction-reason">Authorization Reason *</Label>
            <Textarea
              id="correction-reason"
              rows={3}
              placeholder="e.g. Recounted cash drawer after shift"
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCorrectionTarget(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleAuthorizeCorrection} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Unlock Re-submission'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
