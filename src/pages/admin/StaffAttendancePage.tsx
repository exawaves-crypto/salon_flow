import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  LogIn,
  MapPin,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { triggerSessionWatchdog } from '@/services/authService';
import { listAttendanceRange } from '@/services/salaryService';
import { listStaffProfiles, toggleStaffLoginStatus } from '@/services/staffService';
import type { AttendanceStatus, StaffDailyAttendance, StaffProfile } from '@/types/database';
import {
  type DatePreset,
  formatISTDate,
  formatISTTime,
  formatWorkedMinutes,
  getPresetDateRange,
  toISTDateString,
} from '@/utils/format';

type AttendanceFilterStatus =
  | 'ALL'
  | 'PRESENT'
  | 'HALF_DAY'
  | 'ABSENT'
  | 'CURRENTLY_IN'
  | 'MISSED_CLOCKOUT'
  | 'NOT_CLOCKED_IN';

interface CombinedAttendanceRow {
  key: string;
  workDate: string;
  staff: StaffProfile;
  attendance: StaffDailyAttendance | null;
  hasClockedIn: boolean;
  hasClockedOut: boolean;
  isCurrentlyIn: boolean;
  isMissedClockout: boolean;
  derivedStatus: AttendanceStatus | 'UNMARKED';
}

const DATE_PRESETS: Array<{ key: DatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'thisWeek', label: 'This Week' },
  { key: 'thisMonth', label: 'This Month' },
  { key: 'custom', label: 'Custom Range' },
];

const PAGE_SIZE = 20;

