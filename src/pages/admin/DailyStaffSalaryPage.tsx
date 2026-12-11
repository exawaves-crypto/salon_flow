import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  Clock,
  Edit3,
  IndianRupee,
  Loader2,
  MapPin,
  Wallet,
} from 'lucide-react';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  adjustDailySalary,
  approveDailySalaries,
  calculateDailySalaries,
  listAttendanceForDate,
  listDailySalaries,
  payDailySalaries,
  recalculateDailySalaryRow,
  recordPaidSalaryCorrection,
} from '@/services/salaryService';
import { listStaffProfiles, SALARY_METHOD_LABELS } from '@/services/staffService';
import type {
  DailySalaryStatus,
  PaymentMethod,
  StaffDailyAttendance,
  StaffDailySalary,
  StaffProfile,
} from '@/types/database';
import {
  formatINR,
  formatISTDate,
  formatISTTime,
  formatPaymentMethod,
  formatWorkedMinutes,
  toISTDateString,
} from '@/utils/format';

export function DailyStaffSalaryPage() {
  const [workDate, setWorkDate] = useState(toISTDateString());
  const [statusFilter, setStatusFilter] = useState<DailySalaryStatus | 'ALL'>('ALL');
  const [activeTab, setActiveTab] = useState<'daily' | 'history'>('daily');

  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, StaffDailyAttendance>>({});
  const [dailyRows, setDailyRows] = useState<StaffDailySalary[]>([]);
  const [historyRows, setHistoryRows] = useState<StaffDailySalary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [confirmRecalculateOpen, setConfirmRecalculateOpen] = useState(false);
  const [recalculateApproved, setRecalculateApproved] = useState(false);

  // Per-row Recalculate & Review Dialog (for Approved unpaid or needs_review rows)
  const [rowRecalcTarget, setRowRecalcTarget] = useState<StaffDailySalary | null>(null);
  const [rowRecalcReason, setRowRecalcReason] = useState('');
  const [recalculatingRow, setRecalculatingRow] = useState(false);

  // Selection for Bulk Approve / Bulk Pay
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Adjust Modal
  const [adjustTarget, setAdjustTarget] = useState<StaffDailySalary | null>(null);
  const [adjAmount, setAdjAmount] = useState('0');
  const [adjReason, setAdjReason] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  // Pay Modal (single or bulk with explicit confirmation)
  const [payTargets, setPayTargets] = useState<StaffDailySalary[]>([]);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [payDate, setPayDate] = useState(toISTDateString());
  const [payNotes, setPayNotes] = useState('');
  const [confirmBulkPayOpen, setConfirmBulkPayOpen] = useState(false);
  const [paying, setPaying] = useState(false);

  // Paid Salary Correction Modal
  const [correctionTarget, setCorrectionTarget] = useState<StaffDailySalary | null>(null);
  const [corrAmount, setCorrAmount] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrMethod, setCorrMethod] = useState<PaymentMethod>('CASH');
  const [savingCorr, setSavingCorr] = useState(false);

  const loadStaticData = useCallback(async () => {
    try {
      const [staff, history] = await Promise.all([
        listStaffProfiles(),
        listDailySalaries({ limit: 100 }),
      ]);
      setStaffList(staff);
      setHistoryRows(history);
    } catch {
      // Static secondary lists fail softly while primary daily workspace reports loadError if affected
    }
  }, []);

  const loadDailyData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [attendance, salaries] = await Promise.all([
        listAttendanceForDate(workDate),
        listDailySalaries({ workDate }),
      ]);
      const map: Record<string, StaffDailyAttendance> = {};
      attendance.forEach((a) => {
        map[a.staff_id] = a;
      });
      setAttendanceMap(map);
      setDailyRows(salaries);
      setSelectedIds([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load salary workspace';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [workDate]);

  const loadData = useCallback(async () => {
    await Promise.all([loadStaticData(), loadDailyData()]);
  }, [loadStaticData, loadDailyData]);

  useEffect(() => {
    loadStaticData();
  }, [loadStaticData]);

  useEffect(() => {
    loadDailyData();
  }, [loadDailyData]);

  useRefreshSignal(loadData);

  const activeEmployees = useMemo(
    () => staffList.filter((s) => s.employment_status === 'ACTIVE'),
    [staffList],
  );

  const filteredDailyRows = useMemo(() => {
    if (statusFilter === 'ALL') return dailyRows;
    return dailyRows.filter((r) => r.status === statusFilter);
  }, [dailyRows, statusFilter]);

  const summary = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let paid = 0;
    let totalPayable = 0;
    dailyRows.forEach((r) => {
      const effectiveAmount =
        r.status === 'PAID'
          ? Number(r.effective_settled_amount ?? r.final_payable_amount ?? 0)
          : Number(r.final_payable_amount || 0);
      totalPayable += effectiveAmount;
      if (r.status === 'PENDING') pending += effectiveAmount;
      else if (r.status === 'APPROVED') approved += effectiveAmount;
      else if (r.status === 'PAID') paid += effectiveAmount;
    });
    return { pending, approved, paid, totalPayable };
  }, [dailyRows]);

  const executeCalculate = async (includeApproved = recalculateApproved) => {
    setCalculating(true);
    setConfirmRecalculateOpen(false);
    try {
      await calculateDailySalaries(workDate, undefined, includeApproved);
      toast.success(`Calculated daily salaries for ${formatISTDate(workDate)}`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to calculate daily salaries');
    } finally {
      setCalculating(false);
    }
  };

  const handleConfirmRowRecalculate = async () => {
    if (!rowRecalcTarget) return;
    setRecalculatingRow(true);
    try {
      await recalculateDailySalaryRow(
        rowRecalcTarget.id,
        rowRecalcReason.trim() || 'Reviewed and recalculated due to underlying data change',
      );
      toast.success('Salary recalculated and moved to Pending for Admin re-approval.');
      setRowRecalcTarget(null);
      setRowRecalcReason('');
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to recalculate salary record');
    } finally {
      setRecalculatingRow(false);
    }
  };

  const handleCalculate = () => {
    const hasUnpaidCalculated = dailyRows.some((r) => r.status !== 'PAID');
    if (hasUnpaidCalculated) {
      const hasApprovedOrFlagged = dailyRows.some((r) => r.status === 'APPROVED' || r.needs_review);
      setRecalculateApproved(hasApprovedOrFlagged);
      setConfirmRecalculateOpen(true);
      return;
    }
    void executeCalculate(false);
  };

  const selectableIds = useMemo(
    () => filteredDailyRows.filter((r) => r.status !== 'PAID').map((r) => r.id),
    [filteredDailyRows],
  );

  const allSelectableChecked =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    if (allSelectableChecked) {
      setSelectedIds([]);
    } else {
      setSelectedIds(selectableIds);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectedRows = useMemo(
    () => filteredDailyRows.filter((r) => selectedIds.includes(r.id)),
    [filteredDailyRows, selectedIds],
  );

  const selectedPendingIds = useMemo(
    () => selectedRows.filter((r) => r.status === 'PENDING' && !r.needs_review).map((r) => r.id),
    [selectedRows],
  );

  const selectedApprovedRows = useMemo(
    () => selectedRows.filter((r) => r.status === 'APPROVED' && !r.needs_review),
    [selectedRows],
  );

  const handleApprove = async (ids: string[]) => {
    if (ids.length === 0) return;
    try {
      await approveDailySalaries(ids);
      toast.success(`Approved ${ids.length} salary record(s)`);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to approve salary');
    }
  };

  const handleSaveAdjustment = async () => {
    if (!adjustTarget) return;
    const numericAdj = Number(adjAmount);
    if (!Number.isFinite(numericAdj)) {
      toast.error('Enter a valid adjustment amount.');
      return;
    }
    if (adjReason.trim().length < 3) {
      toast.error('Mandatory reason (at least 3 characters) is required.');
      return;
    }
    setSavingAdj(true);
    try {
      await adjustDailySalary(adjustTarget.id, numericAdj, adjReason, adjNotes);
      toast.success('Salary adjustment saved');
      setAdjustTarget(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to adjust salary');
    } finally {
      setSavingAdj(false);
    }
  };

  const executePay = async () => {
    if (payTargets.length === 0) return;
    setPaying(true);
    try {
      await payDailySalaries(
        payTargets.map((t) => t.id),
        payMethod,
        payDate,
        payNotes,
      );
      toast.success(
        `Paid ${payTargets.length} salary record(s) and logged linked Staff Salary expense(s).`,
      );
      setPayTargets([]);
      setConfirmBulkPayOpen(false);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to mark salaries as paid');
    } finally {
      setPaying(false);
    }
  };

  const handleSaveCorrection = async () => {
    if (!correctionTarget) return;
    const amt = Number(corrAmount);
    if (!Number.isFinite(amt) || amt === 0) {
      toast.error('Correction amount must be non-zero.');
      return;
    }
    if (corrReason.trim().length < 3) {
      toast.error('Mandatory reason (at least 3 characters) is required.');
      return;
    }
    setSavingCorr(true);
    try {
      await recordPaidSalaryCorrection(
        correctionTarget.id,
        amt,
        corrReason,
        amt > 0 ? corrMethod : undefined,
        amt > 0 ? toISTDateString() : undefined,
      );
      toast.success('Paid salary correction recorded in audit log');
      setCorrectionTarget(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save salary correction');
    } finally {
      setSavingCorr(false);
    }
  };

  const payTotalAmount = payTargets.reduce(
    (sum, r) => sum + Number(r.final_payable_amount || 0),
    0,
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Daily Staff Salary</h2>
          <p className="text-sm text-slate-500">
            Attendance is tracked via employee GPS Clock-In/Out. Calculate daily earnings, approve amounts, and record salary payouts into expenses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor="salary-work-date" className="text-xs text-slate-600">
            Work Date
          </Label>
          <Input
            id="salary-work-date"
            type="date"
            value={workDate}
            onChange={(e) => setWorkDate(e.target.value)}
            className="w-auto"
          />
          <Button onClick={handleCalculate} disabled={calculating}>
            {calculating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Calculator className="h-4 w-4" />}
            {dailyRows.length > 0 ? 'Recalculate Salaries' : 'Calculate Salaries'}
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard
          title="Total Payable (Date)"
          value={formatINR(summary.totalPayable)}
          subtitle={formatISTDate(workDate)}
          icon={IndianRupee}
          tone="default"
        />
        <StatCard
          title="Pending Approval"
          value={formatINR(summary.pending)}
          subtitle="Awaiting Admin review"
          icon={Clock}
          tone="amber"
        />
        <StatCard
          title="Approved (Unpaid)"
          value={formatINR(summary.approved)}
          subtitle="Ready for payout"
          icon={CheckCircle2}
          tone="indigo"
        />
        <StatCard
          title="Paid"
          value={formatINR(summary.paid)}
          subtitle="Synced to Staff Salary expenses"
          icon={Wallet}
          tone="emerald"
        />
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as 'daily' | 'history')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="daily">Selected Date ({formatISTDate(workDate)})</TabsTrigger>
            <TabsTrigger value="history">Previous Salary History</TabsTrigger>
          </TabsList>

          {activeTab === 'daily' && (
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as DailySalaryStatus | 'ALL');
                  setSelectedIds([]);
                }}
              >
                <SelectTrigger className="w-40" aria-label="Filter daily salaries by status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="APPROVED">Approved</SelectItem>
                  <SelectItem value="PAID">Paid</SelectItem>
                </SelectContent>
              </Select>

              {selectedPendingIds.length > 0 && (
                <Button size="sm" variant="emerald" onClick={() => handleApprove(selectedPendingIds)}>
                  Approve Selected ({selectedPendingIds.length})
                </Button>
              )}

              {selectedApprovedRows.length > 0 && (
                <Button
                  size="sm"
                  onClick={() => {
                    setPayTargets(selectedApprovedRows);
                    setPayDate(toISTDateString());
                    setPayMethod('CASH');
                    setPayNotes('');
                  }}
                >
                  Pay Selected ({selectedApprovedRows.length})
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Daily Tab */}
        <TabsContent value="daily" className="space-y-5 mt-4">
          {/* Verified Employee Clock-In / Clock-Out Attendance Log */}
          {activeEmployees.length > 0 && (
            <Card>
              <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-semibold">
                    Clock-In / Clock-Out Attendance — {formatISTDate(workDate)}
                  </CardTitle>
                  <CardDescription>
                    Employees mark attendance inside the configured salon branch radius. Full-day &amp; half-day hours rules apply automatically on Clock-Out.
                  </CardDescription>
                </div>
                <Button asChild size="sm" variant="outline" className="w-fit shrink-0">
                  <Link to="/admin/settings">
                    <MapPin className="h-3.5 w-3.5" />
                    Location &amp; Hours Rules
                  </Link>
                </Button>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {activeEmployees.map((emp) => {
                    const att = attendanceMap[emp.id];
                    const hasIn = Boolean(att?.clock_in_at);
                    const hasOut = Boolean(att?.clock_out_at);
                    return (
                      <div
                        key={emp.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              to={`/admin/staff/${emp.id}`}
                              className="text-xs font-semibold text-slate-900 hover:text-primary truncate block"
                            >
                              {emp.full_name}
                            </Link>
                            <p className="text-[11px] text-slate-500">
                              {emp.employee_code} &middot; {emp.designation}
                            </p>
                          </div>
                          <Badge
                            variant={
                              !att
                                ? 'secondary'
                                : att.status === 'PRESENT'
                                  ? 'success'
                                  : att.status === 'HALF_DAY'
                                    ? 'warning'
                                    : 'destructive'
                            }
                            className="text-[10px]"
                          >
                            {att
                              ? att.status === 'HALF_DAY'
                                ? 'Half Day'
                                : att.status
                              : 'Not Clocked In'}
                          </Badge>
                        </div>

                        <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-1">
                          {hasIn ? (
                            <span>
                              In: <strong>{formatISTTime(att.clock_in_at)}</strong>
                              {hasOut
                                ? ` · Out: ${formatISTTime(att.clock_out_at)} (${formatWorkedMinutes(att.worked_minutes)})`
                                : ' · On Shift'}
                            </span>
                          ) : (
                            <span className="text-slate-400">No clock-in recorded</span>
                          )}
                          {att?.clock_in_distance_m !== null &&
                            att?.clock_in_distance_m !== undefined && (
                              <span className="text-emerald-700 font-medium">
                                {Math.round(Number(att.clock_in_distance_m))}m
                              </span>
                            )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Salary Calculations Table */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base">
                    Daily Salary Calculations ({filteredDailyRows.length})
                  </CardTitle>
                  <CardDescription>
                    Review calculated snapshots, apply optional adjustments with mandatory reason, approve, and mark Paid.
                  </CardDescription>
                </div>

                {selectableIds.length > 0 && (
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    <input
                      type="checkbox"
                      checked={allSelectableChecked}
                      onChange={toggleSelectAll}
                      aria-label="Select all unpaid salary rows"
                      className="h-4 w-4 rounded border-slate-300 text-primary"
                    />
                    Select All Unpaid ({selectableIds.length})
                  </label>
                )}
              </div>

              {selectedRows.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs">
                  <span className="font-medium text-slate-800">
                    {selectedRows.length} selected (
                    {selectedPendingIds.length > 0 ? `${selectedPendingIds.length} Pending` : ''}
                    {selectedPendingIds.length > 0 && selectedApprovedRows.length > 0 ? ', ' : ''}
                    {selectedApprovedRows.length > 0 ? `${selectedApprovedRows.length} Approved` : ''})
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedPendingIds.length > 0 && (
                      <Button
                        size="sm"
                        variant="emerald"
                        onClick={() => handleApprove(selectedPendingIds)}
                      >
                        Approve ({selectedPendingIds.length})
                      </Button>
                    )}
                    {selectedApprovedRows.length > 0 && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setPayTargets(selectedApprovedRows);
                          setPayDate(toISTDateString());
                          setPayMethod('CASH');
                          setPayNotes('');
                        }}
                      >
                        Pay ({selectedApprovedRows.length})
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
                      Clear
                    </Button>
                  </div>
                </div>
              )}
            </CardHeader>
            <CardContent>
              {loading ? (
                <LoadingState label="Loading salary records..." />
              ) : loadError ? (
                <ErrorState description={loadError} onRetry={loadData} />
              ) : filteredDailyRows.length === 0 ? (
                <EmptyState
                  icon={Calculator}
                  title="No salary calculations for this date yet"
                  description="Confirm attendance above and click Calculate Salaries to generate daily salary breakdowns."
                  action={
                    <Button onClick={handleCalculate} disabled={calculating}>
                      <Calculator className="h-4 w-4" />
                      Calculate Salaries
                    </Button>
                  }
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="hidden xl:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">
                            <input
                              type="checkbox"
                              checked={allSelectableChecked}
                              disabled={selectableIds.length === 0}
                              onChange={toggleSelectAll}
                              aria-label="Select all unpaid rows in table"
                              className="h-4 w-4 rounded border-slate-300 text-primary"
                            />
                          </TableHead>
                          <TableHead>Employee</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead>Attendance</TableHead>
                          <TableHead className="text-right">Cust / Svc</TableHead>
                          <TableHead className="text-right">Service Value</TableHead>
                          <TableHead className="text-right">Base + Comm</TableHead>
                          <TableHead className="text-right">Adj</TableHead>
                          <TableHead className="text-right">Payable</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredDailyRows.map((row) => {
                          const baseEarned =
                            Number(row.fixed_salary) +
                            Number(row.customer_earnings) +
                            Number(row.commission_amount);
                          return (
                            <TableRow key={row.id}>
                              <TableCell>
                                {row.status !== 'PAID' && (
                                  <input
                                    type="checkbox"
                                    checked={selectedIds.includes(row.id)}
                                    onChange={() => toggleSelect(row.id)}
                                    aria-label={`Select ${row.staff?.full_name || 'staff'}`}
                                    className="h-4 w-4 rounded border-slate-300 text-primary"
                                  />
                                )}
                              </TableCell>
                              <TableCell>
                                <Link
                                  to={`/admin/staff/${row.staff_id}`}
                                  className="font-semibold text-primary hover:underline block"
                                >
                                  {row.staff?.full_name || 'Staff'}
                                </Link>
                                <span className="text-xs text-slate-500 font-mono">
                                  {row.staff?.employee_code}
                                </span>
                                {row.needs_review && (
                                  <Badge variant="destructive" className="ml-1.5 text-[10px]">
                                    <AlertTriangle className="h-3 w-3 mr-1" />
                                    Recalculation Required
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="text-xs">
                                {SALARY_METHOD_LABELS[row.salary_method]}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="text-[10px]">
                                  {row.attendance_status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {row.eligible_customer_count} / {row.completed_service_count}
                              </TableCell>
                              <TableCell className="text-right font-medium">
                                {formatINR(row.eligible_service_value)}
                              </TableCell>
                              <TableCell className="text-right text-xs text-slate-600">
                                {formatINR(baseEarned)}
                              </TableCell>
                              <TableCell className="text-right text-xs">
                                {Number(row.adjustment_amount) !== 0
                                  ? formatINR(row.adjustment_amount)
                                  : '—'}
                              </TableCell>
                              <TableCell className="text-right font-bold text-slate-900">
                                {formatINR(
                                  row.status === 'PAID'
                                    ? (row.effective_settled_amount ?? row.final_payable_amount)
                                    : row.final_payable_amount,
                                )}
                                {Number(row.paid_correction_total ?? 0) !== 0 && (
                                  <span className="block text-[10px] font-medium text-amber-700">
                                    Corr: {Number(row.paid_correction_total) > 0 ? '+' : ''}
                                    {formatINR(row.paid_correction_total)}
                                  </span>
                                )}
                                {row.previous_approved_amount !== null &&
                                  row.previous_approved_amount !== undefined && (
                                    <span className="block text-[10px] font-medium text-slate-500">
                                      Prev Approved: {formatINR(row.previous_approved_amount)}
                                    </span>
                                  )}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={
                                    row.status === 'PAID'
                                      ? 'success'
                                      : row.status === 'APPROVED'
                                        ? 'default'
                                        : 'warning'
                                  }
                                >
                                  {row.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5">
                                  {row.status !== 'PAID' && (row.needs_review || row.status === 'APPROVED') && (
                                    <Button
                                      size="sm"
                                      variant={row.needs_review ? 'destructive' : 'outline'}
                                      onClick={() => {
                                        setRowRecalcTarget(row);
                                        setRowRecalcReason(
                                          row.recalculation_reason ||
                                            'Recalculated due to updated service or attendance data',
                                        );
                                      }}
                                      title="Recalculate from latest transactions & attendance and return to Pending"
                                    >
                                      <RefreshCw className="h-3.5 w-3.5" />
                                      {row.needs_review ? 'Recalculate' : 'Recalc'}
                                    </Button>
                                  )}
                                  {row.status !== 'PAID' && !row.needs_review && (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      onClick={() => {
                                        setAdjustTarget(row);
                                        setAdjAmount(String(row.adjustment_amount || 0));
                                        setAdjReason(row.adjustment_reason || '');
                                        setAdjNotes(row.admin_notes || '');
                                      }}
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                      Adjust
                                    </Button>
                                  )}
                                  {row.status === 'PENDING' && !row.needs_review && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => handleApprove([row.id])}
                                    >
                                      Approve
                                    </Button>
                                  )}
                                  {row.status === 'APPROVED' && !row.needs_review && (
                                    <Button
                                      size="sm"
                                      variant="emerald"
                                      onClick={() => {
                                        setPayTargets([row]);
                                        setPayDate(toISTDateString());
                                        setPayMethod('CASH');
                                        setPayNotes('');
                                      }}
                                    >
                                      Mark Paid
                                    </Button>
                                  )}
                                  {row.status === 'PAID' && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      onClick={() => {
                                        setCorrectionTarget(row);
                                        setCorrAmount('');
                                        setCorrReason('');
                                        setCorrMethod('CASH');
                                      }}
                                    >
                                      Correction
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile & Tablet Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
                    {filteredDailyRows.map((row) => (
                      <div key={row.id} className="rounded-xl border border-slate-200 p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2">
                            {row.status !== 'PAID' && (
                              <label className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-slate-100 cursor-pointer shrink-0 -ml-1.5 -mt-0.5">
                                <input
                                  type="checkbox"
                                  checked={selectedIds.includes(row.id)}
                                  onChange={() => toggleSelect(row.id)}
                                  aria-label={`Select ${row.staff?.full_name || 'staff'}`}
                                  className="h-4 w-4 rounded border-slate-300 text-primary"
                                />
                              </label>
                            )}
                            <div>
                              <Link
                                to={`/admin/staff/${row.staff_id}`}
                                className="font-semibold text-primary hover:underline"
                              >
                                {row.staff?.full_name || 'Staff'}
                              </Link>
                              <p className="text-xs text-slate-500">
                                {SALARY_METHOD_LABELS[row.salary_method]} &middot; {row.attendance_status}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1">
                            <Badge
                              variant={
                                row.status === 'PAID'
                                  ? 'success'
                                  : row.status === 'APPROVED'
                                    ? 'default'
                                    : 'warning'
                              }
                            >
                              {row.status}
                            </Badge>
                            {row.needs_review && (
                              <Badge variant="destructive" className="text-[10px]">
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                Recalculation Required
                              </Badge>
                            )}
                          </div>
                        </div>

                        {row.previous_approved_amount !== null &&
                          row.previous_approved_amount !== undefined && (
                            <p className="text-[11px] text-slate-600">
                              Previous Approved: <span className="font-semibold">{formatINR(row.previous_approved_amount)}</span>
                              {row.recalculation_reason ? ` · ${row.recalculation_reason}` : ''}
                            </p>
                          )}

                        <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                          <div>
                            <p className="text-slate-500">Cust / Svc</p>
                            <p className="font-semibold text-slate-900">
                              {row.eligible_customer_count} / {row.completed_service_count}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Service Val</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(row.eligible_service_value)}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Payable</p>
                            <p className="font-bold text-emerald-700">
                              {formatINR(
                                row.status === 'PAID'
                                  ? (row.effective_settled_amount ?? row.final_payable_amount)
                                  : row.final_payable_amount,
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {row.status !== 'PAID' && (row.needs_review || row.status === 'APPROVED') && (
                            <Button
                              size="sm"
                              variant={row.needs_review ? 'destructive' : 'outline'}
                              onClick={() => {
                                setRowRecalcTarget(row);
                                setRowRecalcReason(
                                  row.recalculation_reason ||
                                    'Recalculated due to updated service or attendance data',
                                );
                              }}
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              {row.needs_review ? 'Recalculate' : 'Recalc'}
                            </Button>
                          )}
                          {row.status !== 'PAID' && !row.needs_review && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setAdjustTarget(row);
                                setAdjAmount(String(row.adjustment_amount || 0));
                                setAdjReason(row.adjustment_reason || '');
                                setAdjNotes(row.admin_notes || '');
                              }}
                            >
                              Adjust
                            </Button>
                          )}
                          {row.status === 'PENDING' && !row.needs_review && (
                            <Button size="sm" variant="outline" onClick={() => handleApprove([row.id])}>
                              Approve
                            </Button>
                          )}
                          {row.status === 'APPROVED' && !row.needs_review && (
                            <Button
                              size="sm"
                              variant="emerald"
                              onClick={() => {
                                setPayTargets([row]);
                                setPayDate(toISTDateString());
                                setPayMethod('CASH');
                                setPayNotes('');
                              }}
                            >
                              Mark Paid
                            </Button>
                          )}
                          {row.status === 'PAID' && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCorrectionTarget(row);
                                setCorrAmount('');
                                setCorrReason('');
                                setCorrMethod('CASH');
                              }}
                            >
                              Correction
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Salary History Tab */}
        <TabsContent value="history" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Recent Salary History (All Dates)</CardTitle>
              <CardDescription>Latest 100 calculated, approved, and paid daily salary snapshots.</CardDescription>
            </CardHeader>
            <CardContent>
              {historyRows.length === 0 ? (
                <p className="text-sm text-slate-500">No historical salary records yet.</p>
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Work Date</TableHead>
                          <TableHead>Employee</TableHead>
                          <TableHead>Method</TableHead>
                          <TableHead className="text-right">Service Value</TableHead>
                          <TableHead className="text-right">Payable</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Payment Details</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {historyRows.map((h) => (
                          <TableRow key={h.id}>
                            <TableCell className="whitespace-nowrap">{formatISTDate(h.work_date)}</TableCell>
                            <TableCell>
                              <Link
                                to={`/admin/staff/${h.staff_id}`}
                                className="font-semibold text-primary hover:underline"
                              >
                                {h.staff?.full_name || 'Staff'}
                              </Link>
                            </TableCell>
                            <TableCell className="text-xs">{SALARY_METHOD_LABELS[h.salary_method]}</TableCell>
                            <TableCell className="text-right">{formatINR(h.eligible_service_value)}</TableCell>
                            <TableCell className="text-right font-bold">
                              {formatINR(
                                h.status === 'PAID'
                                  ? (h.effective_settled_amount ?? h.final_payable_amount)
                                  : h.final_payable_amount,
                              )}
                              {Number(h.paid_correction_total ?? 0) !== 0 && (
                                <span className="block text-[10px] font-medium text-amber-700">
                                  Corr: {Number(h.paid_correction_total) > 0 ? '+' : ''}
                                  {formatINR(h.paid_correction_total)}
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  h.status === 'PAID'
                                    ? 'success'
                                    : h.status === 'APPROVED'
                                      ? 'default'
                                      : 'warning'
                                }
                              >
                                {h.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-slate-600">
                              {h.payment
                                ? `${formatPaymentMethod(h.payment.payment_method)} · ${formatISTDate(h.payment.payment_date)}`
                                : '—'}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  <div className="space-y-3 md:hidden">
                    {historyRows.map((h) => (
                      <div
                        key={h.id}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <Link
                              to={`/admin/staff/${h.staff_id}`}
                              className="font-semibold text-primary hover:underline text-sm"
                            >
                              {h.staff?.full_name || 'Staff'}
                            </Link>
                            <p className="text-xs text-slate-500">
                              {formatISTDate(h.work_date)} &middot; {SALARY_METHOD_LABELS[h.salary_method]}
                            </p>
                          </div>
                          <Badge
                            variant={
                              h.status === 'PAID'
                                ? 'success'
                                : h.status === 'APPROVED'
                                  ? 'default'
                                  : 'warning'
                            }
                          >
                            {h.status}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs">
                          <div>
                            <p className="text-slate-500">Service Value</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(h.eligible_service_value)}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Payable</p>
                            <p className="font-bold text-slate-900">
                              {formatINR(
                                h.status === 'PAID'
                                  ? (h.effective_settled_amount ?? h.final_payable_amount)
                                  : h.final_payable_amount,
                              )}
                            </p>
                          </div>
                        </div>
                        {Number(h.paid_correction_total ?? 0) !== 0 && (
                          <p className="text-[11px] font-medium text-amber-700">
                            Corr: {Number(h.paid_correction_total) > 0 ? '+' : ''}
                            {formatINR(h.paid_correction_total)}
                          </p>
                        )}
                        {h.payment && (
                          <p className="text-xs text-slate-600">
                            {formatPaymentMethod(h.payment.payment_method)} &middot;{' '}
                            {formatISTDate(h.payment.payment_date)}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Adjust Salary Dialog */}
      <Dialog open={Boolean(adjustTarget)} onOpenChange={(o) => !o && setAdjustTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Adjust Daily Salary</DialogTitle>
            <DialogDescription>
              {adjustTarget?.staff?.full_name} — {adjustTarget ? formatISTDate(adjustTarget.work_date) : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="adj-amount">
                Adjustment Amount (₹ — positive for bonus/custom pay, negative for deduction)
              </Label>
              <Input
                id="adj-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-reason">Mandatory Reason *</Label>
              <Textarea
                id="adj-reason"
                rows={2}
                placeholder="Reason for bonus, custom daily pay, or deduction..."
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-notes">Admin Notes (Optional)</Label>
              <Input id="adj-notes" value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveAdjustment} disabled={savingAdj}>
              {savingAdj && <Loader2 className="h-4 w-4 animate-spin" />}
              Save Adjustment
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pay Salaries Dialog */}
      <Dialog open={payTargets.length > 0 && !confirmBulkPayOpen} onOpenChange={(o) => !o && setPayTargets([])}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              Mark {payTargets.length > 1 ? `${payTargets.length} Salaries` : 'Salary'} as Paid
            </DialogTitle>
            <DialogDescription>
              Total Payout: <strong>{formatINR(payTotalAmount)}</strong>. Linked expense entry(s) under{' '}
              <em>Staff Salary</em> will be recorded automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="pay-method">Payment Method *</Label>
              <Select value={payMethod} onValueChange={(v) => setPayMethod(v as PaymentMethod)}>
                <SelectTrigger id="pay-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="CASH">Cash</SelectItem>
                  <SelectItem value="UPI">UPI</SelectItem>
                  <SelectItem value="CARD">Card</SelectItem>
                  <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                  <SelectItem value="OTHER">Other</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-date">Payment Date *</Label>
              <Input id="pay-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-notes">Payout Notes (Optional)</Label>
              <Input
                id="pay-notes"
                placeholder="UPI reference or payout remarks..."
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayTargets([])}>
              Cancel
            </Button>
            <Button
              variant="emerald"
              disabled={paying}
              onClick={() => {
                if (payTargets.length > 1) {
                  setConfirmBulkPayOpen(true);
                } else {
                  executePay();
                }
              }}
            >
              {paying && <Loader2 className="h-4 w-4 animate-spin" />}
              {payTargets.length > 1 ? `Review Bulk Pay (${payTargets.length})` : 'Confirm & Mark Paid'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Explicit Bulk Payout Confirmation AlertDialog */}
      <AlertDialog open={confirmBulkPayOpen} onOpenChange={setConfirmBulkPayOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm Bulk Salary Payout?</AlertDialogTitle>
            <AlertDialogDescription>
              You are about to mark <strong>{payTargets.length}</strong> staff salaries totaling{' '}
              <strong>{formatINR(payTotalAmount)}</strong> as Paid via{' '}
              <strong>{formatPaymentMethod(payMethod)}</strong> on{' '}
              <strong>{formatISTDate(payDate)}</strong>. Linked expense transactions will be posted to the ledger.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={paying}>Back</AlertDialogCancel>
            <AlertDialogAction
              disabled={paying}
              onClick={(e) => {
                e.preventDefault();
                executePay();
              }}
            >
              {paying ? 'Processing...' : 'Yes, Confirm Bulk Payout'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Paid Salary Correction Dialog */}
      <Dialog open={Boolean(correctionTarget)} onOpenChange={(o) => !o && setCorrectionTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Post-Payment Salary Correction</DialogTitle>
            <DialogDescription>
              {correctionTarget?.staff?.full_name} ({correctionTarget ? formatISTDate(correctionTarget.work_date) : ''}) — original paid record stays immutable; this records an audited correction.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            <div className="space-y-1">
              <Label htmlFor="corr-amount">
                Correction Amount (₹, + for extra payout / - for recovery)
              </Label>
              <Input
                id="corr-amount"
                type="number"
                inputMode="decimal"
                step="0.01"
                placeholder="e.g. 250 or -150"
                value={corrAmount}
                onChange={(e) => setCorrAmount(e.target.value)}
              />
            </div>
            {Number(corrAmount) > 0 && (
              <div className="space-y-1">
                <Label htmlFor="corr-method">Extra Payout Method</Label>
                <Select value={corrMethod} onValueChange={(v) => setCorrMethod(v as PaymentMethod)}>
                  <SelectTrigger id="corr-method">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CASH">Cash</SelectItem>
                    <SelectItem value="UPI">UPI</SelectItem>
                    <SelectItem value="CARD">Card</SelectItem>
                    <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                    <SelectItem value="OTHER">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="corr-reason">Mandatory Correction Reason *</Label>
              <Textarea
                id="corr-reason"
                rows={2}
                placeholder="Explain why a post-payment correction is needed..."
                value={corrReason}
                onChange={(e) => setCorrReason(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCorrectionTarget(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveCorrection} disabled={savingCorr}>
              {savingCorr && <Loader2 className="h-4 w-4 animate-spin" />}
              Record Correction
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk / Daily Recalculate Confirmation AlertDialog (moved outside Correction Dialog) */}
      <AlertDialog open={confirmRecalculateOpen} onOpenChange={setConfirmRecalculateOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Recalculate Salaries for {formatISTDate(workDate)}?</AlertDialogTitle>
            <AlertDialogDescription>
              Pending salaries are always recomputed from latest attendance and attributed transactions. Paid salaries are strictly locked and never changed.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={recalculateApproved}
              onChange={(e) => setRecalculateApproved(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary"
            />
            <span>
              <strong>Also recalculate Approved (unpaid) rows</strong> whose underlying transactions or attendance changed. Previous approved amounts are preserved for audit, and affected rows return to <strong>Pending</strong> for explicit Admin re-approval.
            </span>
          </label>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={calculating}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={calculating}
              onClick={(e) => {
                e.preventDefault();
                void executeCalculate(recalculateApproved);
              }}
            >
              {calculating ? 'Calculating...' : 'Recalculate Now'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Single-Row Controlled Recalculation Dialog */}
      <Dialog open={Boolean(rowRecalcTarget)} onOpenChange={(o) => !o && !recalculatingRow && setRowRecalcTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Recalculate &amp; Review Salary</DialogTitle>
            <DialogDescription>
              {rowRecalcTarget?.staff?.full_name} ({rowRecalcTarget ? formatISTDate(rowRecalcTarget.work_date) : ''}) — Current Amount:{' '}
              {formatINR(rowRecalcTarget?.final_payable_amount ?? 0)}. Recalculating updates the figures from latest transactions/attendance and sets status to <strong>Pending</strong> so you can review and approve.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="row-recalc-reason">Adjustment / Recalculation Reason</Label>
            <Textarea
              id="row-recalc-reason"
              rows={2}
              value={rowRecalcReason}
              onChange={(e) => setRowRecalcReason(e.target.value)}
              placeholder="e.g. Service bill updated after approval"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={recalculatingRow} onClick={() => setRowRecalcTarget(null)}>
              Cancel
            </Button>
            <Button disabled={recalculatingRow} onClick={handleConfirmRowRecalculate}>
              {recalculatingRow && <Loader2 className="h-4 w-4 animate-spin" />}
              Recalculate &amp; Move to Pending
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
