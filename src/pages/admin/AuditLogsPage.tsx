import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  History,
  Lock,
  LogIn,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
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
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import {
  type AuditActivityStats,
  getAuditActivityStats,
  listAuditLogs,
  listAuditLogsForExport,
} from '@/services/auditService';
import { listCategories } from '@/services/categoryService';
import { exportAuditLogs } from '@/services/exportService';
import { listAllStaff } from '@/services/receptionistService';
import { listStaffProfiles } from '@/services/staffService';
import type { AuditLog, Category, Profile, StaffProfile } from '@/types/database';
import {
  buildAuditSummary,
  computeAuditDiff,
  getAuditActionMeta,
} from '@/utils/auditFormatter';
import { formatISTDateTime, getPresetDateRange, toISTDateString } from '@/utils/format';

const PAGE_SIZE = 20;

export function AuditLogsPage() {
  const { salonSettings } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<AuditActivityStats>({
    total: 0,
    sensitive: 0,
    editsAndApprovals: 0,
    logins: 0,
  });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const [staff, setStaff] = useState<Profile[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<StaffProfile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [actionFilter, setActionFilter] = useState('ALL');
  const [entityFilter, setEntityFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [editsOnly, setEditsOnly] = useState(false);
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'last7' | 'thisMonth' | 'custom'>(
    'all',
  );
  const [page, setPage] = useState(1);

  // Modal state
  const [inspectLog, setInspectLog] = useState<AuditLog | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    categories.forEach((c) => map.set(c.id, c.name));
    return map;
  }, [categories]);

  const staffMap = useMemo(() => {
    const map = new Map<string, string>();
    staffDirectory.forEach((s) => map.set(s.id, `${s.full_name} (${s.employee_code})`));
    return map;
  }, [staffDirectory]);

  useEffect(() => {
    listAllStaff().then(setStaff).catch(() => { });
    listStaffProfiles().then(setStaffDirectory).catch(() => { });
    listCategories(undefined, true).then(setCategories).catch(() => { });
  }, []);

  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);

  const requestSeqRef = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    if (invalidDateRange) return;
    try {
      const summaryStats = await getAuditActivityStats({
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        userId: userFilter,
      });
      setStats(summaryStats);
    } catch {
      // Non-fatal stats refresh
    }
  }, [invalidDateRange, startDate, endDate, userFilter]);

  const loadLogs = useCallback(async () => {
    if (invalidDateRange) return;
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await listAuditLogs({
        action: actionFilter,
        entityType: entityFilter,
        userId: userFilter,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        sensitiveOnly,
        editsOnly,
        search: debouncedSearch,
        page,
        pageSize: PAGE_SIZE,
        categoryMap,
        staffMap,
      });
      if (requestSeqRef.current !== seq) return;
      setLogs(res.rows);
      setTotal(res.total);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : 'Failed to load audit logs';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [
    invalidDateRange,
    actionFilter,
    entityFilter,
    userFilter,
    startDate,
    endDate,
    sensitiveOnly,
    editsOnly,
    debouncedSearch,
    page,
    categoryMap,
    staffMap,
  ]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const refreshAuditPage = useCallback(async () => {
    await Promise.all([loadStats(), loadLogs()]);
  }, [loadStats, loadLogs]);

  useRefreshSignal(refreshAuditPage);

  const applyDatePreset = (preset: 'all' | 'today' | 'last7' | 'thisMonth') => {
    setDatePreset(preset);
    setPage(1);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    } else {
      const range = getPresetDateRange(preset);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  const resetFilters = () => {
    setSearch('');
    setActionFilter('ALL');
    setEntityFilter('ALL');
    setUserFilter('ALL');
    setStartDate('');
    setEndDate('');
    setSensitiveOnly(false);
    setEditsOnly(false);
    setDatePreset('all');
    setPage(1);
  };

  const handleExport = async (format: 'csv' | 'pdf') => {
    if (invalidDateRange) return;
    setExporting(true);
    try {
      const exportRows = await listAuditLogsForExport({
        action: actionFilter,
        entityType: entityFilter,
        userId: userFilter,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        sensitiveOnly,
        editsOnly,
        search,
        categoryMap,
        staffMap,
      });
      if (exportRows.length === 0) {
        toast.info('No audit events match current filters.');
        return;
      }
      await exportAuditLogs(format, exportRows, categoryMap, {
        salon: salonSettings,
        title: 'Immutable Audit Trail Report',
        dateRangeLabel:
          startDate || endDate
            ? `${startDate || 'Start'} to ${endDate || 'Present'}`
            : 'All Dates',
        fileNameBase: `salonflow-audit-logs-${toISTDateString()}`,
      });
      if (exportRows.length >= 2000) {
        toast.warning(
          'Export capped at 2,000 rows. Narrow your date range or filters to export older events.',
        );
      } else {
        toast.success(`Exported ${exportRows.length} audit events as ${format.toUpperCase()}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const openInspector = (log: AuditLog) => {
    setInspectLog(log);
    setShowRawJson(false);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const inspectMeta = inspectLog ? getAuditActionMeta(inspectLog.action) : null;
  const inspectInfo = inspectLog ? buildAuditSummary(inspectLog, categoryMap, staffMap) : null;
  const inspectDiffs = inspectLog
    ? computeAuditDiff(inspectLog.old_values, inspectLog.new_values, categoryMap, staffMap)
    : [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            Immutable Audit Logs
          </h2>
          <p className="text-sm text-slate-500">
            Human-readable, tamper-proof activity trail with field-level change diffs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="gap-1.5 border-slate-300 text-slate-700 py-1 px-3">
            <Lock className="h-3.5 w-3.5" /> Read-Only Append Ledger
          </Badge>
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => handleExport('csv')}
          >
            <Download className="h-4 w-4" /> CSV
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={exporting}
            onClick={() => handleExport('pdf')}
          >
            <FileText className="h-4 w-4" /> PDF
          </Button>
        </div>
      </div>

      {/* Interactive Activity KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Total Events"
          value={String(stats.total)}
          subtitle="Click to view all"
          icon={Activity}
          tone="default"
          active={!sensitiveOnly && !editsOnly && actionFilter === 'ALL'}
          onClick={() => {
            setSensitiveOnly(false);
            setEditsOnly(false);
            setActionFilter('ALL');
            setPage(1);
          }}
        />
        <StatCard
          title="Sensitive Events"
          value={String(stats.sensitive)}
          subtitle="Deletes, flags, rejections, bans"
          icon={ShieldAlert}
          tone={stats.sensitive > 0 ? 'rose' : 'default'}
          active={sensitiveOnly}
          onClick={() => {
            setActionFilter('ALL');
            setEditsOnly(false);
            setSensitiveOnly((prev) => !prev);
            setPage(1);
          }}
        />
        <StatCard
          title="Edits & Approvals"
          value={String(stats.editsAndApprovals)}
          subtitle="Changes, reviews & settings"
          icon={History}
          tone="amber"
          active={editsOnly}
          onClick={() => {
            setActionFilter('ALL');
            setSensitiveOnly(false);
            setEditsOnly((prev) => !prev);
            setPage(1);
          }}
        />
        <StatCard
          title="Staff Logins"
          value={String(stats.logins)}
          subtitle="Authentication sessions"
          icon={LogIn}
          tone="indigo"
          active={actionFilter === 'LOGIN'}
          onClick={() => {
            setSensitiveOnly(false);
            setEditsOnly(false);
            setActionFilter((prev) => (prev === 'LOGIN' ? 'ALL' : 'LOGIN'));
            setPage(1);
          }}
        />
      </div>

      {/* Quick Presets & Clean 12-Column Filter Layout */}
      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'all', label: 'All Time' },
                  { key: 'today', label: 'Today' },
                  { key: 'last7', label: 'Last 7 Days' },
                  { key: 'thisMonth', label: 'This Month' },
                ] as const
              ).map((p) => (
                <Button
                  key={p.key}
                  size="sm"
                  variant={datePreset === p.key ? 'default' : 'outline'}
                  onClick={() => applyDatePreset(p.key)}
                >
                  {p.label}
                </Button>
              ))}
              <Button
                size="sm"
                variant={sensitiveOnly ? 'destructive' : 'outline'}
                onClick={() => {
                  setActionFilter('ALL');
                  setEditsOnly(false);
                  setSensitiveOnly((v) => !v);
                  setPage(1);
                }}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Sensitive Only
              </Button>
            </div>

            <Button size="sm" variant="ghost" onClick={resetFilters}>
              Reset Filters
            </Button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            <div className="space-y-1 sm:col-span-2 lg:col-span-4">
              <Label htmlFor="audit-search" className="text-xs text-slate-600">
                Keyword Search
              </Label>
              <div className="relative">
                <Search aria-hidden="true" className="absolute left-3 top-3.5 sm:top-2.5 h-4 w-4 text-slate-500" />
                <Input
                  id="audit-search"
                  placeholder="Transaction #, customer, staff, reason..."
                  className="pl-9 pr-9"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setPage(1);
                    }}
                    aria-label="Clear audit search"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-1 lg:col-span-3">
              <Label htmlFor="audit-action" className="text-xs text-slate-600">
                Action
              </Label>
              <Select
                value={actionFilter}
                onValueChange={(v) => {
                  setActionFilter(v);
                  if (v !== 'ALL') {
                    setSensitiveOnly(false);
                    setEditsOnly(false);
                  }
                  setPage(1);
                }}
              >
                <SelectTrigger id="audit-action">
                  <SelectValue placeholder="All Actions" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Actions</SelectItem>
                  <SelectItem value="LOGIN">Login</SelectItem>
                  <SelectItem value="LOGOUT">Logout</SelectItem>
                  <SelectItem value="INCOME_CREATED">Income Added</SelectItem>
                  <SelectItem value="EXPENSE_CREATED">Expense Added</SelectItem>
                  <SelectItem value="TRANSACTION_UPDATED">Transaction Edited</SelectItem>
                  <SelectItem value="TRANSACTION_EDITED_BY_APPROVAL">Edited via Approval</SelectItem>
                  <SelectItem value="TRANSACTION_SOFT_DELETED">Soft Deleted</SelectItem>
                  <SelectItem value="TRANSACTION_DELETED_BY_APPROVAL">Deleted via Approval</SelectItem>
                  <SelectItem value="APPROVAL_REQUEST_CREATED">Request Submitted</SelectItem>
                  <SelectItem value="APPROVAL_REQUEST_APPROVED">Request Approved</SelectItem>
                  <SelectItem value="APPROVAL_REQUEST_REJECTED">Request Rejected</SelectItem>
                  <SelectItem value="CASH_CLOSING_SUBMITTED">Cash Closing Submitted</SelectItem>
                  <SelectItem value="CASH_CLOSING_APPROVED">Cash Closing Approved</SelectItem>
                  <SelectItem value="CASH_CLOSING_FLAGGED">Cash Closing Flagged</SelectItem>
                  <SelectItem value="CASH_CLOSING_CORRECTION_AUTHORIZED">
                    Cash Correction Unlocked
                  </SelectItem>
                  <SelectItem value="USER_CREATED">Staff Created</SelectItem>
                  <SelectItem value="USER_ACTIVATED">Account Activated</SelectItem>
                  <SelectItem value="USER_REACTIVATED">Admin Reactivated</SelectItem>
                  <SelectItem value="USER_DEACTIVATED">Account Deactivated</SelectItem>
                  <SelectItem value="MISSED_CLOCKOUT_DEACTIVATED">
                    Missed Clock-Out Deactivated
                  </SelectItem>
                  <SelectItem value="SESSION_ABANDONED_DEACTIVATED">
                    Abandoned Auto-Deactivated
                  </SelectItem>
                  <SelectItem value="USER_UPDATED">Staff Updated</SelectItem>
                  <SelectItem value="USER_EMAIL_CHANGED">Email Changed (Admin)</SelectItem>
                  <SelectItem value="OWN_EMAIL_CHANGED">Own Email Changed</SelectItem>
                  <SelectItem value="USER_PASSWORD_RESET">Password Reset (Admin)</SelectItem>
                  <SelectItem value="OWN_PASSWORD_CHANGED">Own Password Changed</SelectItem>
                  <SelectItem value="COUPON_CREATED">Coupon Created</SelectItem>
                  <SelectItem value="COUPON_UPDATED">Coupon Updated</SelectItem>
                  <SelectItem value="COUPON_TOGGLED">Coupon Status Changed</SelectItem>
                  <SelectItem value="COUPON_DELETED">Coupon Deleted</SelectItem>
                  <SelectItem value="CUSTOMER_UPDATED">Customer Updated</SelectItem>
                  <SelectItem value="CUSTOMER_MERGED">Customer Merged</SelectItem>
                  <SelectItem value="CATEGORY_CREATED">Category Added</SelectItem>
                  <SelectItem value="CATEGORY_UPDATED">Category Updated</SelectItem>
                  <SelectItem value="SETTINGS_UPDATED">Settings Updated</SelectItem>
                  <SelectItem value="STAFF_CREATED">Staff Added</SelectItem>
                  <SelectItem value="STAFF_UPDATED">Staff Edited</SelectItem>
                  <SelectItem value="STAFF_ACTIVATED">Staff Activated</SelectItem>
                  <SelectItem value="STAFF_DEACTIVATED">Staff Deactivated</SelectItem>
                  <SelectItem value="STAFF_LOGIN_CREATED">Staff Login Created</SelectItem>
                  <SelectItem value="STAFF_CLOCK_IN">Staff Clock In</SelectItem>
                  <SelectItem value="STAFF_CLOCK_OUT">Staff Clock Out</SelectItem>
                  <SelectItem value="STAFF_SALARY_SETTING_SAVED">Salary Rule Saved</SelectItem>
                  <SelectItem value="STAFF_SALARY_ADJUSTED">Salary Adjusted</SelectItem>
                  <SelectItem value="STAFF_SALARY_RECALCULATED">Salary Recalculated</SelectItem>
                  <SelectItem value="STAFF_SALARY_APPROVED">Salary Approved</SelectItem>
                  <SelectItem value="STAFF_SALARY_PAID">Salary Paid</SelectItem>
                  <SelectItem value="STAFF_PAID_SALARY_CORRECTION">Paid Salary Correction</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 lg:col-span-2">
              <Label className="text-xs text-slate-500">Entity</Label>
              <Select
                value={entityFilter}
                onValueChange={(v) => {
                  setEntityFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="All Entities" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Entities</SelectItem>
                  <SelectItem value="AUTH">Auth</SelectItem>
                  <SelectItem value="TRANSACTION">Transaction</SelectItem>
                  <SelectItem value="APPROVAL_REQUEST">Approval Request</SelectItem>
                  <SelectItem value="CASH_CLOSING">Cash Closing</SelectItem>
                  <SelectItem value="CASH_CLOSING_CORRECTION">Closing Correction</SelectItem>
                  <SelectItem value="PROFILE">User Account</SelectItem>
                  <SelectItem value="STAFF_PROFILE">Salon Staff</SelectItem>
                  <SelectItem value="STAFF_ATTENDANCE">Staff Attendance</SelectItem>
                  <SelectItem value="STAFF_SALARY_SETTING">Salary Config</SelectItem>
                  <SelectItem value="STAFF_DAILY_SALARY">Daily Salary</SelectItem>
                  <SelectItem value="STAFF_SALARY_PAYMENT">Salary Payout</SelectItem>
                  <SelectItem value="STAFF_SALARY_ADJUSTMENT">Salary Correction</SelectItem>
                  <SelectItem value="CUSTOMER">Customer</SelectItem>
                  <SelectItem value="DISCOUNT_COUPON">Discount Coupon</SelectItem>
                  <SelectItem value="CATEGORY">Category</SelectItem>
                  <SelectItem value="SALON_SETTINGS">Salon Settings</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 lg:col-span-3">
              <Label className="text-xs text-slate-500">Staff Member</Label>
              <Select
                value={userFilter}
                onValueChange={(v) => {
                  setUserFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="All Staff" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Staff</SelectItem>
                  {staff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.full_name} ({s.role})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 lg:col-span-3">
              <Label htmlFor="audit-start-date" className="text-xs text-slate-500">
                From Date (IST)
              </Label>
              <Input
                id="audit-start-date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setStartDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1 lg:col-span-3">
              <Label htmlFor="audit-end-date" className="text-xs text-slate-500">
                To Date (IST)
              </Label>
              <Input
                id="audit-end-date"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setDatePreset('custom');
                  setEndDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Audit List / Table */}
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
            <LoadingState label="Loading audit trail..." />
          ) : loadError ? (
            <div className="p-6">
              <ErrorState
                title="Failed to load audit logs"
                description={loadError}
                onRetry={loadLogs}
              />
            </div>
          ) : logs.length === 0 ? (
            <div className="p-6">
              <EmptyState title="No audit events match current filters" />
            </div>
          ) : (
            <>
              {/* Mobile Card View (< md) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {logs.map((log) => {
                  const meta = getAuditActionMeta(log.action);
                  const info = buildAuditSummary(log, categoryMap, staffMap);
                  return (
                    <button
                      key={log.id}
                      type="button"
                      onClick={() => openInspector(log)}
                      className={`w-full text-left p-4 space-y-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${meta.isSensitive ? 'bg-rose-50/40 hover:bg-rose-50/70' : 'hover:bg-slate-50'
                        }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={meta.tone}>{meta.label}</Badge>
                          <span className="font-mono text-xs font-semibold text-slate-800">
                            {info.targetLabel}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-600 whitespace-nowrap">
                          {formatISTDateTime(log.created_at)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800">{info.summary}</p>
                      {(info.customerLabel || info.staffLabel) && (
                        <div className="flex flex-wrap gap-1.5 text-[11px]">
                          {info.customerLabel && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              Customer: {info.customerLabel}
                            </span>
                          )}
                          {info.staffLabel && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-900 font-medium">
                              Staff: {info.staffLabel}
                            </span>
                          )}
                        </div>
                      )}
                      {info.reason && (
                        <p className="text-xs text-slate-600">Reason: {info.reason}</p>
                      )}
                      <div className="flex items-center justify-between pt-1 text-xs text-slate-600">
                        <span>
                          {log.actor?.full_name || log.user_id?.slice(0, 8) || 'System'} (
                          {log.user_role || 'SYSTEM'})
                        </span>
                        <span className="inline-flex items-center gap-1 font-medium text-[#7C5306]">
                          <Eye className="h-3.5 w-3.5" /> Inspect
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Desktop Table View (>= md) */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Timestamp (IST)</TableHead>
                      <TableHead>Actor</TableHead>
                      <TableHead>Action</TableHead>
                      <TableHead>Target</TableHead>
                      <TableHead>What Changed</TableHead>
                      <TableHead className="text-right">Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((log) => {
                      const meta = getAuditActionMeta(log.action);
                      const info = buildAuditSummary(log, categoryMap, staffMap);
                      return (
                        <TableRow
                          key={log.id}
                          onClick={() => openInspector(log)}
                          className={`cursor-pointer ${meta.isSensitive ? 'bg-rose-50/35 hover:bg-rose-50/60' : ''
                            }`}
                        >
                          <TableCell className="whitespace-nowrap text-xs text-slate-600">
                            {formatISTDateTime(log.created_at)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <div className="font-medium text-slate-900 text-sm">
                              {log.actor?.full_name || log.user_id?.slice(0, 8) || 'System'}
                            </div>
                            <span className="text-[11px] text-slate-500">
                              {log.user_role || 'SYSTEM'}
                            </span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge variant={meta.tone}>{meta.label}</Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap font-mono text-xs font-semibold text-slate-800">
                            {info.targetLabel}
                          </TableCell>
                          <TableCell className="min-w-[220px] max-w-[400px]">
                            <p className="text-sm text-slate-700 line-clamp-2">{info.summary}</p>
                            {(info.customerLabel || info.staffLabel || info.serviceLabel) && (
                              <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                                {info.customerLabel && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                                    Customer: {info.customerLabel}
                                  </span>
                                )}
                                {info.staffLabel && (
                                  <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-900 font-medium">
                                    Staff: {info.staffLabel}
                                  </span>
                                )}
                              </div>
                            )}
                            {info.reason && (
                              <p className="text-xs text-slate-500 truncate mt-0.5">
                                Reason: {info.reason}
                              </p>
                            )}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                openInspector(log);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" /> Inspect
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                <span>
                  Page {page} of {totalPages} ({total} matching events)
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* Field-Diff & Forensic Inspector Modal */}
      <Dialog open={Boolean(inspectLog)} onOpenChange={(o) => !o && setInspectLog(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2 pr-6">
              {inspectMeta && <Badge variant={inspectMeta.tone}>{inspectMeta.label}</Badge>}
              <span className="font-mono text-sm text-slate-700 break-all">
                {inspectInfo?.targetLabel}
              </span>
            </DialogTitle>
            <DialogDescription>
              {formatISTDateTime(inspectLog?.created_at)} &middot; Actor:{' '}
              <strong>{inspectLog?.actor?.full_name || inspectLog?.user_id || 'System'}</strong> (
              {inspectLog?.user_role || 'SYSTEM'})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 min-w-0">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm space-y-1.5">
              <p className="font-medium text-slate-900 break-words">{inspectInfo?.summary}</p>
              {(inspectInfo?.customerLabel || inspectInfo?.staffLabel || inspectInfo?.serviceLabel) && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs">
                  {inspectInfo.customerLabel && (
                    <div className="rounded border border-slate-200 bg-white px-2 py-1">
                      <span className="text-slate-500 block">Customer</span>
                      <span className="font-medium text-slate-900">{inspectInfo.customerLabel}</span>
                    </div>
                  )}
                  {inspectInfo.staffLabel && (
                    <div className="rounded border border-slate-200 bg-white px-2 py-1">
                      <span className="text-slate-500 block">Assigned Staff</span>
                      <span className="font-medium text-slate-900">{inspectInfo.staffLabel}</span>
                    </div>
                  )}
                  {inspectInfo.serviceLabel && (
                    <div className="rounded border border-slate-200 bg-white px-2 py-1">
                      <span className="text-slate-500 block">Service</span>
                      <span className="font-medium text-slate-900">{inspectInfo.serviceLabel}</span>
                    </div>
                  )}
                </div>
              )}
              {inspectInfo?.reason && (
                <p className="text-xs text-slate-600 break-words">
                  <strong>Reason / Note:</strong> {inspectInfo.reason}
                </p>
              )}
              {inspectLog?.entity_id && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-600">
                  <span className="font-mono break-all">
                    {inspectLog.entity_type} ID: {inspectLog.entity_id}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(inspectLog.entity_id || '');
                      toast.success('Copied entity ID');
                    }}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded px-2 text-xs font-medium text-[#7C5306] hover:bg-[#FCF8EC] hover:underline shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </button>
                </div>
              )}
            </div>

            {inspectDiffs.length > 0 && (
              <>
                {/* Mobile Field-Diff Cards (< md) */}
                <div className="space-y-2 md:hidden">
                  {inspectDiffs.map((row) => (
                    <div key={row.field} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                      <p className="font-semibold text-slate-900">{row.label}</p>
                      {inspectLog?.old_values && (
                        <div className="rounded bg-rose-50/70 px-2 py-1 text-rose-800 break-words">
                          <span className="font-medium">Before:</span> {row.before}
                        </div>
                      )}
                      {inspectLog?.new_values && (
                        <div className="rounded bg-emerald-50/80 px-2 py-1 text-emerald-900 font-medium break-words">
                          <span className="font-semibold">After:</span> {row.after}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Diff Table (>= md) */}
                <div className="hidden md:block rounded-lg border border-slate-200 overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Field</TableHead>
                        {inspectLog?.old_values && <TableHead>Before</TableHead>}
                        {inspectLog?.new_values && <TableHead>After</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {inspectDiffs.map((row) => (
                        <TableRow key={row.field}>
                          <TableCell className="font-medium text-xs text-slate-700 whitespace-nowrap">
                            {row.label}
                          </TableCell>
                          {inspectLog?.old_values && (
                            <TableCell
                              className={`text-xs break-words ${inspectLog.new_values && row.changed
                                  ? 'text-rose-800 bg-rose-50/70'
                                  : 'text-slate-700'
                                }`}
                            >
                              {row.before}
                            </TableCell>
                          )}
                          {inspectLog?.new_values && (
                            <TableCell
                              className={`text-xs break-words ${inspectLog.old_values && row.changed
                                  ? 'text-emerald-900 bg-emerald-50/70 font-semibold'
                                  : 'text-slate-800 font-medium'
                                }`}
                            >
                              {row.after}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}

            <div className="min-w-0">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-xs text-slate-600"
                onClick={() => setShowRawJson((v) => !v)}
              >
                <Code2 className="h-3.5 w-3.5" />
                {showRawJson ? 'Hide Raw JSON' : 'Show Raw JSON'}
              </Button>

              {showRawJson && (
                <div className="mt-2 space-y-3 text-xs min-w-0">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="font-semibold text-slate-700">Previous Values</p>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(JSON.stringify(inspectLog?.old_values ?? null, null, 2));
                          toast.success('Copied previous JSON');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7C5306] hover:underline"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                    </div>
                    <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                      {JSON.stringify(inspectLog?.old_values ?? null, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <p className="font-semibold text-slate-700">New Values</p>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(JSON.stringify(inspectLog?.new_values ?? null, null, 2));
                          toast.success('Copied new JSON');
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7C5306] hover:underline"
                      >
                        <Copy className="h-3 w-3" /> Copy
                      </button>
                    </div>
                    <pre className="rounded-lg bg-slate-900 text-slate-100 p-3 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                      {JSON.stringify(inspectLog?.new_values ?? null, null, 2)}
                    </pre>
                  </div>
                  {inspectLog?.metadata && (
                    <div>
                      <p className="font-semibold text-slate-700 mb-1">Metadata</p>
                      <pre className="rounded-lg bg-slate-100 text-slate-800 p-3 overflow-x-auto whitespace-pre-wrap break-words max-h-48">
                        {JSON.stringify(inspectLog.metadata, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setInspectLog(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