export function StaffAttendancePage() {
  const todayIST = toISTDateString();
  const [preset, setPreset] = useState<DatePreset>('today');
  const [startDate, setStartDate] = useState(todayIST);
  const [endDate, setEndDate] = useState(todayIST);
  const [staffFilter, setStaffFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<AttendanceFilterStatus>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [records, setRecords] = useState<StaffDailyAttendance[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reactivatingId, setReactivatingId] = useState<string | null>(null);

  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);

  const loadAttendance = useCallback(async () => {
    if (!startDate || !endDate || startDate > endDate) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      await triggerSessionWatchdog();
      const [profiles, attRows] = await Promise.all([
        listStaffProfiles(),
        listAttendanceRange({ startDate, endDate, staffId: staffFilter }),
      ]);
      setStaffList(profiles);
      setRecords(attRows);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load staff attendance';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, staffFilter]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance]);

  useRefreshSignal(loadAttendance);

  const staffById = useMemo(() => {
    const map = new Map<string, StaffProfile>();
    staffList.forEach((s) => map.set(s.id, s));
    return map;
  }, [staffList]);

  const activeTeam = useMemo(
    () => staffList.filter((s) => s.employment_status === 'ACTIVE'),
    [staffList],
  );

  const isSingleDate = startDate === endDate;

  const combinedRows = useMemo<CombinedAttendanceRow[]>(() => {
    const recordMap = new Map<string, StaffDailyAttendance>();
    records.forEach((r) => {
      recordMap.set(`${r.staff_id}__${r.work_date}`, r);
    });

    const buildRow = (emp: StaffProfile, dateStr: string, att: StaffDailyAttendance | null): CombinedAttendanceRow => {
      const hasIn = Boolean(att?.clock_in_at);
      const hasOut = Boolean(att?.clock_out_at);
      const isAbandoned = att?.session_status === 'ABANDONED';
      const isCurrentlyIn = hasIn && !hasOut && !isAbandoned;
      const isMissedClockout =
        hasIn &&
        !hasOut &&
        (isAbandoned || Boolean(emp.login_account?.requires_admin_reactivation));

      return {
        key: `${emp.id}__${dateStr}`,
        workDate: dateStr,
        staff: emp,
        attendance: att,
        hasClockedIn: hasIn,
        hasClockedOut: hasOut,
        isCurrentlyIn,
        isMissedClockout,
        derivedStatus: att ? att.status : 'UNMARKED',
      };
    };

    if (isSingleDate) {
      const scopedStaff =
        staffFilter === 'ALL'
          ? activeTeam
          : staffList.filter((s) => s.id === staffFilter);

      const matchedKeys = new Set<string>();
      const list: CombinedAttendanceRow[] = scopedStaff.map((emp) => {
        const key = `${emp.id}__${startDate}`;
        matchedKeys.add(key);
        return buildRow(emp, startDate, recordMap.get(key) ?? null);
      });

      // Include any inactive staff who happened to have an attendance record on this date
      records.forEach((att) => {
        const key = `${att.staff_id}__${att.work_date}`;
        if (matchedKeys.has(key)) return;
        const emp = staffById.get(att.staff_id);
        if (emp) {
          list.push(buildRow(emp, att.work_date, att));
        }
      });

      return list;
    }

    return records
      .map((att) => {
        const emp = staffById.get(att.staff_id);
        if (!emp) return null;
        return buildRow(emp, att.work_date, att);
      })
      .filter((row): row is CombinedAttendanceRow => row !== null);
  }, [isSingleDate, records, activeTeam, staffList, staffFilter, startDate, staffById]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedRows.filter((row) => {
      if (statusFilter === 'PRESENT' && row.derivedStatus !== 'PRESENT') return false;
      if (statusFilter === 'HALF_DAY' && row.derivedStatus !== 'HALF_DAY') return false;
      if (statusFilter === 'ABSENT' && row.derivedStatus !== 'ABSENT') return false;
      if (statusFilter === 'CURRENTLY_IN' && !row.isCurrentlyIn) return false;
      if (statusFilter === 'MISSED_CLOCKOUT' && !row.isMissedClockout) return false;
      if (statusFilter === 'NOT_CLOCKED_IN' && row.hasClockedIn) return false;

      if (!q) return true;
      return (
        row.staff.full_name.toLowerCase().includes(q) ||
        row.staff.employee_code.toLowerCase().includes(q) ||
        row.staff.designation.toLowerCase().includes(q)
      );
    });
  }, [combinedRows, statusFilter, search]);

  const stats = useMemo(() => {
    const presentCount = combinedRows.filter((r) => r.derivedStatus === 'PRESENT').length;
    const currentlyInCount = combinedRows.filter((r) => r.isCurrentlyIn).length;
    const halfDayCount = combinedRows.filter((r) => r.derivedStatus === 'HALF_DAY').length;
    const missedOrAbsentCount = combinedRows.filter(
      (r) => r.derivedStatus === 'ABSENT' || !r.hasClockedIn || r.isMissedClockout,
    ).length;

    return {
      activeCount: activeTeam.length,
      presentCount,
      currentlyInCount,
      halfDayCount,
      missedOrAbsentCount,
    };
  }, [combinedRows, activeTeam.length]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredRows, safePage],
  );

  const handlePresetClick = (next: DatePreset) => {
    setPreset(next);
    setPage(1);
    if (next !== 'custom') {
      const range = getPresetDateRange(next);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  const handleReactivate = async (staff: StaffProfile) => {
    if (reactivatingId === staff.id) return;
    setReactivatingId(staff.id);
    try {
      await toggleStaffLoginStatus(staff.id, true);
      toast.success(`${staff.full_name} account reactivated.`);
      await loadAttendance();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reactivate account');
    } finally {
      setReactivatingId(null);
    }
  };

  const renderStatusBadge = (row: CombinedAttendanceRow) => {
    if (!row.attendance || !row.hasClockedIn) {
      return <Badge variant="secondary">Not Clocked In</Badge>;
    }
    if (row.derivedStatus === 'PRESENT') {
      return <Badge variant="success">Present</Badge>;
    }
    if (row.derivedStatus === 'HALF_DAY') {
      return <Badge variant="warning">Half Day</Badge>;
    }
    return <Badge variant="destructive">Absent</Badge>;
  };

  const renderShiftBadge = (row: CombinedAttendanceRow) => {
    if (row.staff.login_account?.requires_admin_reactivation) {
      return (
        <Badge variant="destructive" className="text-[10px]">
          <AlertTriangle className="h-3 w-3 mr-1" />
          Reactivation Needed
        </Badge>
      );
    }
    if (row.isMissedClockout) {
      return (
        <Badge variant="destructive" className="text-[10px]">
          <AlertTriangle className="h-3 w-3 mr-1" />
          Missed Clock-Out
        </Badge>
      );
    }
    if (row.isCurrentlyIn) {
      return (
        <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px]">
          Clocked In
        </Badge>
      );
    }
    if (row.hasClockedOut) {
      return (
        <Badge variant="outline" className="text-[10px] text-slate-600">
          Clocked Out
        </Badge>
      );
    }
    return <span className="text-[11px] text-slate-400">—</span>;
  };

  return (
    <div className="space-y-5">
      {/* Responsive Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary shrink-0" />
            Staff Attendance
          </h2>
          <p className="text-sm text-slate-500">
            Track daily GPS Clock-In / Clock-Out, live shift status, worked hours, and closing-time compliance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to="/admin/staff-salary">
              <Banknote className="h-3.5 w-3.5" />
              Daily Salary
            </Link>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/admin/settings">
              <Settings className="h-3.5 w-3.5" />
              Location &amp; Hours Rules
            </Link>
          </Button>
        </div>
      </div>

      {/* Responsive KPI Grid (2 cols on small phones -> 4 cols on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatCard
          title="Active Team"
          value={String(stats.activeCount)}
          subtitle="Stylists & Receptionists"
          icon={Users}
          tone="default"
        />
        <StatCard
          title="Present / Clocked In"
          value={String(stats.presentCount)}
          subtitle={`${stats.currentlyInCount} currently in branch`}
          icon={CheckCircle2}
          tone="emerald"
        />
        <StatCard
          title="Half Day"
          value={String(stats.halfDayCount)}
          subtitle="4h+ partial shifts"
          icon={Clock}
          tone="amber"
        />
        <StatCard
          title={isSingleDate ? 'Absent / Pending' : 'Absent / Missed Out'}
          value={String(stats.missedOrAbsentCount)}
          subtitle={isSingleDate ? 'Unmarked or missed out' : 'Needs attention'}
          icon={LogIn}
          tone={stats.missedOrAbsentCount > 0 ? 'rose' : 'default'}
        />
      </div>

      {/* Filters Card */}
      <Card>
        <CardContent className="p-4 space-y-3.5">
          {/* Date Presets */}
          <div className="flex flex-wrap items-center gap-1.5">
            {DATE_PRESETS.map((opt) => (
              <Button
                key={opt.key}
                type="button"
                size="sm"
                variant={preset === opt.key ? 'default' : 'outline'}
                onClick={() => handlePresetClick(opt.key)}
                className="h-9 sm:h-8 text-xs"
              >
                {opt.key === 'custom' && <Calendar className="h-3.5 w-3.5" />}
                {opt.label}
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            <div className="space-y-1 lg:col-span-2">
              <Label htmlFor="att-start-date" className="text-xs text-slate-600">
                From Date
              </Label>
              <Input
                id="att-start-date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setPreset('custom');
                  setStartDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1 lg:col-span-2">
              <Label htmlFor="att-end-date" className="text-xs text-slate-600">
                To Date
              </Label>
              <Input
                id="att-end-date"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setPreset('custom');
                  setEndDate(e.target.value);
                  setPage(1);
                }}
              />
            </div>

            <div className="space-y-1 lg:col-span-3">
              <Label htmlFor="att-staff-filter" className="text-xs text-slate-600">
                Staff Member
              </Label>
              <Select
                value={staffFilter}
                onValueChange={(v) => {
                  setStaffFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger id="att-staff-filter">
                  <SelectValue placeholder="All Team Members" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Team Members</SelectItem>
                  {staffList.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.full_name} ({s.employee_code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 lg:col-span-2">
              <Label htmlFor="att-status-filter" className="text-xs text-slate-600">
                Attendance Filter
              </Label>
              <Select
                value={statusFilter}
                onValueChange={(v) => {
                  setStatusFilter(v as AttendanceFilterStatus);
                  setPage(1);
                }}
              >
                <SelectTrigger id="att-status-filter">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  <SelectItem value="CURRENTLY_IN">Currently Clocked In</SelectItem>
                  <SelectItem value="PRESENT">Present</SelectItem>
                  <SelectItem value="HALF_DAY">Half Day</SelectItem>
                  <SelectItem value="ABSENT">Absent</SelectItem>
                  <SelectItem value="MISSED_CLOCKOUT">Missed Clock-Out</SelectItem>
                  {isSingleDate && <SelectItem value="NOT_CLOCKED_IN">Not Clocked In</SelectItem>}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1 sm:col-span-2 lg:col-span-3">
              <Label htmlFor="att-search" className="text-xs text-slate-600">
                Search Staff
              </Label>
              <div className="relative">
                <Search aria-hidden="true" className="h-4 w-4 text-slate-400 absolute left-3 top-3 sm:top-2.5" />
                <Input
                  id="att-search"
                  placeholder="Name, EMP ID, role..."
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="pl-9 pr-9"
                />
                {search && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearch('');
                      setPage(1);
                    }}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Attendance List / Table */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-base">
                Attendance Records ({filteredRows.length})
              </CardTitle>
              <CardDescription>
                {isSingleDate
                  ? `Showing daily team roster for ${formatISTDate(startDate)}`
                  : `${formatISTDate(startDate)} – ${formatISTDate(endDate)}`}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0 sm:px-6 sm:pb-6">
          {invalidDateRange ? (
            <div className="p-4 sm:p-0">
              <EmptyState
                title="Invalid date range"
                description="From Date cannot be after To Date."
              />
            </div>
          ) : loading ? (
            <div className="p-4 sm:p-0">
              <LoadingState label="Loading staff attendance..." />
            </div>
          ) : loadError ? (
            <div className="p-4 sm:p-0">
              <ErrorState
                title="Unable to load attendance"
                description={loadError}
                onRetry={loadAttendance}
              />
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="p-4 sm:p-0">
              <EmptyState
                icon={Clock}
                title="No attendance records found"
                description="Adjust your date range, staff filter, or status filter above."
              />
            </div>
          ) : (
            <>
              {/* Mobile & Tablet Card Grid (< xl: 320px - 1279px) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 sm:p-0 xl:hidden">
                {pagedRows.map((row) => {
                  const att = row.attendance;
                  const distIn = att?.clock_in_distance_m;
                  const distOut = att?.clock_out_distance_m;
                  return (
                    <div
                      key={row.key}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            to={`/admin/staff/${row.staff.id}`}
                            className="font-semibold text-sm text-primary hover:underline block truncate"
                          >
                            {row.staff.full_name}
                          </Link>
                          <p className="text-xs text-slate-500">
                            <span className="font-mono">{row.staff.employee_code}</span> &middot;{' '}
                            {row.staff.designation}
                            {!isSingleDate ? ` · ${formatISTDate(row.workDate)}` : ''}
                          </p>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {renderStatusBadge(row)}
                          {renderShiftBadge(row)}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5 rounded-lg bg-slate-50 p-2.5 text-xs">
                        <div>
                          <p className="text-slate-500">Clock In</p>
                          <p className="font-semibold text-slate-900">
                            {row.hasClockedIn ? formatISTTime(att?.clock_in_at) : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Clock Out</p>
                          <p className="font-semibold text-slate-900">
                            {row.hasClockedOut ? formatISTTime(att?.clock_out_at) : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Worked Hours</p>
                          <p className="font-semibold text-slate-900">
                            {row.hasClockedOut
                              ? formatWorkedMinutes(att?.worked_minutes)
                              : row.isCurrentlyIn
                                ? 'In Progress'
                                : '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">GPS Check</p>
                          <p className="font-medium text-slate-700 inline-flex items-center gap-1">
                            {distIn !== null && distIn !== undefined ? (
                              <>
                                <MapPin className="h-3 w-3 text-emerald-600 shrink-0" />
                                {Math.round(distIn)}m
                                {distOut !== null && distOut !== undefined
                                  ? ` / ${Math.round(distOut)}m`
                                  : ''}
                              </>
                            ) : (
                              '—'
                            )}
                          </p>
                        </div>
                      </div>

                      {row.staff.login_account?.requires_admin_reactivation && (
                        <Button
                          size="sm"
                          variant="emerald"
                          className="w-full"
                          disabled={reactivatingId === row.staff.id}
                          onClick={() => handleReactivate(row.staff)}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {reactivatingId === row.staff.id ? 'Reactivating...' : 'Reactivate Login'}
                        </Button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Data Table (>= xl: 1280px+) */}
              <div className="hidden xl:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {!isSingleDate && <TableHead>Date</TableHead>}
                      <TableHead>Employee</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Clock In (IST)</TableHead>
                      <TableHead>Clock Out (IST)</TableHead>
                      <TableHead>Worked</TableHead>
                      <TableHead>GPS Distance</TableHead>
                      <TableHead>Attendance</TableHead>
                      <TableHead>Shift / Account</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedRows.map((row) => {
                      const att = row.attendance;
                      const distIn = att?.clock_in_distance_m;
                      const distOut = att?.clock_out_distance_m;
                      return (
                        <TableRow key={row.key}>
                          {!isSingleDate && (
                            <TableCell className="whitespace-nowrap text-xs text-slate-600">
                              {formatISTDate(row.workDate)}
                            </TableCell>
                          )}
                          <TableCell>
                            <Link
                              to={`/admin/staff/${row.staff.id}`}
                              className="font-semibold text-primary hover:underline block"
                            >
                              {row.staff.full_name}
                            </Link>
                            <span className="font-mono text-xs text-slate-500">
                              {row.staff.employee_code}
                            </span>
                          </TableCell>
                          <TableCell className="text-xs text-slate-700">
                            {row.staff.designation}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs font-medium text-slate-900">
                            {row.hasClockedIn ? formatISTTime(att?.clock_in_at) : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs font-medium text-slate-900">
                            {row.hasClockedOut ? formatISTTime(att?.clock_out_at) : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-slate-700">
                            {row.hasClockedOut
                              ? formatWorkedMinutes(att?.worked_minutes)
                              : row.isCurrentlyIn
                                ? 'In Progress'
                                : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-slate-600">
                            {distIn !== null && distIn !== undefined
                              ? `In: ${Math.round(distIn)}m${
                                  distOut !== null && distOut !== undefined
                                    ? ` · Out: ${Math.round(distOut)}m`
                                    : ''
                                }`
                              : '—'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {renderStatusBadge(row)}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {renderShiftBadge(row)}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {row.staff.login_account?.requires_admin_reactivation && (
                                <Button
                                  size="sm"
                                  variant="emerald"
                                  disabled={reactivatingId === row.staff.id}
                                  onClick={() => handleReactivate(row.staff)}
                                >
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  Reactivate
                                </Button>
                              )}
                              <Button size="sm" variant="outline" asChild>
                                <Link to={`/admin/staff/${row.staff.id}`}>Profile</Link>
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
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                  <span>
                    Page {safePage} of {totalPages} ({filteredRows.length} entries)
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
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
    </div>
  );
}
