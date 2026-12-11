import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, CheckCircle2, Loader2, Lock, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { cashClosingSchema } from '@/schemas';
import {
  getCashClosingPreview,
  listCashClosings,
  submitCashClosing,
} from '@/services/cashClosingService';
import type { CashClosing, CashClosingPreview } from '@/types/database';
import {
  calculateCashClosing,
  formatINR,
  formatISTDate,
  formatISTDateTime,
  toISTDateString,
} from '@/utils/format';

type FormValues = z.infer<typeof cashClosingSchema>;

export function CashClosingPage() {
  const [preview, setPreview] = useState<CashClosingPreview | null>(null);
  const [history, setHistory] = useState<CashClosing[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(cashClosingSchema),
    defaultValues: {
      closing_date: toISTDateString(),
      opening_cash_balance: 0,
      actual_cash_available: 0,
      opening_adjustment_reason: '',
      closing_notes: '',
    },
  });

  const { setValue } = form;
  const closingDate = form.watch('closing_date');
  const openingCash = Number(form.watch('opening_cash_balance') || 0);
  const actualCash = Number(form.watch('actual_cash_available') || 0);

  const lastLoadedDateRef = useRef<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const loadPreview = useCallback(
    async (dateStr: string) => {
      setLoadingPreview(true);
      setPreviewError(null);
      setPreview(null);
      try {
        const p = await getCashClosingPreview(dateStr);
        setPreview(p);
        setValue('opening_cash_balance', Number(p.suggested_opening_balance ?? 0));
        setValue('opening_adjustment_reason', '');
        if (lastLoadedDateRef.current !== null && lastLoadedDateRef.current !== dateStr) {
          setValue('actual_cash_available', 0);
          setValue('closing_notes', '');
        }
        lastLoadedDateRef.current = dateStr;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load cash summary';
        setPreviewError(msg);
        toast.error(msg);
      } finally {
        setLoadingPreview(false);
      }
    },
    [setValue],
  );

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const rows = await listCashClosings();
      setHistory(rows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load closing history';
      setHistoryError(msg);
      toast.error(msg);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    if (closingDate && /^\d{4}-\d{2}-\d{2}$/.test(closingDate)) {
      loadPreview(closingDate);
    }
  }, [closingDate, loadPreview]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const refreshCashClosing = useCallback(async () => {
    await Promise.all([
      closingDate && /^\d{4}-\d{2}-\d{2}$/.test(closingDate)
        ? loadPreview(closingDate)
        : Promise.resolve(),
      loadHistory(),
    ]);
  }, [closingDate, loadPreview, loadHistory]);

  useRefreshSignal(refreshCashClosing);

  const cashIncome = Number(preview?.total_cash_income ?? 0);
  const cashExpenses = Number(preview?.total_cash_expenses ?? 0);
  const calc = calculateCashClosing(openingCash, cashIncome, cashExpenses, actualCash);

  const carryForwardChanged =
    preview &&
    preview.carry_forward_from_date !== null &&
    Math.abs(openingCash - Number(preview.suggested_opening_balance)) >= 0.01;

  const isLocked = Boolean(preview?.already_submitted && !preview?.correction_authorized);

  const onSubmit = async (values: FormValues) => {
    if (carryForwardChanged && !(values.opening_adjustment_reason || '').trim()) {
      const msg = 'Please explain why the opening balance differs from the previous closing.';
      form.setError('opening_adjustment_reason', { type: 'manual', message: msg });
      toast.error(msg);
      return;
    }

    setSubmitting(true);
    try {
      await submitCashClosing(values);
      toast.success(`Daily cash closing submitted for ${formatISTDate(values.closing_date)}`);
      await Promise.all([loadPreview(values.closing_date), loadHistory()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit cash closing');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <Wallet className="h-5 w-5 text-primary" />
          Daily Cash Closing
        </h2>
        <p className="text-sm text-slate-500">
          Reconcile physical drawer cash against your recorded cash income and cash expenses.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2 order-2 lg:order-1">
          <CardHeader>
            <CardTitle>Submit Cash Closing</CardTitle>
            <CardDescription>
              Cash income and cash expenses are calculated automatically from active CASH
              transactions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLocked && (
              <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
                <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
                <div>
                  <p className="font-semibold">
                    Cash closing already submitted for {formatISTDate(closingDate)} (Status:{' '}
                    {preview?.existing_closing_status})
                  </p>
                  <p className="text-xs mt-0.5">
                    Submitted closings cannot be edited. Ask an Admin to authorize a correction if
                    re-submission is required.
                  </p>
                </div>
              </div>
            )}

            {preview?.already_submitted && preview?.correction_authorized && (
              <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 p-3.5 text-sm text-indigo-900">
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-indigo-600" />
                <p>
                  <strong>Correction Authorized:</strong> An Admin has unlocked re-submission for{' '}
                  {formatISTDate(closingDate)}. Submitting now will supersede your prior entry.
                </p>
              </div>
            )}

            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="closing_date">Closing Date *</Label>
                  <Input id="closing_date" type="date" {...form.register('closing_date')} />
                  {form.formState.errors.closing_date && (
                    <p role="alert" className="text-xs text-rose-600">
                      {form.formState.errors.closing_date.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="opening_cash_balance">
                    Opening Cash Balance (₹) *
                    {preview?.carry_forward_from_date && (
                      <span className="ml-1 text-xs font-normal text-slate-500">
                        (Carried from {formatISTDate(preview.carry_forward_from_date)})
                      </span>
                    )}
                  </Label>
                  <Input
                    id="opening_cash_balance"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    disabled={isLocked}
                    {...form.register('opening_cash_balance')}
                  />
                  {form.formState.errors.opening_cash_balance && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.opening_cash_balance.message}
                    </p>
                  )}
                </div>
              </div>

              {carryForwardChanged && (
                <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                  <Label htmlFor="opening_adjustment_reason" className="text-amber-900">
                    Opening Balance Adjustment Reason *
                  </Label>
                  <Input
                    id="opening_adjustment_reason"
                    placeholder={`Explain change from carried-forward ${formatINR(preview?.suggested_opening_balance)}`}
                    disabled={isLocked}
                    {...form.register('opening_adjustment_reason')}
                  />
                  {form.formState.errors.opening_adjustment_reason && (
                    <p role="alert" className="text-xs text-rose-600">
                      {form.formState.errors.opening_adjustment_reason.message}
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="actual_cash_available">Actual Cash Available (₹) *</Label>
                  <Input
                    id="actual_cash_available"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0"
                    disabled={isLocked}
                    placeholder="Count cash in drawer"
                    {...form.register('actual_cash_available')}
                  />
                  {form.formState.errors.actual_cash_available && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.actual_cash_available.message}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label>Live Cash Variance</Label>
                  <div className="flex h-9 items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm">
                    <span className="font-semibold text-slate-900">
                      {formatINR(calc.cashDifference)}
                    </span>
                    <Badge
                      variant={
                        calc.varianceStatus === 'MATCHED'
                          ? 'success'
                          : calc.varianceStatus === 'SHORTAGE'
                            ? 'destructive'
                            : 'warning'
                      }
                    >
                      {calc.varianceStatus}
                    </Badge>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="closing_notes">Closing Notes (Optional)</Label>
                <Textarea
                  id="closing_notes"
                  rows={2}
                  disabled={isLocked}
                  placeholder="Denomination breakdown or variance explanation..."
                  {...form.register('closing_notes')}
                />
              </div>

              <Button
                type="submit"
                disabled={submitting || loadingPreview || isLocked || !preview || Boolean(previewError)}
                className="w-full sm:w-auto"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  'Submit Daily Cash Closing'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Live Calculation Summary (shown first on mobile/tablet so variance is visible before Submit) */}
        <Card className="order-1 lg:order-2">
          <CardHeader>
            <CardTitle>Automatic Cash Summary</CardTitle>
            <CardDescription>{formatISTDate(closingDate)}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {loadingPreview ? (
              <LoadingState label="Calculating..." />
            ) : previewError || !preview ? (
              <ErrorState
                title="Cash summary unavailable"
                description={previewError || 'Load the cash summary for this date before submitting.'}
                onRetry={() => loadPreview(closingDate)}
              />
            ) : (
              <>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Opening Cash</span>
                  <span className="font-medium text-slate-900">{formatINR(openingCash)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">+ Total Cash Income</span>
                  <span className="font-semibold text-emerald-700">
                    {formatINR(cashIncome)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">− Cash Expenses</span>
                  <span className="font-semibold text-rose-700">{formatINR(cashExpenses)}</span>
                </div>
                <div className="flex justify-between py-2 rounded-lg bg-slate-50 px-3">
                  <span className="font-semibold text-slate-800">Expected Closing Cash</span>
                  <span className="font-bold text-slate-900">
                    {formatINR(calc.expectedClosingCash)}
                  </span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-slate-100">
                  <span className="text-slate-500">Actual Cash Available</span>
                  <span className="font-semibold text-slate-900">{formatINR(actualCash)}</span>
                </div>
                <div
                  className={`flex items-center justify-between rounded-lg p-3 ${
                    calc.varianceStatus === 'MATCHED'
                      ? 'bg-emerald-50 text-emerald-900'
                      : calc.varianceStatus === 'SHORTAGE'
                        ? 'bg-rose-50 text-rose-900'
                        : 'bg-amber-50 text-amber-900'
                  }`}
                >
                  <span className="font-semibold flex items-center gap-1.5">
                    {calc.varianceStatus !== 'MATCHED' && <AlertTriangle className="h-4 w-4" />}
                    {calc.varianceStatus === 'MATCHED'
                      ? 'Balanced'
                      : calc.varianceStatus === 'SHORTAGE'
                        ? 'Shortage'
                        : 'Excess'}
                  </span>
                  <span className="font-bold">{formatINR(Math.abs(calc.cashDifference))}</span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Closing History */}
      <Card>
        <CardHeader>
          <CardTitle>My Cash Closing History</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loadingHistory ? (
            <LoadingState label="Loading history..." />
          ) : historyError ? (
            <div className="p-6">
              <ErrorState
                title="Failed to load cash closing history"
                description={historyError}
                onRetry={loadHistory}
              />
            </div>
          ) : history.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No cash closings submitted yet" />
            </div>
          ) : (
            <>
              {/* Mobile Card View */}
              <div className="divide-y divide-slate-100 md:hidden">
                {history.map((c) => (
                  <div key={c.id} className="p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {formatISTDate(c.closing_date)}
                      </span>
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
                            Math.abs(c.cash_difference) < 0.01
                              ? 'text-emerald-700'
                              : c.cash_difference < 0
                                ? 'text-rose-700'
                                : 'text-amber-700'
                          }
                        >
                          {formatINR(c.cash_difference)}
                        </strong>
                      </div>
                    </div>
                    {c.admin_notes && (
                      <p className="text-xs text-slate-600">Note: {c.admin_notes}</p>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop / Tablet Table View */}
              <div className="hidden md:block">
                <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Opening</TableHead>
                  <TableHead>Cash In</TableHead>
                  <TableHead>Cash Out</TableHead>
                  <TableHead>Expected</TableHead>
                  <TableHead>Actual</TableHead>
                  <TableHead>Difference</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Submitted</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell className="font-medium whitespace-nowrap">
                      {formatISTDate(c.closing_date)}
                    </TableCell>
                    <TableCell>{formatINR(c.opening_cash_balance)}</TableCell>
                    <TableCell className="text-emerald-700">{formatINR(c.total_cash_income)}</TableCell>
                    <TableCell className="text-rose-700">{formatINR(c.total_cash_expenses)}</TableCell>
                    <TableCell className="font-medium">{formatINR(c.expected_closing_cash)}</TableCell>
                    <TableCell className="font-semibold">{formatINR(c.actual_cash_available)}</TableCell>
                    <TableCell
                      className={`font-semibold ${
                        Math.abs(c.cash_difference) < 0.01
                          ? 'text-emerald-700'
                          : c.cash_difference < 0
                            ? 'text-rose-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {formatINR(c.cash_difference)}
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
                        <p className="text-xs text-slate-500 mt-1 max-w-[180px] truncate">
                          {c.admin_notes}
                        </p>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500 whitespace-nowrap">
                      {formatISTDateTime(c.created_at)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
