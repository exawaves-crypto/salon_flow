import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Award,
  IndianRupee,
  Scissors,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { listCategories } from '@/services/categoryService';
import { getStaffPerformanceSummary, listStaffProfiles } from '@/services/staffService';
import type { Category, StaffPerformanceSummary, StaffProfile } from '@/types/database';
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
  { key: 'last7', label: 'This Week / 7D' },
  { key: 'thisMonth', label: 'This Month' },
  { key: 'custom', label: 'Custom Range' },
];

export function StaffPerformancePage() {
  const [preset, setPreset] = useState<DatePreset>('thisMonth');
  const initialRange = getPresetDateRange('thisMonth');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [staffFilter, setStaffFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [summary, setSummary] = useState<StaffPerformanceSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    listStaffProfiles().then(setStaffList).catch(() => {});
    listCategories('INCOME', true).then(setCategories).catch(() => {});
  }, []);

  const invalidDateRange = !startDate || !endDate || startDate > endDate;

  const loadPerformance = useCallback(async () => {
    if (!startDate || !endDate || startDate > endDate) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getStaffPerformanceSummary({
        startDate,
        endDate,
        staffId: staffFilter,
        categoryId: categoryFilter,
      });
      setSummary(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load staff performance';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, staffFilter, categoryFilter]);

  useEffect(() => {
    loadPerformance();
  }, [loadPerformance]);

  useRefreshSignal(loadPerformance);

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
      {/* Header & Presets */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Staff Performance &amp; Attribution</h2>
          <p className="text-sm text-slate-500">
            Track unique customers, completed services, discounts, and net revenue generated per employee.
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

      {/* Filters Bar */}
      <Card>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <Label htmlFor="perf-start-date" className="text-xs text-slate-600">
                From Date
              </Label>
              <Input
                id="perf-start-date"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setPreset('custom');
                  setStartDate(e.target.value);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="perf-end-date" className="text-xs text-slate-600">
                To Date
              </Label>
              <Input
                id="perf-end-date"
                type="date"
                value={endDate}
                onChange={(e) => {
                  setPreset('custom');
                  setEndDate(e.target.value);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="perf-staff-filter" className="text-xs text-slate-600">
                Employee
              </Label>
              <Select value={staffFilter} onValueChange={setStaffFilter}>
                <SelectTrigger id="perf-staff-filter">
                  <SelectValue placeholder="All Employees" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Employees</SelectItem>
                  {staffList.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.full_name} ({s.employee_code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="perf-category-filter" className="text-xs text-slate-600">
                Service Category
              </Label>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger id="perf-category-filter">
                  <SelectValue placeholder="All Service Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Service Categories</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {invalidDateRange && (
            <p className="mt-2 text-xs text-rose-600">Start date must be on or before end date.</p>
          )}
        </CardContent>
      </Card>

      {invalidDateRange ? (
        <EmptyState
          title="Invalid date range"
          description="Select valid From and To dates where start date is on or before end date."
        />
      ) : loading ? (
        <LoadingState label="Computing staff performance metrics..." />
      ) : loadError ? (
        <ErrorState description={loadError} onRetry={loadPerformance} />
      ) : !summary ? (
        <ErrorState
          title="No performance data"
          description="Unable to load staff metrics."
          onRetry={loadPerformance}
        />
      ) : (
        <>
          {/* Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            <StatCard
              title="Unique Customers"
              value={String(summary.totals.unique_customers)}
              subtitle="Deduplicated by phone/name"
              icon={Users}
              tone="indigo"
            />
            <StatCard
              title="Completed Services"
              value={String(summary.totals.completed_services)}
              subtitle={`${summary.totals.active_staff_count} active staff`}
              icon={Scissors}
              tone="default"
            />
            <StatCard
              title="Gross Service Value"
              value={formatINR(summary.totals.gross_revenue)}
              subtitle="Before discounts"
              icon={Activity}
              tone="amber"
            />
            <StatCard
              title="Discounts Given"
              value={formatINR(summary.totals.total_discounts)}
              subtitle="Total service discounts"
              icon={Award}
              tone="rose"
            />
            <StatCard
              title="Net Service Value"
              value={formatINR(summary.totals.net_revenue)}
              subtitle="Commissionable attribution"
              icon={IndianRupee}
              tone="emerald"
            />
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Staff Net Revenue Comparison</CardTitle>
                <CardDescription>
                  Attributed service revenue from {formatISTDate(summary.start_date)} to{' '}
                  {formatISTDate(summary.end_date)}
                </CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {summary.staff.length === 0 ? (
                  <EmptyState title="No staff data" description="Add staff profiles to see comparison." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={summary.staff}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="full_name"
                        tick={{ fontSize: 11 }}
                        interval="preserveStartEnd"
                        tickFormatter={(val) => truncateChartLabel(String(val), 12)}
                      />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        width={56}
                        tickFormatter={(val) => formatCompactINR(Number(val))}
                      />
                      <Tooltip formatter={(val: number) => formatINR(val)} />
                      <Bar dataKey="net_revenue" name="Net Revenue" fill="#be185d" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Daily Service Revenue Trend</CardTitle>
                <CardDescription>Attributed daily service value across selected dates</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                {summary.daily_trend.length === 0 ? (
                  <EmptyState title="No daily records" description="Select a wider range." />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={summary.daily_trend}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="date"
                        tickFormatter={(d) => formatISTDate(d)}
                        tick={{ fontSize: 11 }}
                        interval="preserveStartEnd"
                      />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        width={56}
                        tickFormatter={(val) => formatCompactINR(Number(val))}
                      />
                      <Tooltip
                        labelFormatter={(d) => formatISTDate(String(d))}
                        formatter={(val: number, name: string) =>
                          name === 'Revenue' ? formatINR(val) : val
                        }
                      />
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        name="Revenue"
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

          {/* Employee Performance Leaderboard Table + Mobile Cards */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Employee Performance Summary</CardTitle>
              <CardDescription>
                Open any employee profile to inspect date-wise breakdowns, customer history, and salary ledger.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {summary.staff.length === 0 ? (
                <EmptyState
                  title="No staff attribution records yet"
                  description="Assign staff members on Income entries to see performance analytics here."
                />
              ) : (
                <>
                  <div className="hidden xl:block overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead className="text-right">Customers</TableHead>
                          <TableHead className="text-right">Services</TableHead>
                          <TableHead className="text-right">Avg / Cust</TableHead>
                          <TableHead className="text-right">Cust / Day</TableHead>
                          <TableHead className="text-right">Today</TableHead>
                          <TableHead className="text-right">This Week</TableHead>
                          <TableHead className="text-right">This Month</TableHead>
                          <TableHead className="text-right">Range Net</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {summary.staff.map((row) => (
                          <TableRow key={row.staff_id}>
                            <TableCell>
                              <Link
                                to={`/admin/staff/${row.staff_id}`}
                                className="font-semibold text-primary hover:underline block"
                              >
                                {row.full_name}
                              </Link>
                              <span className="text-xs text-slate-500">
                                {row.employee_code} &middot; {row.designation}
                              </span>
                            </TableCell>
                            <TableCell className="text-right font-medium">{row.unique_customers}</TableCell>
                            <TableCell className="text-right">{row.completed_services}</TableCell>
                            <TableCell className="text-right text-slate-600">
                              {formatINR(row.avg_service_per_customer)}
                            </TableCell>
                            <TableCell className="text-right text-slate-600">
                              {Number(row.avg_customers_per_day).toFixed(1)}
                            </TableCell>
                            <TableCell className="text-right">{formatINR(row.daily_revenue)}</TableCell>
                            <TableCell className="text-right">{formatINR(row.weekly_revenue)}</TableCell>
                            <TableCell className="text-right">{formatINR(row.monthly_revenue)}</TableCell>
                            <TableCell className="text-right font-bold text-emerald-700">
                              {formatINR(row.net_revenue)}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button size="sm" variant="outline" asChild>
                                <Link to={`/admin/staff/${row.staff_id}`}>Details</Link>
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile/Tablet Cards */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 xl:hidden">
                    {summary.staff.map((row) => (
                      <div key={row.staff_id} className="rounded-xl border border-slate-200 p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <Link
                              to={`/admin/staff/${row.staff_id}`}
                              className="font-semibold text-primary hover:underline"
                            >
                              {row.full_name}
                            </Link>
                            <p className="text-xs text-slate-500">
                              {row.employee_code} &middot; {row.designation}
                            </p>
                          </div>
                          <Badge variant="success">{formatINR(row.net_revenue)}</Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs bg-slate-50 rounded-lg p-2.5">
                          <div>
                            <p className="text-slate-500">Customers</p>
                            <p className="font-semibold text-slate-900">{row.unique_customers}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Services</p>
                            <p className="font-semibold text-slate-900">{row.completed_services}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">Avg / Cust</p>
                            <p className="font-semibold text-slate-900">
                              {formatINR(row.avg_service_per_customer)}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500">Today</p>
                            <p className="font-semibold text-slate-900">{formatINR(row.daily_revenue)}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">This Week</p>
                            <p className="font-semibold text-slate-900">{formatINR(row.weekly_revenue)}</p>
                          </div>
                          <div>
                            <p className="text-slate-500">This Month</p>
                            <p className="font-semibold text-slate-900">{formatINR(row.monthly_revenue)}</p>
                          </div>
                        </div>
                        <Button size="sm" variant="outline" asChild className="w-full">
                          <Link to={`/admin/staff/${row.staff_id}`}>Open Full Staff Report</Link>
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Service Category & Payment Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Staff-wise Service Breakdown</CardTitle>
              </CardHeader>
              <CardContent>
                {summary.category_breakdown.length === 0 ? (
                  <p className="text-sm text-slate-500">No service category data for this range.</p>
                ) : (
                  <div className="space-y-2">
                    {summary.category_breakdown.map((item, idx) => (
                      <div
                        key={`${item.staff_name}-${item.category_name}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs sm:text-sm"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{item.staff_name}</span>{' '}
                          <span className="text-slate-500">&middot; {item.category_name}</span>
                        </div>
                        <div className="text-right">
                          <span className="font-semibold text-slate-900">{formatINR(item.revenue)}</span>
                          <span className="ml-2 text-xs text-slate-500">({item.services})</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Staff-wise Payment Method Split</CardTitle>
              </CardHeader>
              <CardContent>
                {summary.payment_breakdown.length === 0 ? (
                  <p className="text-sm text-slate-500">No payment split data for this range.</p>
                ) : (
                  <div className="space-y-2">
                    {summary.payment_breakdown.map((item, idx) => (
                      <div
                        key={`${item.staff_name}-${item.method}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs sm:text-sm"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{item.staff_name}</span>{' '}
                          <Badge variant="secondary" className="ml-1 text-[10px]">
                            {formatPaymentMethod(item.method)}
                          </Badge>
                        </div>
                        <div className="text-right">
                          <span className="font-semibold text-slate-900">{formatINR(item.revenue)}</span>
                          <span className="ml-2 text-xs text-slate-500">({item.services})</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
