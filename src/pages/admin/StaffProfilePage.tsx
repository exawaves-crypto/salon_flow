import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Eye,
  IndianRupee,
  Phone,
  Scissors,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import {
  EMPLOYMENT_STATUS_LABELS,
  getStaffProfileAnalytics,
  SALARY_METHOD_LABELS,
} from '@/services/staffService';
import { getStaffDayTransactions } from '@/services/salaryService';
import type { StaffProfileAnalytics } from '@/types/database';
import {
  formatINR,
  formatISTDate,
  formatPaymentMethod,
  getPresetDateRange,
} from '@/utils/format';

export function StaffProfilePage() {
  const { staffId } = useParams<{ staffId: string }>();
  const location = useLocation();
  const originState = location.state as { from?: string; fromLabel?: string } | null;
  const backTo = originState?.from || '/admin/staff';
  const backLabel = originState?.fromLabel || 'Back to Staff Directory';

  const initialRange = getPresetDateRange('thisMonth');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [analytics, setAnalytics] = useState<StaffProfileAnalytics | null>(null);
  const analyticsRef = useRef<StaffProfileAnalytics | null>(null);
  analyticsRef.current = analytics;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedWorkDate, setSelectedWorkDate] = useState<string | null>(null);
  const [dayTransactions, setDayTransactions] = useState<StaffProfileAnalytics['customer_history']>(
    [],
  );
  const [loadingDayTx, setLoadingDayTx] = useState(false);

  const invalidDateRange = !startDate || !endDate || startDate > endDate;

  const loadAnalytics = useCallback(async () => {
    if (!staffId || !startDate || !endDate || startDate > endDate) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getStaffProfileAnalytics(staffId, startDate, endDate);
      setAnalytics(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load staff analytics';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [staffId, startDate, endDate]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  useRefreshSignal(loadAnalytics);

  useEffect(() => {
    if (!staffId || !selectedWorkDate) {
      setDayTransactions([]);
      return;
    }
    let cancelled = false;
    setLoadingDayTx(true);
    getStaffDayTransactions(staffId, selectedWorkDate)
      .then((rows) => {
        if (!cancelled) setDayTransactions(rows);
      })
      .catch(() => {
        // Fallback to cached customer_history slice if RPC unavailable
        if (!cancelled) {
          setDayTransactions(
            analyticsRef.current?.customer_history.filter(
              (c) => c.transaction_date === selectedWorkDate,
            ) ?? [],
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDayTx(false);
      });
    return () => {
      cancelled = true;
    };
  }, [staffId, selectedWorkDate]);

  if (loading) {
    return <LoadingState label="Loading employee performance profile..." />;
  }

  if (loadError) {
    return (
      <ErrorState
        description={loadError}
        onRetry={loadAnalytics}
      />
    );
  }

  if (!analytics) {
    return (
      <EmptyState
        title="Staff member not found"
        description="The requested staff profile could not be loaded."
        action={
          <Button asChild variant="outline">
            <Link to={backTo}>{backLabel}</Link>
          </Button>
        }
      />
    );
  }

  const { staff, kpis } = analytics;

  return (
    <div className="space-y-6">
      {/* Back + Header Card */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="outline" size="sm">
          <Link to={backTo}>
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Label htmlFor="staff-profile-start" className="text-xs text-slate-600">
              From
            </Label>
            <Input
              id="staff-profile-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-auto h-9 text-xs"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Label htmlFor="staff-profile-end" className="text-xs text-slate-600">
              To
            </Label>
            <Input
              id="staff-profile-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-auto h-9 text-xs"
            />
          </div>
        </div>
      </div>

      {invalidDateRange ? (
        <EmptyState
          title="Invalid date range"
          description="Select valid From and To dates where the start date is on or before the end date."
        />
      ) : (
        <>

      <Card>
        <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <UserCheck className="h-8 w-8" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-900">{staff.full_name}</h2>
                <Badge variant={staff.employment_status === 'ACTIVE' ? 'success' : 'secondary'}>
                  {EMPLOYMENT_STATUS_LABELS[staff.employment_status]}
                </Badge>
              </div>
              <p className="text-sm text-slate-600">
                <span className="font-mono font-semibold">{staff.employee_code}</span> &middot;{' '}
                {staff.designation}
              </p>
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Phone className="h-3 w-3" /> {staff.phone}
                </span>
                {staff.email && <span>{staff.email}</span>}
                <span>Joined {formatISTDate(staff.joining_date)}</span>
              </div>
            </div>
          </div>

          <Button asChild size="sm" variant="outline">
            <Link to="/admin/staff-salary">
              <Wallet className="h-4 w-4" />
              Manage Daily Salary
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          title="Today Customers / Services"
          value={`${kpis.daily_customers} / ${kpis.daily_services}`}
          subtitle={`Today Revenue: ${formatINR(kpis.daily_revenue)}`}
          icon={Users}
          tone="indigo"
        />
        <StatCard
          title="Weekly Revenue"
          value={formatINR(kpis.weekly_revenue)}
          subtitle="Current week attributed"
          icon={Calendar}
          tone="default"
        />
        <StatCard
          title="Monthly Revenue"
          value={formatINR(kpis.monthly_revenue)}
          subtitle={`Lifetime: ${formatINR(kpis.total_revenue)}`}
          icon={IndianRupee}
          tone="emerald"
        />
        <StatCard
          title="Avg Customer Value"
          value={formatINR(kpis.avg_customer_value)}
          subtitle={`${kpis.range_customers} customers in range`}
          icon={Scissors}
          tone="amber"
        />
      </div>

      {/* Tabs */}
      <Tabs defaultValue="dates">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="dates">Date-wise Performance</TabsTrigger>
          <TabsTrigger value="services">Service Breakdown</TabsTrigger>
          <TabsTrigger value="customers">Customer History ({analytics.customer_history.length})</TabsTrigger>
          <TabsTrigger value="salary">Salary History ({analytics.salary_history.length})</TabsTrigger>
        </TabsList>

        {/* Date-wise Table */}
        <TabsContent value="dates">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Date-wise Performance &amp; Earnings</CardTitle>
              <CardDescription>
                Click any date to inspect the transactions contributing to that day&apos;s totals.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {analytics.date_rows.length === 0 ? (
                <EmptyState title="No activity in selected range" description="Adjust dates to view history." />
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead className="text-right">Customers</TableHead>
                          <TableHead className="text-right">Services</TableHead>
                          <TableHead className="text-right">Service Value</TableHead>
                          <TableHead className="text-right">Daily Earnings</TableHead>
                          <TableHead>Salary Status</TableHead>
                          <TableHead className="text-right">Inspect</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {analytics.date_rows.map((row) => (
                          <TableRow key={row.work_date}>
                            <TableCell className="font-medium">{formatISTDate(row.work_date)}</TableCell>
                            <TableCell className="text-right">{row.customers}</TableCell>
                            <TableCell className="text-right">{row.services}</TableCell>
                            <TableCell className="text-right font-semibold text-emerald-700">
                              {formatINR(row.service_value)}
                            </TableCell>
                            <TableCell className="text-right font-semibold">
                              {formatINR(row.earnings)}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  row.salary_status === 'PAID'
                                    ? 'success'
                                    : row.salary_status === 'APPROVED'
                                      ? 'default'
                                      : row.salary_status === 'PENDING'
                                        ? 'warning'
                                        : 'secondary'
                                }
                              >
                                {row.salary_status === 'NOT_CALCULATED' ? 'Not Calculated' : row.salary_status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setSelectedWorkDate(row.work_date)}
                              >
                                <Eye className="h-3.5 w-3.5" />
                                View
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {analytics.date_rows.map((row) => (
                      <div
                        key={row.work_date}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 text-sm">
                            {formatISTDate(row.work_date)}
                          </span>
                          <Badge
                            variant={
                              row.salary_status === 'PAID'
                                ? 'success'
                                : row.salary_status === 'APPROVED'
                                  ? 'default'
                                  : row.salary_status === 'PENDING'
                                    ? 'warning'
                                    : 'secondary'
                            }
                          >
                            {row.salary_status === 'NOT_CALCULATED' ? 'Not Calculated' : row.salary_status}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                          <div>
                            <p className="text-slate-500">Cust / Svc</p>
                            <p className="font-semibold text-slate-900">
                              {row.customers} / {row.services}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Service Value</p>
                            <p className="font-semibold text-emerald-700">{formatINR(row.service_value)}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Daily Earnings</p>
                            <p className="font-bold text-slate-900">{formatINR(row.earnings)}</p>
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          className="w-full"
                          onClick={() => setSelectedWorkDate(row.work_date)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Transactions
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Service Breakdown */}
        <TabsContent value="services">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Service Category Breakdown</CardTitle>
            </CardHeader>
            <CardContent>
              {analytics.service_breakdown.length === 0 ? (
                <p className="text-sm text-slate-500">No services recorded in selected date range.</p>
              ) : (
                <div className="space-y-2.5">
                  {analytics.service_breakdown.map((sv) => (
                    <div
                      key={sv.category_name}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm"
                    >
                      <div>
                        <p className="font-semibold text-slate-900">{sv.category_name}</p>
                        <p className="text-xs text-slate-500">{sv.services} completed services</p>
                      </div>
                      <span className="font-bold text-emerald-700">{formatINR(sv.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Customer History */}
        <TabsContent value="customers">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Customer-wise Service History</CardTitle>
            </CardHeader>
            <CardContent>
              {analytics.customer_history.length === 0 ? (
                <p className="text-sm text-slate-500">No attributed transactions in selected range.</p>
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Date</TableHead>
                          <TableHead>Invoice</TableHead>
                          <TableHead>Customer</TableHead>
                          <TableHead>Service</TableHead>
                          <TableHead>Split</TableHead>
                          <TableHead className="text-right">Attributed</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {analytics.customer_history.map((tx) => (
                          <TableRow key={tx.id}>
                            <TableCell className="whitespace-nowrap">{formatISTDate(tx.transaction_date)}</TableCell>
                            <TableCell className="font-mono text-xs">{tx.transaction_number}</TableCell>
                            <TableCell>
                              <p className="font-medium text-slate-900">{tx.customer_name || 'Walk-in'}</p>
                              {tx.customer_phone && (
                                <p className="text-xs text-slate-500">{tx.customer_phone}</p>
                              )}
                            </TableCell>
                            <TableCell>
                              <p className="text-sm text-slate-800">{tx.service_name || tx.description}</p>
                              <p className="text-xs text-slate-500">
                                {tx.category_name} &middot; {formatPaymentMethod(tx.payment_method)}
                              </p>
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px]">
                                {tx.assignment_role} ({Number(tx.allocation_percentage)}%)
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-semibold text-emerald-700">
                              {formatINR(tx.attributed_amount)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {analytics.customer_history.map((tx) => (
                      <div key={tx.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono text-xs text-slate-500">
                              {tx.transaction_number} &middot; {formatISTDate(tx.transaction_date)}
                            </p>
                            <p className="font-semibold text-slate-900 text-sm">
                              {tx.customer_name || 'Walk-in'}
                            </p>
                            {tx.customer_phone && (
                              <p className="text-xs text-slate-500">{tx.customer_phone}</p>
                            )}
                          </div>
                          <span className="font-bold text-sm text-emerald-700 shrink-0">
                            {formatINR(tx.attributed_amount)}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700">
                          {tx.service_name || tx.description} &middot; {tx.category_name}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <Badge variant="outline" className="text-[10px]">
                            {tx.assignment_role} ({Number(tx.allocation_percentage)}%)
                          </Badge>
                          <span>{formatPaymentMethod(tx.payment_method)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Salary History */}
        <TabsContent value="salary">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Daily Salary &amp; Payment History</CardTitle>
            </CardHeader>
            <CardContent>
              {analytics.salary_history.length === 0 ? (
                <p className="text-sm text-slate-500">No daily salary records calculated yet.</p>
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Work Date</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead>Attendance</TableHead>
                          <TableHead className="text-right">Service Value</TableHead>
                          <TableHead className="text-right">Payable</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Payment</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {analytics.salary_history.map((sal) => (
                          <TableRow key={sal.id}>
                            <TableCell className="font-medium">{formatISTDate(sal.work_date)}</TableCell>
                            <TableCell className="text-xs">
                              {SALARY_METHOD_LABELS[sal.salary_method]}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px]">
                                {sal.attendance_status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right">{formatINR(sal.eligible_service_value)}</TableCell>
                            <TableCell className="text-right font-bold">
                              {formatINR(
                                sal.status === 'PAID'
                                  ? (sal.effective_settled_amount ?? sal.final_payable_amount)
                                  : sal.final_payable_amount,
                              )}
                              {Number(sal.paid_correction_total ?? 0) !== 0 && (
                                <span className="block text-[10px] font-medium text-amber-700">
                                  Corr: {Number(sal.paid_correction_total) > 0 ? '+' : ''}
                                  {formatINR(sal.paid_correction_total)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  sal.status === 'PAID'
                                    ? 'success'
                                    : sal.status === 'APPROVED'
                                      ? 'default'
                                      : 'warning'
                                }
                              >
                                {sal.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-slate-600">
                              {sal.payment_date
                                ? `${formatPaymentMethod(sal.payment_method || 'CASH')} on ${formatISTDate(sal.payment_date)}`
                                : '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {analytics.salary_history.map((sal) => {
                      const payableAmount =
                        sal.status === 'PAID'
                          ? (sal.effective_settled_amount ?? sal.final_payable_amount)
                          : sal.final_payable_amount;
                      return (
                        <div key={sal.id} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-slate-900 text-sm">
                                {formatISTDate(sal.work_date)}
                              </p>
                              <p className="text-xs text-slate-500">
                                {SALARY_METHOD_LABELS[sal.salary_method]} &middot; {sal.attendance_status}
                              </p>
                            </div>
                            <Badge
                              variant={
                                sal.status === 'PAID'
                                  ? 'success'
                                  : sal.status === 'APPROVED'
                                    ? 'default'
                                    : 'warning'
                              }
                            >
                              {sal.status}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                            <div>
                              <p className="text-slate-500">Service Value</p>
                              <p className="font-semibold text-slate-900">
                                {formatINR(sal.eligible_service_value)}
                              </p>
                            </div>
                            <div>
                              <p className="text-slate-500">Payable</p>
                              <p className="font-bold text-slate-900">{formatINR(payableAmount)}</p>
                            </div>
                          </div>
                          {Number(sal.paid_correction_total ?? 0) !== 0 && (
                            <p className="text-[11px] font-medium text-amber-700">
                              Correction: {Number(sal.paid_correction_total) > 0 ? '+' : ''}
                              {formatINR(sal.paid_correction_total)}
                            </p>
                          )}
                          {sal.payment_date && (
                            <p className="text-xs text-slate-600">
                              Paid via {formatPaymentMethod(sal.payment_method || 'CASH')} on{' '}
                              {formatISTDate(sal.payment_date)}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Date Transactions Drill-Down Dialog */}
      <Dialog open={Boolean(selectedWorkDate)} onOpenChange={(o) => !o && setSelectedWorkDate(null)}>
        <DialogContent className="max-w-2xl max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Contributing Transactions — {selectedWorkDate ? formatISTDate(selectedWorkDate) : ''}
            </DialogTitle>
            <DialogDescription>
              Services performed by {staff.full_name} ({staff.employee_code})
            </DialogDescription>
          </DialogHeader>
          {loadingDayTx ? (
            <LoadingState label="Loading day transactions..." />
          ) : dayTransactions.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No service transactions attributed on this date.</p>
          ) : (
            <div className="space-y-2.5">
              {dayTransactions.map((tx) => (
                <div
                  key={tx.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold text-slate-900">
                      <span className="font-mono">{tx.transaction_number}</span> &middot;{' '}
                      {tx.customer_name || 'Walk-in'}
                    </p>
                    <p className="text-slate-600">
                      {tx.category_name} — {tx.service_name || tx.description}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-emerald-700">{formatINR(tx.attributed_amount)}</p>
                    <p className="text-slate-500">
                      {Number(tx.allocation_percentage)}% of {formatINR(tx.transaction_amount)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelectedWorkDate(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
        </>
      )}
    </div>
  );
}
