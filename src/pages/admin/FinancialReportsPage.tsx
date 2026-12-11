import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { listCategories } from '@/services/categoryService';
import { getFinancialReportSummary } from '@/services/dashboardService';
import { exportFinancialReport } from '@/services/exportService';
import { listAllStaff } from '@/services/receptionistService';
import type {
  Category,
  FinancialReportSummary,
  PaymentMethod,
  Profile,
  TransactionType,
} from '@/types/database';
import {
  buildFinancialYearQuarters,
  formatCompactINR,
  formatFinancialYearShortLabel,
  formatINR,
  formatISTDate,
  formatPaymentMethod,
  getFinancialYearRange,
  getFinancialYearStartYear,
  getPresetDateRange,
  getRecentFinancialYears,
  toISTDateString,
} from '@/utils/format';

type ReportTab = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'financialYear' | 'custom';

export function FinancialReportsPage() {
  const { salonSettings } = useAuth();
  const [tab, setTab] = useState<ReportTab>('monthly');
  const [selectedFyStartYear, setSelectedFyStartYear] = useState<number>(() =>
    getFinancialYearStartYear(),
  );
  const recentFinancialYears = getRecentFinancialYears(5);
  const currentFyStartYear = getFinancialYearStartYear();
  const defaultMonth = getPresetDateRange('thisMonth');
  const [startDate, setStartDate] = useState(defaultMonth.startDate);
  const [endDate, setEndDate] = useState(defaultMonth.endDate);
  const [typeFilter, setTypeFilter] = useState<TransactionType | 'ALL'>('ALL');
  const [categoryId, setCategoryId] = useState('ALL');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod | 'ALL'>('ALL');
  const [receptionistId, setReceptionistId] = useState('ALL');

  const [categories, setCategories] = useState<Category[]>([]);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [report, setReport] = useState<FinancialReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    listCategories(undefined, true).then(setCategories).catch(() => {});
    listAllStaff().then(setStaff).catch(() => {});
  }, []);

  const handleTabChange = (nextTab: ReportTab) => {
    setTab(nextTab);
    const today = toISTDateString();
    if (nextTab === 'daily') {
      setStartDate(today);
      setEndDate(today);
    } else if (nextTab === 'weekly') {
      const r = getPresetDateRange('last7');
      setStartDate(r.startDate);
      setEndDate(r.endDate);
    } else if (nextTab === 'monthly') {
      const r = getPresetDateRange('thisMonth');
      setStartDate(r.startDate);
      setEndDate(r.endDate);
    } else if (nextTab === 'yearly') {
      const r = getPresetDateRange('thisYear');
      setStartDate(r.startDate);
      setEndDate(r.endDate);
    } else if (nextTab === 'financialYear') {
      const fyRange = getFinancialYearRange(
        selectedFyStartYear,
        new Date(),
        selectedFyStartYear === currentFyStartYear,
      );
      setStartDate(fyRange.startDate);
      setEndDate(fyRange.endDate);
    }
  };

  const handleFinancialYearChange = (fyYearStr: string) => {
    const fyYear = Number(fyYearStr);
    setSelectedFyStartYear(fyYear);
    setTab('financialYear');
    const fyRange = getFinancialYearRange(fyYear, new Date(), fyYear === currentFyStartYear);
    setStartDate(fyRange.startDate);
    setEndDate(fyRange.endDate);
  };

  const invalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadReport = useCallback(async () => {
    if (!startDate || !endDate || startDate > endDate) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await getFinancialReportSummary({
        startDate,
        endDate,
        transactionType: typeFilter,
        categoryId,
        paymentMethod,
        receptionistId,
      });
      setReport(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load financial report';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, typeFilter, categoryId, paymentMethod, receptionistId]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  useRefreshSignal(loadReport);

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    if (!report) return;
    setExporting(true);
    try {
      const fySlug = formatFinancialYearShortLabel(selectedFyStartYear)
        .toLowerCase()
        .replace(/\s+/g, '-');
      const reportTitle =
        tab === 'financialYear'
          ? `Financial Report (${formatFinancialYearShortLabel(selectedFyStartYear)})`
          : `Financial Report (${tab.toUpperCase()})`;
      const reportFileSlug = tab === 'financialYear' ? fySlug : tab;

      await exportFinancialReport(format, report, {
        salon: salonSettings,
        title: reportTitle,
        dateRangeLabel: `${formatISTDate(startDate)} to ${formatISTDate(endDate)}`,
        fileNameBase: `salonflow-report-${reportFileSlug}-${startDate}-to-${endDate}`,
        quarters:
          tab === 'financialYear'
            ? buildFinancialYearQuarters(selectedFyStartYear, report.monthly)
            : undefined,
      });
      toast.success(`Exported report as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Financial Reports</h2>
          <p className="text-sm text-slate-500">
            Database-aggregated revenue, expense, and profit reports excluding soft-deleted records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={exporting || !report} onClick={() => handleExport('csv')}>
            <Download className="h-4 w-4" /> CSV
          </Button>
          <Button size="sm" variant="outline" disabled={exporting || !report} onClick={() => handleExport('xlsx')}>
            <FileSpreadsheet className="h-4 w-4" /> XLSX
          </Button>
          <Button size="sm" variant="outline" disabled={exporting || !report} onClick={() => handleExport('pdf')}>
            <FileText className="h-4 w-4" /> PDF
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(v) => handleTabChange(v as ReportTab)}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="daily">Daily</TabsTrigger>
            <TabsTrigger value="weekly">Weekly</TabsTrigger>
            <TabsTrigger value="monthly">Monthly</TabsTrigger>
            <TabsTrigger value="yearly">Yearly</TabsTrigger>
            <TabsTrigger value="financialYear">Financial Year</TabsTrigger>
            <TabsTrigger value="custom">Custom</TabsTrigger>
          </TabsList>
        </Tabs>

        {tab === 'financialYear' && (
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <Label htmlFor="report-fy-select" className="text-xs font-medium text-slate-600 whitespace-nowrap">
              Select FY (Apr–Mar):
            </Label>
            <Select value={String(selectedFyStartYear)} onValueChange={handleFinancialYearChange}>
              <SelectTrigger id="report-fy-select" className="w-full sm:w-[240px] bg-white">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {recentFinancialYears.map((fy) => (
                  <SelectItem key={fy.startYear} value={String(fy.startYear)}>
                    {fy.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 p-4">
          <div className="space-y-1">
            <Label htmlFor="report-from-date" className="text-xs text-slate-600">
              From Date
            </Label>
            <Input
              id="report-from-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setTab('custom');
                setStartDate(e.target.value);
              }}
              aria-label="Start Date"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-to-date" className="text-xs text-slate-600">
              To Date
            </Label>
            <Input
              id="report-to-date"
              type="date"
              value={endDate}
              onChange={(e) => {
                setTab('custom');
                setEndDate(e.target.value);
              }}
              aria-label="End Date"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="report-type" className="text-xs text-slate-600">
              Type
            </Label>
            <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as TransactionType | 'ALL')}>
              <SelectTrigger id="report-type">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Types</SelectItem>
                <SelectItem value="INCOME">Income</SelectItem>
                <SelectItem value="EXPENSE">Expense</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="report-category" className="text-xs text-slate-600">
              Category
            </Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="report-category">
                <SelectValue placeholder="Category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Categories</SelectItem>
                {categories.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({c.category_type === 'INCOME' ? 'Inc' : 'Exp'})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="report-payment" className="text-xs text-slate-600">
              Payment
            </Label>
            <Select value={paymentMethod} onValueChange={(v) => setPaymentMethod(v as PaymentMethod | 'ALL')}>
              <SelectTrigger id="report-payment">
                <SelectValue placeholder="Payment" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Payments</SelectItem>
                <SelectItem value="CASH">Cash</SelectItem>
                <SelectItem value="UPI">UPI</SelectItem>
                <SelectItem value="CARD">Card</SelectItem>
                <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                <SelectItem value="OTHER">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="report-staff" className="text-xs text-slate-600">
              Staff Member
            </Label>
            <Select value={receptionistId} onValueChange={setReceptionistId}>
              <SelectTrigger id="report-staff">
                <SelectValue placeholder="Staff" />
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
        </CardContent>
      </Card>

      {invalidDateRange ? (
        <EmptyState
          title="Invalid date range"
          description="Start date cannot be after end date. Adjust your filter dates to generate the report."
        />
      ) : loading ? (
        <LoadingState label="Generating report..." />
      ) : loadError || !report ? (
        <ErrorState
          title="Unable to generate report"
          description={loadError || 'Failed to retrieve financial summary.'}
          onRetry={loadReport}
        />
      ) : (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase text-slate-500">Total Income</p>
                <p className="mt-1 text-2xl font-bold text-emerald-700">
                  {formatINR(report.total_income)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase text-slate-500">Total Expenses</p>
                <p className="mt-1 text-2xl font-bold text-rose-700">
                  {formatINR(report.total_expenses)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase text-slate-500">Net Profit</p>
                <p
                  className={`mt-1 text-2xl font-bold ${
                    report.net_profit >= 0 ? 'text-slate-900' : 'text-rose-700'
                  }`}
                >
                  {formatINR(report.net_profit)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs font-medium uppercase text-slate-500">Transactions</p>
                <p className="mt-1 text-2xl font-bold text-slate-900">
                  {report.transaction_count}
                </p>
              </CardContent>
            </Card>
          </div>

          {/* Chart */}
          <Card>
            <CardHeader>
              <CardTitle>
                {tab === 'financialYear'
                  ? `${formatFinancialYearShortLabel(selectedFyStartYear)} Monthly Breakdown`
                  : tab === 'yearly'
                    ? 'Monthly Breakdown'
                    : 'Daily Income, Expenses & Profit'}
              </CardTitle>
              <CardDescription>
                {formatISTDate(report.start_date)} to {formatISTDate(report.end_date)}
              </CardDescription>
            </CardHeader>
            <CardContent className="h-72">
              {((tab === 'yearly' || tab === 'financialYear') ? report.monthly : report.daily).length === 0 ? (
                <EmptyState title="No financial activity in selected range" />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(tab === 'yearly' || tab === 'financialYear') ? report.monthly : report.daily}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis
                      dataKey={tab === 'yearly' || tab === 'financialYear' ? 'month' : 'date'}
                      tick={{ fontSize: 11 }}
                      interval="preserveStartEnd"
                      minTickGap={18}
                    />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={formatCompactINR} width={54} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Legend />
                    <Bar dataKey="income" name="Income (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses (₹)" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="profit" name="Profit (₹)" fill="#B88416" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {tab === 'financialYear' && (
            <Card>
              <CardHeader>
                <CardTitle>
                  {formatFinancialYearShortLabel(selectedFyStartYear)} Quarterly Breakdown (Q1–Q4)
                </CardTitle>
                <CardDescription>
                  Indian Financial Year quarters from 01 Apr {selectedFyStartYear} to 31 Mar{' '}
                  {selectedFyStartYear + 1}.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-slate-100 md:hidden">
                  {buildFinancialYearQuarters(selectedFyStartYear, report.monthly).map((q) => (
                    <div key={q.quarter} className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-slate-900">{q.label}</span>
                        <span className="text-slate-600">{q.count} entries</span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 pt-1">
                        <div>
                          <p className="text-slate-500">Income</p>
                          <p className="font-semibold text-emerald-700">{formatINR(q.income)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Expenses</p>
                          <p className="font-semibold text-rose-700">{formatINR(q.expenses)}</p>
                        </div>
                        <div>
                          <p className="text-slate-500">Net Profit</p>
                          <p className={`font-semibold ${q.profit >= 0 ? 'text-slate-900' : 'text-rose-700'}`}>
                            {formatINR(q.profit)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Quarter</TableHead>
                      <TableHead>Entries</TableHead>
                      <TableHead className="text-right">Income</TableHead>
                      <TableHead className="text-right">Expenses</TableHead>
                      <TableHead className="text-right">Net Profit</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {buildFinancialYearQuarters(selectedFyStartYear, report.monthly).map((q) => (
                      <TableRow key={q.quarter}>
                        <TableCell className="font-medium">{q.label}</TableCell>
                        <TableCell>{q.count}</TableCell>
                        <TableCell className="text-right text-emerald-700 font-medium">
                          {formatINR(q.income)}
                        </TableCell>
                        <TableCell className="text-right text-rose-700 font-medium">
                          {formatINR(q.expenses)}
                        </TableCell>
                        <TableCell
                          className={`text-right font-semibold ${
                            q.profit >= 0 ? 'text-slate-900' : 'text-rose-700'
                          }`}
                        >
                          {formatINR(q.profit)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Breakdown Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <CardHeader>
                <CardTitle>Service-wise Income</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {report.service_income.length === 0 ? (
                  <div className="p-5 text-sm text-slate-500">No service income recorded.</div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 md:hidden">
                      {report.service_income.map((s) => (
                        <div key={s.name} className="flex items-center justify-between gap-3 p-4 text-sm">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 break-words">{s.name}</p>
                            <p className="text-xs text-slate-500">{s.count} entries</p>
                          </div>
                          <span className="font-semibold text-emerald-700 shrink-0">
                            {formatINR(s.total)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Service</TableHead>
                            <TableHead>Entries</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.service_income.map((s) => (
                            <TableRow key={s.name}>
                              <TableCell className="font-medium">{s.name}</TableCell>
                              <TableCell>{s.count}</TableCell>
                              <TableCell className="text-right font-semibold text-emerald-700">
                                {formatINR(s.total)}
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

            <Card>
              <CardHeader>
                <CardTitle>Category-wise Expenses</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {report.category_expenses.length === 0 ? (
                  <div className="p-5 text-sm text-slate-500">No expenses recorded.</div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 md:hidden">
                      {report.category_expenses.map((e) => (
                        <div key={e.name} className="flex items-center justify-between gap-3 p-4 text-sm">
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 break-words">{e.name}</p>
                            <p className="text-xs text-slate-500">{e.count} entries</p>
                          </div>
                          <span className="font-semibold text-rose-700 shrink-0">
                            {formatINR(e.total)}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Category</TableHead>
                            <TableHead>Entries</TableHead>
                            <TableHead className="text-right">Total</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.category_expenses.map((e) => (
                            <TableRow key={e.name}>
                              <TableCell className="font-medium">{e.name}</TableCell>
                              <TableCell>{e.count}</TableCell>
                              <TableCell className="text-right font-semibold text-rose-700">
                                {formatINR(e.total)}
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

            <Card>
              <CardHeader>
                <CardTitle>Payment Method Breakdown</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {report.payment_breakdown.length === 0 ? (
                  <div className="p-5 text-sm text-slate-500">No payments recorded.</div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 md:hidden">
                      {report.payment_breakdown.map((p) => (
                        <div key={p.method} className="p-4 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-slate-900">
                              {formatPaymentMethod(p.method)}
                            </span>
                            <span className="text-slate-500">{p.count} entries</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-emerald-700 font-medium">In: {formatINR(p.income)}</span>
                            <span className="text-rose-700 font-medium">Out: {formatINR(p.expenses)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Method</TableHead>
                            <TableHead>Entries</TableHead>
                            <TableHead>Income</TableHead>
                            <TableHead>Expenses</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.payment_breakdown.map((p) => (
                            <TableRow key={p.method}>
                              <TableCell className="font-medium">
                                {formatPaymentMethod(p.method)}
                              </TableCell>
                              <TableCell>{p.count}</TableCell>
                              <TableCell className="text-emerald-700 font-medium">
                                {formatINR(p.income)}
                              </TableCell>
                              <TableCell className="text-rose-700 font-medium">
                                {formatINR(p.expenses)}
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

            <Card>
              <CardHeader>
                <CardTitle>Staff / Receptionist Summary</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {report.receptionist_breakdown.length === 0 ? (
                  <div className="p-5 text-sm text-slate-500">No staff entries recorded.</div>
                ) : (
                  <>
                    <div className="divide-y divide-slate-100 md:hidden">
                      {report.receptionist_breakdown.map((r) => (
                        <div key={r.id} className="p-4 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-sm text-slate-900">{r.name}</span>
                            <span className="text-slate-500">{r.count} entries</span>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-emerald-700 font-medium">In: {formatINR(r.income)}</span>
                            <span className="text-rose-700 font-medium">Out: {formatINR(r.expenses)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hidden md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Staff Member</TableHead>
                            <TableHead>Entries</TableHead>
                            <TableHead>Income</TableHead>
                            <TableHead>Expenses</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {report.receptionist_breakdown.map((r) => (
                            <TableRow key={r.id}>
                              <TableCell className="font-medium">{r.name}</TableCell>
                              <TableCell>{r.count}</TableCell>
                              <TableCell className="text-emerald-700 font-medium">
                                {formatINR(r.income)}
                              </TableCell>
                              <TableCell className="text-rose-700 font-medium">
                                {formatINR(r.expenses)}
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
        </>
      )}
    </div>
  );
}
