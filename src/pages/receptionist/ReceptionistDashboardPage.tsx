import { useCallback, useEffect, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  Plus,
  Receipt,
  Wallet,
  XCircle,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { getReceptionistDashboardSummary } from '@/services/dashboardService';
import { getMyStaffPortalSummary } from '@/services/salaryService';
import type { ReceptionistDashboardSummary, StaffPortalSummary } from '@/types/database';
import {
  formatINR,
  formatISTDate,
  formatISTTime,
  formatPaymentMethod,
  formatWorkedMinutes,
} from '@/utils/format';

export function ReceptionistDashboardPage() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<ReceptionistDashboardSummary | null>(null);
  const [portalSummary, setPortalSummary] = useState<StaffPortalSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [summary, portal] = await Promise.all([
        getReceptionistDashboardSummary(),
        getMyStaffPortalSummary().catch(() => null),
      ]);
      setData(summary);
      setPortalSummary(portal);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dashboard';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useRefreshSignal(loadDashboard);

  if (loading) {
    return <LoadingState label="Loading your front-desk summary..." />;
  }

  if (loadError || !data) {
    return (
      <ErrorState
        title="Unable to load front-desk summary"
        description={loadError || 'Please check your connection and try again.'}
        onRetry={loadDashboard}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Greeting + Prominent Quick Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Welcome, {profile?.full_name}
          </h2>
          <p className="text-sm text-slate-500">
            Today is {formatISTDate(data.today_date)} (IST). Record today&apos;s salon entries below.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-3 w-full sm:w-auto">
          <Button size="lg" variant="emerald" className="w-full sm:w-auto" asChild>
            <Link to="/income/new">
              <Plus className="h-5 w-5" /> Add Income
            </Link>
          </Button>
          <Button size="lg" variant="default" className="w-full sm:w-auto" asChild>
            <Link to="/expenses/new">
              <Plus className="h-5 w-5" /> Add Expense
            </Link>
          </Button>
        </div>
      </div>

      {/* Personal Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <StatCard
          title="Today's Own Income"
          value={formatINR(data.today_income)}
          subtitle="Recorded by you today"
          icon={ArrowUpCircle}
          tone="emerald"
        />
        <StatCard
          title="Today's Own Expenses"
          value={formatINR(data.today_expenses)}
          subtitle="Recorded by you today"
          icon={ArrowDownCircle}
          tone="rose"
        />
        <StatCard
          title="Today's Entry Count"
          value={String(data.entry_count)}
          subtitle="Active transactions today"
          icon={Receipt}
          tone="indigo"
          onClick={() => navigate('/transactions')}
        />
        <StatCard
          title="Pending Requests"
          value={String(data.pending_requests)}
          subtitle="Awaiting Admin review"
          icon={Clock}
          tone={data.pending_requests > 0 ? 'amber' : 'default'}
          onClick={() => navigate('/receptionist/requests')}
        />
        <StatCard
          title="Approved Requests"
          value={String(data.approved_requests)}
          subtitle="Completed changes"
          icon={CheckCircle2}
          tone="emerald"
          onClick={() => navigate('/receptionist/requests')}
        />
        <StatCard
          title="Rejected Requests"
          value={String(data.rejected_requests)}
          subtitle="Declined modifications"
          icon={XCircle}
          tone="rose"
          onClick={() => navigate('/receptionist/requests')}
        />
      </div>

      {/* Today's Attendance & Settled Pay Quick Card */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary" />
              My Attendance &amp; Pay
            </CardTitle>
            <CardDescription>
              Geofenced Clock-In / Clock-Out &amp; Salary History
            </CardDescription>
          </div>
          <Button variant="default" size="sm" asChild>
            <Link to="/receptionist/attendance">
              {portalSummary?.today_attendance?.clock_in_at &&
              !portalSummary?.today_attendance?.clock_out_at
                ? 'Clock Out / Pay'
                : 'Clock In / Pay'}
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {portalSummary ? (
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <div>
                <span className="text-slate-500">Clock In: </span>
                <strong>
                  {portalSummary.today_attendance?.clock_in_at
                    ? formatISTTime(portalSummary.today_attendance.clock_in_at)
                    : 'Not Yet'}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Clock Out: </span>
                <strong>
                  {portalSummary.today_attendance?.clock_out_at
                    ? formatISTTime(portalSummary.today_attendance.clock_out_at)
                    : portalSummary.today_attendance?.clock_in_at
                      ? 'Active Shift'
                      : '—'}
                </strong>
              </div>
              {portalSummary.today_attendance?.worked_minutes !== null &&
                portalSummary.today_attendance?.worked_minutes !== undefined && (
                  <div>
                    <span className="text-slate-500">Worked: </span>
                    <strong>{formatWorkedMinutes(portalSummary.today_attendance.worked_minutes)}</strong>
                  </div>
                )}
              <div>
                <span className="text-slate-500">Total Settled Pay: </span>
                <strong className="text-emerald-700">{formatINR(portalSummary.settled_total)}</strong>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Open Attendance &amp; Pay to mark Clock-In / Clock-Out inside your salon branch and view settled salary.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Cash Closing Status Banner */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-primary" />
              Today&apos;s Cash Closing Status
            </CardTitle>
            <CardDescription>{formatISTDate(data.today_date)}</CardDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <Link to="/receptionist/cash-closing">
              {data.today_closing ? 'View Cash Closing' : 'Submit Cash Closing'}
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {data.today_closing ? (
            <div className="flex flex-wrap items-center gap-6 text-sm">
              <div>
                <span className="text-slate-500">Status: </span>
                <Badge
                  variant={
                    data.today_closing.status === 'APPROVED'
                      ? 'success'
                      : data.today_closing.status === 'FLAGGED'
                        ? 'destructive'
                        : 'warning'
                  }
                >
                  {data.today_closing.status}
                </Badge>
              </div>
              <div>
                <span className="text-slate-500">Expected: </span>
                <strong>{formatINR(data.today_closing.expected_closing_cash)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Actual: </span>
                <strong>{formatINR(data.today_closing.actual_cash_available)}</strong>
              </div>
              <div>
                <span className="text-slate-500">Difference: </span>
                <strong
                  className={
                    Math.abs(data.today_closing.cash_difference) < 0.01
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                  }
                >
                  {formatINR(data.today_closing.cash_difference)}
                </strong>
              </div>
            </div>
          ) : (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
              Pending — You have not submitted today&apos;s daily cash closing yet.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Recent Transactions */}
      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>My Recent Transactions</CardTitle>
            <CardDescription>Latest entries recorded by your account</CardDescription>
          </div>
          <Button variant="ghost" size="sm" asChild>
            <Link to="/transactions">View All</Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {data.recent_transactions.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No transactions recorded yet"
                description="Use the Add Income or Add Expense buttons above to record your first entry."
              />
            </div>
          ) : (
            <>
              {/* Mobile Card View */}
              <div className="divide-y divide-slate-100 md:hidden">
                {data.recent_transactions.map((tx) => (
                  <div key={tx.id} className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={tx.transaction_type === 'INCOME' ? 'success' : 'destructive'}>
                          {tx.transaction_type}
                        </Badge>
                        <span className="font-mono text-xs font-semibold text-slate-800">
                          {tx.transaction_number}
                        </span>
                      </div>
                      <span
                        className={`font-bold text-sm ${
                          tx.transaction_type === 'INCOME' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatINR(tx.amount)}
                      </span>
                    </div>
                    <p className="text-sm text-slate-800">
                      {tx.customer_name ? `${tx.customer_name} — ` : ''}
                      {tx.description}
                    </p>
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>
                        {tx.category_name} &middot; {formatPaymentMethod(tx.payment_method)}
                      </span>
                      <span>{formatISTDate(tx.transaction_date)}</span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop / Tablet Table View */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Type</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Payment</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.recent_transactions.map((tx) => (
                      <TableRow key={tx.id}>
                        <TableCell className="font-mono text-xs font-semibold">
                          {tx.transaction_number}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatISTDate(tx.transaction_date)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={tx.transaction_type === 'INCOME' ? 'success' : 'destructive'}>
                            {tx.transaction_type}
                          </Badge>
                        </TableCell>
                        <TableCell>{tx.category_name}</TableCell>
                        <TableCell className="max-w-[240px] truncate">
                          {tx.customer_name ? `${tx.customer_name} — ` : ''}
                          {tx.description}
                        </TableCell>
                        <TableCell>{formatPaymentMethod(tx.payment_method)}</TableCell>
                        <TableCell
                          className={`text-right font-semibold ${
                            tx.transaction_type === 'INCOME' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatINR(tx.amount)}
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
