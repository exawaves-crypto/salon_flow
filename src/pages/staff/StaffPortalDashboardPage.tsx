import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  History,
  IndianRupee,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  MapPin,
  RefreshCw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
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
import { supabase } from '@/lib/supabase';
import { changeOwnPassword } from '@/services/authService';
import {
  getMyStaffPortalSummary,
  staffClockIn,
  staffClockOut,
} from '@/services/salaryService';
import type { StaffPortalSummary } from '@/types/database';
import {
  type BrowserGpsReading,
  calculateDistanceMeters,
  formatINR,
  formatISTDate,
  formatISTTime,
  formatPaymentMethod,
  formatWorkedMinutes,
  requestBrowserLocation,
} from '@/utils/format';

const MAX_GPS_AGE_MS = 2 * 60 * 1000;

export function evaluateClockInShopHours(
  openingTime?: string | null,
  closingTime?: string | null,
  referenceDate: Date = new Date(),
): { allowed: boolean; message: string | null } {
  if (!openingTime || !closingTime) {
    return { allowed: true, message: null };
  }
  const openParts = openingTime.split(':').map(Number);
  const closeParts = closingTime.split(':').map(Number);
  if (openParts.length < 2 || closeParts.length < 2) {
    return { allowed: true, message: null };
  }

  const openSecs = openParts[0] * 3600 + openParts[1] * 60 + (openParts[2] || 0);
  const closeSecs = closeParts[0] * 3600 + closeParts[1] * 60 + (closeParts[2] || 0);

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(referenceDate);

  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const s = Number(parts.find((p) => p.type === 'second')?.value ?? '0');
  const nowSecs = h * 3600 + m * 60 + s;

  const fmtTime = (hh: number, mm: number) => {
    const period = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${String(h12).padStart(2, '0')}:${String(mm).padStart(2, '0')} ${period}`;
  };

  if (nowSecs < openSecs) {
    return {
      allowed: false,
      message: `Clock-In opens at ${fmtTime(openParts[0], openParts[1])} IST (before shop opening time).`,
    };
  }
  if (nowSecs >= closeSecs) {
    return {
      allowed: false,
      message: `Clock-In is closed after shop closing time (${fmtTime(closeParts[0], closeParts[1])} IST).`,
    };
  }
  return { allowed: true, message: null };
}

export function StaffPortalDashboardPage({
  defaultTab = 'overview',
}: {
  defaultTab?: 'overview' | 'history';
} = {}) {
  const [activeTab, setActiveTab] = useState<'overview' | 'history'>(defaultTab);
  const [summary, setSummary] = useState<StaffPortalSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  const [gps, setGps] = useState<BrowserGpsReading | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'checking' | 'ready' | 'error'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const gpsRequestIdRef = useRef(0);

  // Change own password modal
  const [pwOpen, setPwOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getMyStaffPortalSummary();
      if (!mountedRef.current) return;
      setSummary(data);
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : 'Unable to load your employee portal';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  const refreshLocation = useCallback(async (): Promise<BrowserGpsReading | null> => {
    const reqId = ++gpsRequestIdRef.current;
    setGpsStatus('checking');
    setGpsError(null);
    try {
      const reading = await requestBrowserLocation();
      if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return null;
      setGps(reading);
      setGpsStatus('ready');
      return reading;
    } catch (err) {
      if (!mountedRef.current || gpsRequestIdRef.current !== reqId) return null;
      setGps(null);
      setGpsStatus('error');
      setGpsError(err instanceof Error ? err.message : 'Location permission denied.');
      return null;
    }
  }, []);

  useEffect(() => {
    loadPortal();
    refreshLocation();
  }, [loadPortal, refreshLocation]);

  const locationCheck = useMemo(() => {
    if (!summary) {
      return { allowed: false, distanceMeters: null as number | null, message: 'Loading branch rules...' };
    }
    const { branch } = summary;
    if (!branch.geofence_enabled) {
      return { allowed: true, distanceMeters: null, message: 'Location check disabled by Admin' };
    }
    if (
      branch.branch_latitude === null ||
      branch.branch_longitude === null ||
      (branch.branch_latitude === 0 && branch.branch_longitude === 0)
    ) {
      return {
        allowed: false,
        distanceMeters: null,
        message: 'Branch location not configured by Admin yet.',
      };
    }
    if (gpsStatus === 'checking' || gpsStatus === 'idle') {
      return { allowed: false, distanceMeters: null, message: 'Verifying your GPS location...' };
    }
    if (gpsStatus === 'error' || !gps) {
      return {
        allowed: false,
        distanceMeters: null,
        message: gpsError || 'GPS location unavailable.',
      };
    }
    if (gps.accuracy > 500) {
      return {
        allowed: false,
        distanceMeters: null,
        message: `GPS accuracy too low (±${Math.round(gps.accuracy)}m). Move to a clear signal area and refresh.`,
      };
    }
    const dist = calculateDistanceMeters(
      gps.lat,
      gps.lng,
      branch.branch_latitude,
      branch.branch_longitude,
    );
    const inside = dist <= branch.attendance_radius_meters;
    return {
      allowed: inside,
      distanceMeters: dist,
      message: inside
        ? `Inside branch area (${dist}m away · allowed ${branch.attendance_radius_meters}m)`
        : `Outside branch area (${dist}m away · must be within ${branch.attendance_radius_meters}m)`,
    };
  }, [summary, gps, gpsStatus, gpsError]);

  const shopHoursCheck = useMemo(
    () =>
      evaluateClockInShopHours(
        summary?.branch.opening_time,
        summary?.branch.closing_time,
      ),
    [summary?.branch.opening_time, summary?.branch.closing_time],
  );

  const resolveClockGps = async (): Promise<BrowserGpsReading | null | undefined> => {
    if (!summary) return undefined;
    const isFresh = gps && Date.now() - gps.capturedAt <= MAX_GPS_AGE_MS;
    if (isFresh) return gps;

    if (summary.branch.geofence_enabled) {
      const fresh = await refreshLocation();
      if (!fresh) {
        toast.error('Please allow live GPS location inside the branch area first.');
        return undefined;
      }
      return fresh;
    }
    // Geofence disabled: use fresh reading if available, otherwise send null (never Null Island 0,0)
    return isFresh ? gps : null;
  };

  const handleClockIn = async () => {
    if (!summary) return;
    setActionLoading(true);
    try {
      const coords = await resolveClockGps();
      if (coords === undefined) return;
      await staffClockIn(coords?.lat ?? null, coords?.lng ?? null, coords?.accuracy);
      toast.success('Clocked In successfully!');
      await loadPortal();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Clock-In failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleClockOut = async () => {
    if (!summary) return;
    setActionLoading(true);
    try {
      const coords = await resolveClockGps();
      if (coords === undefined) return;
      await staffClockOut(coords?.lat ?? null, coords?.lng ?? null, coords?.accuracy);
      toast.success('Clocked Out successfully!');
      await loadPortal();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Clock-Out failed');
    } finally {
      setActionLoading(false);
    }
  };

  const handleUpdatePassword = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setPwError(null);
    if (!currentPassword) {
      const msg = 'Current password is required.';
      setPwError(msg);
      toast.error(msg);
      return;
    }
    if (newPassword.length < 8) {
      const msg = 'New password must be at least 8 characters.';
      setPwError(msg);
      toast.error(msg);
      return;
    }
    if (newPassword !== confirmPassword) {
      const msg = 'Passwords do not match.';
      setPwError(msg);
      toast.error(msg);
      return;
    }
    if (newPassword === currentPassword) {
      const msg = 'New password must be different from your current password.';
      setPwError(msg);
      toast.error(msg);
      return;
    }
    setSavingPw(true);
    try {
      await changeOwnPassword({
        currentPassword,
        newPassword,
        confirmPassword,
      });
      await supabase.auth.refreshSession();
      toast.success('Password updated successfully');
      setPwOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update password';
      setPwError(msg);
      toast.error(msg);
    } finally {
      setSavingPw(false);
    }
  };

  useRefreshSignal(loadPortal);

  if (loading) {
    return <LoadingState label="Loading your employee dashboard..." />;
  }

  if (loadError) {
    return (
      <ErrorState
        title="Unable to load employee portal"
        description={loadError}
        onRetry={loadPortal}
      />
    );
  }

  if (!summary) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Employee profile not linked"
        description="Contact your Salon Admin to link your login account to your staff profile."
      />
    );
  }

  const { staff, branch, today_attendance: todayAtt } = summary;
  const hasClockedIn = Boolean(todayAtt?.clock_in_at);
  const hasClockedOut = Boolean(todayAtt?.clock_out_at);

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Greeting Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">
              Welcome, {staff.full_name}
            </h2>
            <Badge variant={staff.employment_status === 'ACTIVE' ? 'success' : 'secondary'}>
              {staff.employment_status}
            </Badge>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            <span className="font-mono font-semibold">{staff.employee_code}</span> &middot;{' '}
            {staff.designation} &middot; {branch.salon_name}
          </p>
        </div>

        <Button
          size="sm"
          variant="outline"
          className="w-fit"
          onClick={() => {
            setNewPassword('');
            setConfirmPassword('');
            setPwOpen(true);
          }}
        >
          <KeyRound className="h-4 w-4" />
          Change Password
        </Button>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as 'overview' | 'history')}
        className="space-y-5"
      >
        <TabsList className="w-full sm:w-fit flex-wrap h-auto gap-1">
          <TabsTrigger value="overview" className="gap-1.5 flex-1 sm:flex-none">
            <Clock className="h-3.5 w-3.5" />
            Today&apos;s Attendance &amp; Pay
          </TabsTrigger>
          <TabsTrigger value="history" className="gap-1.5 flex-1 sm:flex-none">
            <History className="h-3.5 w-3.5" />
            My Salary &amp; Attendance History ({summary.salary_history.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-0 space-y-5">
          {/* Main Cards: Clock-In/Out + Total Settled Pay */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Location-Locked Attendance Card */}
        <Card className="lg:col-span-7 border-slate-200 shadow-sm">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base sm:text-lg flex items-center gap-2">
                  <Clock className="h-5 w-5 text-primary" />
                  Today&apos;s Attendance ({formatISTDate(todayAtt?.work_date || summary.today_date)})
                </CardTitle>
                <CardDescription>
                  Clock In &amp; Clock Out inside the salon branch ({branch.full_day_min_hours}h+ Full Day &middot;{' '}
                  {branch.half_day_min_hours}h+ Half Day).
                </CardDescription>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={gpsStatus === 'checking'}
                onClick={refreshLocation}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${gpsStatus === 'checking' ? 'animate-spin' : ''}`}
                />
                Refresh GPS
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Location Status Banner */}
            <div
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${locationCheck.allowed
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : gpsStatus === 'checking'
                    ? 'border-slate-200 bg-slate-50 text-slate-700'
                    : 'border-rose-200 bg-rose-50 text-rose-900'
                }`}
            >
              {locationCheck.allowed ? (
                <MapPin className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              )}
              <div>
                <p className="font-semibold">
                  {locationCheck.allowed ? 'Branch Location Verified' : 'Location Check Required'}
                </p>
                <p className="mt-0.5">{locationCheck.message}</p>
              </div>
            </div>

            {/* Today Timestamps */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
              <div>
                <p className="text-slate-500">Clock In</p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {hasClockedIn ? formatISTTime(todayAtt?.clock_in_at) : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Clock Out</p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {hasClockedOut ? formatISTTime(todayAtt?.clock_out_at) : '—'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Worked</p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {hasClockedOut
                    ? formatWorkedMinutes(todayAtt?.worked_minutes)
                    : hasClockedIn
                      ? 'In Progress'
                      : '—'}
                </p>
              </div>
            </div>

            {!hasClockedIn && !shopHoursCheck.allowed && shopHoursCheck.message && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <p className="font-semibold">Shop Hours Restriction</p>
                  <p className="mt-0.5">{shopHoursCheck.message}</p>
                </div>
              </div>
            )}

            {/* Action Button */}
            {!hasClockedIn ? (
              <Button
                size="lg"
                variant="emerald"
                className="w-full h-12 text-base font-semibold"
                disabled={
                  actionLoading ||
                  !locationCheck.allowed ||
                  !shopHoursCheck.allowed ||
                  staff.employment_status !== 'ACTIVE'
                }
                onClick={handleClockIn}
              >
                {actionLoading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" /> Recording Clock-In...
                  </>
                ) : (
                  <>
                    <LogIn className="h-5 w-5" /> Clock In Now
                  </>
                )}
              </Button>
            ) : !hasClockedOut ? (
              <Button
                size="lg"
                variant="default"
                className="w-full h-12 text-base font-semibold"
                disabled={actionLoading || !locationCheck.allowed}
                onClick={handleClockOut}
              >
                {actionLoading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" /> Recording Clock-Out...
                  </>
                ) : (
                  <>
                    <LogOut className="h-5 w-5" /> Clock Out Now
                  </>
                )}
              </Button>
            ) : (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 py-3 text-sm font-semibold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                Attendance Completed ({todayAtt?.status === 'HALF_DAY' ? 'Half Day' : todayAtt?.status})
              </div>
            )}
          </CardContent>
        </Card>

        {/* Simple Settled Pay Summary Card */}
        <div className="lg:col-span-5 space-y-4">
          <StatCard
            title="Total Pay Settled So Far"
            value={formatINR(summary.settled_total)}
            subtitle={`${summary.settled_days_count} settled day(s)`}
            icon={IndianRupee}
            tone="emerald"
          />

          <Card className="border-slate-200 shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-primary" />
                Latest Salary Settlement
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs sm:text-sm space-y-1.5">
              {summary.last_payment ? (
                <>
                  <p className="text-lg font-bold text-slate-900">
                    {formatINR(summary.last_payment.paid_amount)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 text-slate-600">
                    <span>
                      Paid on <strong>{formatISTDate(summary.last_payment.payment_date)}</strong> via
                    </span>
                    <Badge variant="outline">
                      {formatPaymentMethod(summary.last_payment.payment_method)}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500">
                    For work date: {formatISTDate(summary.last_payment.work_date)}
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500 py-1">No salary payouts recorded yet.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
        </TabsContent>

        <TabsContent value="history" className="mt-0 space-y-4">
          {/* Salary & Attendance History */}
          <Card>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <CardTitle className="text-base">My Salary &amp; Attendance History</CardTitle>
                <CardDescription>
                  Your personal daily clock-in records and settled salary payouts.
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="outline" className="bg-emerald-50 text-emerald-800 border-emerald-200">
                  Settled: {formatINR(summary.settled_total)} ({summary.settled_days_count} day(s))
                </Badge>
              </div>
            </CardHeader>
        <CardContent>
          {summary.salary_history.length === 0 ? (
            <EmptyState
              title="No attendance or salary history yet"
              description="Clock in when you arrive at the salon to start tracking your attendance and daily pay."
            />
          ) : (
            <>
              {/* Desktop & Tablet Table */}
              <div className="hidden md:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Attendance</TableHead>
                      <TableHead>Clock In</TableHead>
                      <TableHead>Clock Out</TableHead>
                      <TableHead>Worked</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Pay Status</TableHead>
                      <TableHead>Settlement Details</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {summary.salary_history.map((row) => (
                      <TableRow key={row.work_date}>
                        <TableCell className="font-medium whitespace-nowrap">
                          {formatISTDate(row.work_date)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              row.attendance_status === 'PRESENT'
                                ? 'success'
                                : row.attendance_status === 'HALF_DAY'
                                  ? 'warning'
                                  : 'secondary'
                            }
                            className="text-[10px]"
                          >
                            {row.attendance_status === 'HALF_DAY'
                              ? 'Half Day'
                              : row.attendance_status || '—'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatISTTime(row.clock_in_at)}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatISTTime(row.clock_out_at)}
                        </TableCell>
                        <TableCell className="text-xs">
                          {formatWorkedMinutes(row.worked_minutes)}
                        </TableCell>
                        <TableCell className="text-right font-semibold">
                          {row.salary_status === 'NOT_CALCULATED' ? '—' : formatINR(row.amount)}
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
                            {row.salary_status === 'PAID'
                              ? 'Settled'
                              : row.salary_status === 'NOT_CALCULATED'
                                ? '—'
                                : row.salary_status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {row.payment_date
                            ? `${formatPaymentMethod(row.payment_method || 'CASH')} · ${formatISTDate(row.payment_date)}`
                            : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {summary.salary_history.map((row) => (
                  <div
                    key={row.work_date}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {formatISTDate(row.work_date)}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge
                          variant={
                            row.attendance_status === 'PRESENT'
                              ? 'success'
                              : row.attendance_status === 'HALF_DAY'
                                ? 'warning'
                                : 'secondary'
                          }
                          className="text-[10px]"
                        >
                          {row.attendance_status === 'HALF_DAY'
                            ? 'Half Day'
                            : row.attendance_status || '—'}
                        </Badge>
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
                          {row.salary_status === 'PAID'
                            ? 'Settled'
                            : row.salary_status === 'NOT_CALCULATED'
                              ? 'Recorded'
                              : row.salary_status}
                        </Badge>
                      </div>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 text-slate-600">
                      <span>
                        In: {formatISTTime(row.clock_in_at)} &middot; Out:{' '}
                        {formatISTTime(row.clock_out_at)} &middot; Worked:{' '}
                        <strong>{formatWorkedMinutes(row.worked_minutes)}</strong>
                      </span>
                      <span className="font-semibold text-slate-900">
                        {row.salary_status === 'NOT_CALCULATED' ? '—' : formatINR(row.amount)}
                      </span>
                    </div>
                    {row.payment_date && (
                      <p className="text-[11px] text-emerald-700">
                        Paid via {formatPaymentMethod(row.payment_method || 'CASH')} on{' '}
                        {formatISTDate(row.payment_date)}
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

      {/* Change Password Dialog */}
      <Dialog
        open={pwOpen}
        onOpenChange={(open) => {
          setPwOpen(open);
          if (!open) {
            setPwError(null);
            setCurrentPassword('');
            setNewPassword('');
            setConfirmPassword('');
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Update Your Password</DialogTitle>
            <DialogDescription>
              Verify your current password and choose a strong new password (minimum 8 characters).
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleUpdatePassword} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="staff-current-pw">Current Password *</Label>
              <Input
                id="staff-current-pw"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setPwError(null);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="staff-new-pw">New Password *</Label>
              <Input
                id="staff-new-pw"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setPwError(null);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="staff-confirm-pw">Confirm Password *</Label>
              <Input
                id="staff-confirm-pw"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setPwError(null);
                }}
              />
            </div>
            {pwError && (
              <p role="alert" className="text-xs font-medium text-rose-600">
                {pwError}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPwOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingPw}>
                {savingPw && <Loader2 className="h-4 w-4 animate-spin" />}
                Update Password
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
