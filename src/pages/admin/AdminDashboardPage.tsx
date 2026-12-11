import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowDownCircle,
  ArrowUpCircle,
  Calendar,
  Clock,
  IndianRupee,
  Receipt,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { getAdminDashboardSummary } from '@/services/dashboardService';
import { getAdminStaffDashboardSummary } from '@/services/staffService';
import type { AdminDashboardSummary, AdminStaffDashboardSummary } from '@/types/database';
import {
  type DatePreset,
  formatCompactINR,
  formatINR,
  formatISTDate,
  formatPaymentMethod,
  getPresetDateRange,
  truncateChartLabel,
} from '@/utils/format';

const PRESET_OPTIONS: Array<{ key: DatePreset; label: string }> = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'thisWeek', label: 'This Week' },
  { key: 'last7', label: 'Last 7 Days' },
  { key: 'thisMonth', label: 'This Month' },
  { key: 'lastMonth', label: 'Last Month' },
  { key: 'thisYear', label: 'This Year' },
  { key: 'thisFinancialYear', label: 'This FY' },
  { key: 'custom', label: 'Custom Range' },
];

const CHART_COLORS = ['#be185d', '#0f766e', '#4f46e5', '#d97706', '#0284c7', '#7c3aed', '#64748b'];

export function AdminDashboardPage() {
  const navigate = useNavigate();
  const [preset, setPreset] = useState<DatePreset>('thisMonth');
  const initialRange = getPresetDateRange('thisMonth');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [data, setData] = useState<AdminDashboardSummary | null>(null);
  const [staffData, setStaffData] = useState<AdminStaffDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staffError, setStaffError] = useState<string | null>(null);

  const loadSummary = useCallback(async (start: string, end: string) => {
    setLoading(true);
    setLoadError(null);
    setStaffError(null);
    try {
      const [summary, staffResult] = await Promise.all([
        getAdminDashboardSummary(start, end),
        getAdminStaffDashboardSummary(start, end)
          .then((res) => ({ ok: true as const, res }))
          .catch((err: unknown) => ({
            ok: false as const,
            message: err instanceof Error ? err.message : 'Unable to load staff summary',
          })),
      ]);
      setData(summary);
      if (staffResult.ok) {
        setStaffData(staffResult.res);
      } else {
        setStaffData(null);
        setStaffError(staffResult.message);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dashboard data';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);

  useEffect(() => {
    if (startDate && endDate && startDate <= endDate) {
      loadSummary(startDate, endDate);
    }
  }, [startDate, endDate, loadSummary]);

  const refreshDashboard = useCallback(async () => {
    if (startDate && endDate && startDate <= endDate) {
      await loadSummary(startDate, endDate);
    }
  }, [startDate, endDate, loadSummary]);

  useRefreshSignal(refreshDashboard);

  const handlePresetClick = (next: DatePreset) => {
    setPreset(next);
    if (next !== 'custom') {
      const range = getPresetDateRange(next);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Admin Overview</h2>
          <p className="text-sm text-slate-500">
            Live salon revenue, expenses, cash variances, and staff performance.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {PRESET_OPTIONS.map((opt) => (
            <Button
              key={opt.key}
              size="sm"
              variant={preset === opt.key ? 'default' : 'outline'}
              onClick={() => handlePresetClick(opt.key)}
            >
              {opt.label}
            </Button>
          ))}
        </div>
      </div>

      {preset === 'custom' && (
        <Card>
          <CardContent className="flex flex-wrap items-end gap-3 p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-700 w-full sm:w-auto sm:pb-2">
              <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
              <span>Custom Date Range:</span>
            </div>
            <div className="space-y-1 w-full sm:w-auto">
              <Label htmlFor="dash-start-date" className="text-xs text-slate-600">
                From Date
              </Label>
              <Input
                id="dash-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full sm:w-auto"
              />
            </div>
            <div className="space-y-1 w-full sm:w-auto">
              <Label htmlFor="dash-end-date" className="text-xs text-slate-600">
                To Date
              </Label>
              <Input
                id="dash-end-date"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full sm:w-auto"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {invalidDateRange ? (
        <EmptyState
          title="Invalid date range"
          description="Start date cannot be after end date. Please select a valid custom range."
        />
      ) : loading ? (
        <LoadingState label="Aggregating salon financials..." />
      ) : loadError || !data ? (
        <ErrorState
          title="Failed to load dashboard"
          description={loadError || 'Unable to reach dashboard metrics.'}
          onRetry={() => loadSummary(startDate, endDate)}
        />
      ) : (
        <>
          {/* 10 Mandatory Summary Cards (all date-dependent KPIs follow selected range) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5 sm:gap-4">
            <StatCard
              title="Period Income"
              value={formatINR(data.range_income ?? data.today_income)}
              subtitle={
                data.range_start === data.range_end
                  ? formatISTDate(data.range_start)
                  : `${formatISTDate(data.range_start)} – ${formatISTDate(data.range_end)}`
              }
              icon={ArrowUpCircle}
              tone="emerald"
            />
            <StatCard
              title="Period Expenses"
              value={formatINR(data.range_expenses ?? data.today_expenses)}
              subtitle={`${data.range_expense_count ?? 0} expense entries`}
              icon={ArrowDownCircle}
              tone="rose"
            />
            <StatCard
              title="Period Profit"
              value={formatINR(data.range_profit ?? data.today_profit)}
              subtitle="Period Income − Expenses"
              icon={TrendingUp}
              tone={(data.range_profit ?? data.today_profit) >= 0 ? 'emerald' : 'rose'}
            />
            <StatCard
              title="Monthly Income"
              value={formatINR(data.month_income)}
              subtitle={`Month ending ${formatISTDate(data.range_end)}`}
              icon={IndianRupee}
              tone="indigo"
            />
            <StatCard
              title="Monthly Expenses"
              value={formatINR(data.month_expenses)}
              subtitle={`Month ending ${formatISTDate(data.range_end)}`}
              icon={Activity}
              tone="rose"
            />
            <StatCard
              title="Monthly Profit"
              value={formatINR(data.month_profit)}
              subtitle="Selected month net profit"
              icon={TrendingUp}
              tone={data.month_profit >= 0 ? 'emerald' : 'rose'}
            />
            <StatCard
              title="Total Transactions"
              value={String(data.total_transactions)}
              subtitle={`${formatISTDate(data.range_start)} – ${formatISTDate(data.range_end)}`}
              icon={Receipt}
              tone="default"
              onClick={() => navigate('/transactions')}
            />
            <StatCard
              title="Pending Requests"
              value={String(data.pending_requests)}
              subtitle="Edit / delete awaiting review"
              icon={Clock}
              tone={data.pending_requests > 0 ? 'amber' : 'default'}
              onClick={() => navigate('/admin/approvals')}
            />
            <StatCard
              title="Cash Difference"
              value={formatINR(data.cash_difference)}
              subtitle="Net closing variance"
              icon={Wallet}
              tone={
                Math.abs(data.cash_difference) < 0.01
                  ? 'emerald'
                  : data.cash_difference < 0
                    ? 'rose'
                    : 'amber'
              }
              onClick={() => navigate('/admin/cash-closings')}
            />
            <StatCard
              title="Active Staff"
              value={String(data.active_staff ?? staffData?.active_employees ?? data.active_receptionists)}
              subtitle={
                data.active_receptionist_count !== undefined && data.active_stylist_count !== undefined
                  ? `${data.active_receptionist_count} ${
                      data.active_receptionist_count === 1 ? 'Receptionist' : 'Receptionists'
                    } · ${data.active_stylist_count} ${
                      data.active_stylist_count === 1 ? 'Stylist' : 'Stylists'
                    }`
                  : 'Receptionists & stylists'
              }
              icon={Users}
              tone="indigo"
              onClick={() => navigate('/admin/staff')}
            />
          </div>

          {/* Charts Grid (6 Charts) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* 1. Income vs Expenses */}
            <Card>
              <CardHeader>
                <CardTitle>Income vs Expenses</CardTitle>
                <CardDescription>
                  Daily comparison ({formatISTDate(data.range_start)} – {formatISTDate(data.range_end)})
                </CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {data.trend.length === 0 ? (
                  <EmptyState title="No data in selected range" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Legend />
                      <Bar dataKey="income" name="Income (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="expenses" name="Expenses (₹)" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* 2. Daily & Profit Trend */}
            <Card>
              <CardHeader>
                <CardTitle>Profit &amp; Cashflow Trend</CardTitle>
                <CardDescription>Net profit trajectory over selected period</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {data.trend.length === 0 ? (
                  <EmptyState title="No trend data" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Legend />
                      <Area
                        type="monotone"
                        dataKey="income"
                        name="Income"
                        stroke="#10b981"
                        fill="#d1fae5"
                      />
                      <Area
                        type="monotone"
                        dataKey="profit"
                        name="Net Profit"
                        stroke="#B88416"
                        fill="#FCF2CE"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* 3. Income by Service */}
            <Card>
              <CardHeader>
                <CardTitle>Income by Service Category</CardTitle>
                <CardDescription>Top revenue-generating salon services</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {data.income_by_service.length === 0 ? (
                  <EmptyState title="No service income recorded in this range" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.income_by_service} layout="vertical" margin={{ left: 6, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} />
                      <YAxis
                        dataKey="name"
                        type="category"
                        width={92}
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => truncateChartLabel(v, 13)}
                      />
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Bar dataKey="total" name="Revenue (₹)" fill="#B88416" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* 4. Expenses by Category */}
            <Card>
              <CardHeader>
                <CardTitle>Expenses by Category</CardTitle>
                <CardDescription>Cost distribution across operational categories</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {data.expenses_by_category.length === 0 ? (
                  <EmptyState title="No expenses recorded in this range" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.expenses_by_category} layout="vertical" margin={{ left: 6, right: 8 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} />
                      <YAxis
                        dataKey="name"
                        type="category"
                        width={92}
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v) => truncateChartLabel(v, 13)}
                      />
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Bar dataKey="total" name="Expense (₹)" fill="#f43f5e" radius={[0, 4, 4, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* 5. Payment Method Breakdown */}
            <Card>
              <CardHeader>
                <CardTitle>Payment Method Breakdown</CardTitle>
                <CardDescription>Volume by Cash, UPI, Card &amp; Bank Transfer</CardDescription>
              </CardHeader>
              <CardContent className="h-80">
                {data.payment_breakdown.length === 0 ? (
                  <EmptyState title="No payment data in selected range" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.payment_breakdown.map((p) => ({
                          ...p,
                          label: formatPaymentMethod(p.method),
                        }))}
                        dataKey="income"
                        nameKey="label"
                        cx="50%"
                        cy="45%"
                        innerRadius={48}
                        outerRadius={80}
                        paddingAngle={3}
                      >
                        {data.payment_breakdown.map((entry, idx) => (
                          <Cell
                            key={entry.method}
                            fill={CHART_COLORS[idx % CHART_COLORS.length]}
                          />
                        ))}
                      </Pie>
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Legend wrapperStyle={{ fontSize: '12px' }} />
                    </PieChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            {/* 6. Receptionist-wise Income */}
            <Card>
              <CardHeader>
                <CardTitle>Receptionist-wise Income</CardTitle>
                <CardDescription>Collections &amp; expenses handled by each staff member</CardDescription>
              </CardHeader>
              <CardContent className="h-80">
                {data.receptionist_income.length === 0 ? (
                  <EmptyState title="No staff transactions in selected range" />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.receptionist_income}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 11 }}
                        interval="preserveStartEnd"
                        minTickGap={14}
                        tickFormatter={(v) => truncateChartLabel(v, 12)}
                      />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                      <Tooltip formatter={(v: number) => formatINR(v)} />
                      <Legend />
                      <Bar dataKey="income" name="Income (₹)" fill="#B88416" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="expenses" name="Expenses (₹)" fill="#fb7185" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          </div>

          {/* 7. Admin-Only Staff Performance & Daily Salary Integration */}
          {staffError && (
            <ErrorState
              title="Staff performance metrics unavailable"
              description={staffError}
              onRetry={() => loadSummary(startDate, endDate)}
            />
          )}
          {staffData && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    Staff Performance &amp; Daily Salary
                  </h3>
                  <p className="text-xs text-slate-500">
                    Service attribution metrics and daily staff payroll status.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" asChild>
                    <Link to="/admin/staff-performance">Staff Performance</Link>
                  </Button>
                  <Button size="sm" variant="outline" asChild>
                    <Link to="/admin/staff-salary">Daily Staff Salary</Link>
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
                <StatCard
                  title="Active Employees"
                  value={String(staffData.active_employees)}
                  subtitle="Service staff roster"
                  icon={Users}
                  tone="default"
                />
                <StatCard
                  title="Customers Served"
                  value={String(staffData.range_customers ?? staffData.today_customers)}
                  subtitle={`${staffData.range_services ?? staffData.today_services} services in range`}
                  icon={Activity}
                  tone="indigo"
                />
                <StatCard
                  title="Attributed Value"
                  value={formatINR(staffData.range_service_value ?? staffData.today_service_value)}
                  subtitle="Selected range revenue"
                  icon={TrendingUp}
                  tone="emerald"
                />
                <StatCard
                  title="Salary Payable"
                  value={formatINR(staffData.range_salary_payable ?? staffData.today_salary_payable)}
                  subtitle="Calculated range pay"
                  icon={Wallet}
                  tone="amber"
                />
                <StatCard
                  title="Pending Salary Total"
                  value={formatINR(staffData.range_pending_salary_total ?? staffData.pending_salary_total)}
                  subtitle="Pending & approved unpaid"
                  icon={IndianRupee}
                  tone="rose"
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <Card>
                  <CardHeader>
                    <CardTitle>Top Performing Employees</CardTitle>
                    <CardDescription>
                      Attributed net service value in selected date range
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="h-72">
                    {staffData.top_staff.length === 0 ? (
                      <EmptyState title="No staff performance data yet" />
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={staffData.top_staff}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis
                            dataKey="full_name"
                            tick={{ fontSize: 11 }}
                            interval="preserveStartEnd"
                            minTickGap={14}
                            tickFormatter={(v) => truncateChartLabel(v, 12)}
                          />
                          <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                          <Tooltip formatter={(v: number) => formatINR(v)} />
                          <Bar
                            dataKey="revenue"
                            name="Service Revenue (₹)"
                            fill="#B88416"
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle>Daily Staff Revenue Contribution</CardTitle>
                    <CardDescription>
                      Staff-attributed revenue trend across selected dates
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="h-72">
                    {staffData.daily_contribution.length === 0 ? (
                      <EmptyState title="No attributed daily revenue yet" />
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={staffData.daily_contribution}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis
                            dataKey="date"
                            tickFormatter={(d) => formatISTDate(d)}
                            tick={{ fontSize: 11 }}
                            interval="preserveStartEnd"
                            minTickGap={20}
                          />
                          <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                          <Tooltip
                            labelFormatter={(d) => formatISTDate(String(d))}
                            formatter={(v: number) => formatINR(v)}
                          />
                          <Area
                            type="monotone"
                            dataKey="attributed_revenue"
                            name="Attributed Revenue"
                            stroke="#0f766e"
                            fill="#ccfbf1"
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </div>

              {staffData.top_staff.length > 0 && (
                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-semibold">
                      Top Staff Leaderboard (Range)
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {staffData.top_staff.map((st) => (
                      <Link
                        key={st.staff_id}
                        to={`/admin/staff/${st.staff_id}`}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs hover:border-primary/40 hover:bg-white transition-colors"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">{st.full_name}</p>
                          <p className="text-slate-500">
                            {st.customers} customers &middot; {st.services} services
                          </p>
                        </div>
                        <Badge variant="success">{formatINR(st.revenue)}</Badge>
                      </Link>
                    ))}
                  </CardContent>
                </Card>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
