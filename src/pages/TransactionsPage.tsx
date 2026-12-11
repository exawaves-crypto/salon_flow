import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  Download,
  Edit,
  Eye,
  FileSpreadsheet,
  FileText,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import {
  AdminEditTransactionDialog,
  AdminSoftDeleteDialog,
  ReceptionistDeleteRequestDialog,
  ReceptionistEditRequestDialog,
  ViewTransactionDialog,
} from '@/components/transactions/TransactionActionModals';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { listPendingRequestMap } from '@/services/approvalService';
import { listCategories } from '@/services/categoryService';
import { exportTransactions } from '@/services/exportService';
import { listAllStaff } from '@/services/receptionistService';
import { listAllTransactionsForExport, listTransactions } from '@/services/transactionService';
import type {
  ApprovalRequestType,
  Category,
  PaymentMethod,
  Profile,
  Transaction,
  TransactionType,
} from '@/types/database';
import { formatINR, formatISTDate, formatPaymentMethod, toISTDateString } from '@/utils/format';
import { buildWhatsAppShareUrl, transactionToBillReceipt } from '@/utils/whatsappBill';

const PAGE_SIZE = 15;

export function TransactionsPage() {
  const { profile, salonSettings } = useAuth();
  const isAdmin = profile?.role === 'ADMIN';

  const [rows, setRows] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingMap, setPendingMap] = useState<Record<string, ApprovalRequestType>>({});
  const [loading, setLoading] = useState(true);
  const [categories, setCategories] = useState<Category[]>([]);
  const [staff, setStaff] = useState<Profile[]>([]);

  // Filters
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [typeFilter, setTypeFilter] = useState<TransactionType | 'ALL'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState<PaymentMethod | 'ALL'>('ALL');
  const [receptionistFilter, setReceptionistFilter] = useState('ALL');
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [sortBy, setSortBy] = useState<'transaction_date' | 'amount' | 'created_at'>('transaction_date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);

  // Modals
  const [viewTx, setViewTx] = useState<Transaction | null>(null);
  const [editTx, setEditTx] = useState<Transaction | null>(null);
  const [deleteTx, setDeleteTx] = useState<Transaction | null>(null);

  useEffect(() => {
    listCategories(undefined, isAdmin)
      .then(setCategories)
      .catch(() => {});
    if (isAdmin) {
      listAllStaff()
        .then(setStaff)
        .catch(() => {});
    }
  }, [isAdmin]);

  const requestSeqRef = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchTransactions = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const [res, pending] = await Promise.all([
        listTransactions({
          search: debouncedSearch,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          transactionType: typeFilter,
          categoryId: categoryFilter,
          paymentMethod: paymentFilter,
          createdBy: isAdmin ? receptionistFilter : undefined,
          includeDeleted: isAdmin ? includeDeleted : false,
          sortBy,
          sortOrder,
          page,
          pageSize: PAGE_SIZE,
        }),
        listPendingRequestMap().catch(() => ({} as Record<string, ApprovalRequestType>)),
      ]);
      if (requestSeqRef.current !== seq) return;
      if (res.rows.length === 0 && res.total > 0 && page > 1) {
        const lastValidPage = Math.max(1, Math.ceil(res.total / PAGE_SIZE));
        setPage(lastValidPage);
        return;
      }
      setRows(res.rows);
      setTotal(res.total);
      setPendingMap(pending);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : 'Failed to load transactions';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [
    debouncedSearch,
    startDate,
    endDate,
    typeFilter,
    categoryFilter,
    paymentFilter,
    isAdmin,
    receptionistFilter,
    includeDeleted,
    sortBy,
    sortOrder,
    page,
  ]);

  const resetAllFilters = () => {
    setSearch('');
    setStartDate('');
    setEndDate('');
    setTypeFilter('ALL');
    setCategoryFilter('ALL');
    setPaymentFilter('ALL');
    setReceptionistFilter('ALL');
    setIncludeDeleted(false);
    setPage(1);
  };

  useEffect(() => {
    fetchTransactions();
  }, [fetchTransactions]);

  useRefreshSignal(fetchTransactions);

  const handleSort = (column: 'transaction_date' | 'amount') => {
    if (sortBy === column) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortOrder('desc');
    }
    setPage(1);
  };

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    setExporting(true);
    try {
      const allRows = await listAllTransactionsForExport({
        search,
        startDate: startDate || undefined,
        endDate: endDate || undefined,
        transactionType: typeFilter,
        categoryId: categoryFilter,
        paymentMethod: paymentFilter,
        createdBy: isAdmin ? receptionistFilter : undefined,
        includeDeleted: isAdmin ? includeDeleted : false,
        sortBy,
        sortOrder,
      });
      if (allRows.length === 0) {
        toast.info('No transactions to export for current filters.');
        return;
      }
      await exportTransactions(format, allRows, {
        salon: salonSettings,
        title: 'Income & Expense Transactions',
        dateRangeLabel:
          startDate || endDate
            ? `${startDate || 'Start'} to ${endDate || 'Present'}`
            : 'All Dates',
        fileNameBase: `salonflow-transactions-${toISTDateString()}`,
      });
      if (allRows.length >= 5000) {
        toast.warning(
          'Export capped at 5,000 rows. Narrow your date range or filters to export earlier records.',
        );
      } else {
        toast.success(`Exported ${allRows.length} transactions as ${format.toUpperCase()}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {isAdmin ? 'All Salon Transactions' : 'My Transactions'}
          </h2>
          <p className="text-sm text-slate-500">
            {isAdmin
              ? 'View, filter, edit, soft-delete, and export all income and expense records.'
              : 'View your submitted entries or request edits/deletions from an Admin.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="emerald" asChild>
            <Link to="/income/new">
              <Plus className="h-4 w-4" />
              Add Income
            </Link>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to="/expenses/new">
              <Plus className="h-4 w-4" />
              Add Expense
            </Link>
          </Button>
          {isAdmin && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={exporting}
                onClick={() => handleExport('csv')}
              >
                <Download className="h-4 w-4" />
                CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={exporting}
                onClick={() => handleExport('xlsx')}
              >
                <FileSpreadsheet className="h-4 w-4" />
                XLSX
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={exporting}
                onClick={() => handleExport('pdf')}
              >
                <FileText className="h-4 w-4" />
                PDF
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Filters Card */}
      <Card>
        <CardHeader className="pb-3 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-semibold text-slate-700">Search &amp; Filters</CardTitle>
          <Button variant="ghost" size="sm" onClick={resetAllFilters}>
            Reset Filters
          </Button>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
          <div className="space-y-1 sm:col-span-2 lg:col-span-4">
            <Label htmlFor="tx-search" className="text-xs text-slate-600">
              Keyword Search
            </Label>
            <div className="relative">
              <Search aria-hidden="true" className="absolute left-3 top-3.5 sm:top-2.5 h-4 w-4 text-slate-500" />
              <Input
                id="tx-search"
                placeholder="Search ID, customer, phone, description..."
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
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1 lg:col-span-2">
            <Label htmlFor="tx-type" className="text-xs text-slate-600">
              Type
            </Label>
            <Select
              value={typeFilter}
              onValueChange={(v) => {
                setTypeFilter(v as TransactionType | 'ALL');
                setCategoryFilter('ALL');
                setPage(1);
              }}
            >
              <SelectTrigger id="tx-type">
                <SelectValue placeholder="All Types" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Types</SelectItem>
                <SelectItem value="INCOME">Income Only</SelectItem>
                <SelectItem value="EXPENSE">Expense Only</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="tx-category" className="text-xs text-slate-600">
              Category
            </Label>
            <Select
              value={categoryFilter}
              onValueChange={(v) => {
                setCategoryFilter(v);
                setPage(1);
              }}
            >
              <SelectTrigger id="tx-category">
                <SelectValue placeholder="All Categories" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Categories</SelectItem>
                {categories
                  .filter((c) => typeFilter === 'ALL' || c.category_type === typeFilter)
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} ({c.category_type === 'INCOME' ? 'Inc' : 'Exp'})
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="tx-payment" className="text-xs text-slate-600">
              Payment Method
            </Label>
            <Select
              value={paymentFilter}
              onValueChange={(v) => {
                setPaymentFilter(v as PaymentMethod | 'ALL');
                setPage(1);
              }}
            >
              <SelectTrigger id="tx-payment">
                <SelectValue placeholder="All Payments" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Payment Methods</SelectItem>
                <SelectItem value="CASH">Cash</SelectItem>
                <SelectItem value="UPI">UPI</SelectItem>
                <SelectItem value="CARD">Card</SelectItem>
                <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                <SelectItem value="OTHER">Other</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="tx-start-date" className="text-xs text-slate-600">
              From Date
            </Label>
            <Input
              id="tx-start-date"
              type="date"
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                setPage(1);
              }}
              aria-label="Start date"
            />
          </div>

          <div className="space-y-1 lg:col-span-3">
            <Label htmlFor="tx-end-date" className="text-xs text-slate-600">
              To Date
            </Label>
            <Input
              id="tx-end-date"
              type="date"
              value={endDate}
              onChange={(e) => {
                setEndDate(e.target.value);
                setPage(1);
              }}
              aria-label="End date"
            />
          </div>

          {isAdmin && (
            <div className="space-y-1 lg:col-span-3">
              <Label htmlFor="tx-staff-filter" className="text-xs text-slate-600">
                Staff Member
              </Label>
              <Select
                value={receptionistFilter}
                onValueChange={(v) => {
                  setReceptionistFilter(v);
                  setPage(1);
                }}
              >
                <SelectTrigger id="tx-staff-filter">
                  <SelectValue placeholder="All Staff" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Staff Members</SelectItem>
                  {staff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.full_name} ({s.role})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {isAdmin && (
            <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer px-1 py-2 lg:col-span-3">
              <input
                type="checkbox"
                checked={includeDeleted}
                onChange={(e) => {
                  setIncludeDeleted(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-slate-300 text-primary focus:ring-primary"
              />
              Include soft-deleted
            </label>
          )}
        </CardContent>
      </Card>

      {/* Transactions Table */}
      <Card>
        <CardContent className="p-0">
          {loading && rows.length === 0 ? (
            <LoadingState label="Loading transactions..." />
          ) : loadError ? (
            <div className="p-6">
              <ErrorState
                title="Failed to load transactions"
                description={loadError}
                onRetry={fetchTransactions}
              />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No transactions found"
                description="Try adjusting your search or date filters, or add a new income or expense entry."
                action={
                  <Button type="button" size="sm" variant="outline" onClick={resetAllFilters}>
                    Reset Filters
                  </Button>
                }
              />
            </div>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
              {/* Mobile / Tablet Card View (< xl) */}
              <div className="divide-y divide-slate-100 xl:hidden">
                {rows.map((tx) => (
                  <div
                    key={tx.id}
                    className={`p-4 space-y-2.5 ${tx.is_deleted ? 'opacity-60 bg-slate-50' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-slate-900">
                          {tx.transaction_number}
                        </span>
                        <Badge variant={tx.transaction_type === 'INCOME' ? 'success' : 'destructive'}>
                          {tx.transaction_type}
                        </Badge>
                        {tx.is_deleted ? (
                          <Badge variant="secondary">Deleted</Badge>
                        ) : pendingMap[tx.id] ? (
                          <Badge variant="warning">
                            Pending {pendingMap[tx.id] === 'EDIT' ? 'Edit' : 'Delete'}
                          </Badge>
                        ) : null}
                      </div>
                      <span
                        className={`font-bold text-sm whitespace-nowrap ${
                          tx.transaction_type === 'INCOME' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatINR(tx.amount)}
                      </span>
                    </div>

                    <div>
                      {tx.customer_name && (
                        <p className="text-xs font-semibold text-slate-900">{tx.customer_name}</p>
                      )}
                      <p className="text-sm text-slate-700">{tx.description}</p>
                      {tx.staff_assignments && tx.staff_assignments.length > 0 && (
                        <p className="mt-0.5 text-[11px] font-medium text-indigo-700">
                          Staff: {tx.staff_assignments.map((s) => s.full_name).join(', ')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {tx.category?.name || '—'} &middot; {formatPaymentMethod(tx.payment_method)}
                      </span>
                      <span>
                        {formatISTDate(tx.transaction_date)} &middot; {tx.creator?.full_name || '—'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                      <Button size="sm" variant="outline" onClick={() => setViewTx(tx)}>
                        <Eye className="h-3.5 w-3.5" /> View
                      </Button>
                      {!tx.is_deleted && tx.transaction_type === 'INCOME' && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                          asChild
                        >
                          <a
                            href={buildWhatsAppShareUrl(
                              transactionToBillReceipt(tx),
                              salonSettings,
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                          </a>
                        </Button>
                      )}
                      {!tx.is_deleted && (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!isAdmin && Boolean(pendingMap[tx.id])}
                            onClick={() => setEditTx(tx)}
                          >
                            <Edit className="h-3.5 w-3.5 text-indigo-600" />{' '}
                            {isAdmin ? 'Edit' : 'Req Edit'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!isAdmin && Boolean(pendingMap[tx.id])}
                            onClick={() => setDeleteTx(tx)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-600" />{' '}
                            {isAdmin ? 'Delete' : 'Req Del'}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table View (>= xl) */}
              <div className="hidden xl:block">
                <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Transaction ID</TableHead>
                    <TableHead
                      aria-sort={
                        sortBy === 'transaction_date'
                          ? sortOrder === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('transaction_date')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Date
                        {sortBy === 'transaction_date' ? (
                          sortOrder === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-primary" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 text-primary" />
                          )
                        ) : (
                          <ArrowDownUp className="h-3 w-3 opacity-60" />
                        )}
                      </button>
                    </TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Customer / Description</TableHead>
                    <TableHead
                      aria-sort={
                        sortBy === 'amount'
                          ? sortOrder === 'asc'
                            ? 'ascending'
                            : 'descending'
                          : 'none'
                      }
                    >
                      <button
                        type="button"
                        onClick={() => handleSort('amount')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Amount
                        {sortBy === 'amount' ? (
                          sortOrder === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-primary" />
                          ) : (
                            <ArrowDown className="h-3.5 w-3.5 text-primary" />
                          )
                        ) : (
                          <ArrowDownUp className="h-3 w-3 opacity-60" />
                        )}
                      </button>
                    </TableHead>
                    <TableHead>Payment</TableHead>
                    <TableHead>Created By</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((tx) => (
                    <TableRow key={tx.id} className={tx.is_deleted ? 'opacity-60 bg-slate-50' : ''}>
                      <TableCell className="font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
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
                      <TableCell className="whitespace-nowrap">{tx.category?.name || '—'}</TableCell>
                      <TableCell className="max-w-[240px]">
                        {tx.customer_name && (
                          <p className="text-xs font-semibold text-slate-900 truncate">
                            {tx.customer_name}
                          </p>
                        )}
                        <p className="text-sm text-slate-600 truncate">{tx.description}</p>
                        {tx.staff_assignments && tx.staff_assignments.length > 0 && (
                          <p className="text-[11px] font-medium text-indigo-700 truncate">
                            Staff: {tx.staff_assignments.map((s) => s.full_name).join(', ')}
                          </p>
                        )}
                      </TableCell>
                      <TableCell
                        className={`font-semibold whitespace-nowrap ${
                          tx.transaction_type === 'INCOME' ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {formatINR(tx.amount)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatPaymentMethod(tx.payment_method)}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-slate-600">
                        {tx.creator?.full_name || '—'}
                      </TableCell>
                      <TableCell>
                        {tx.is_deleted ? (
                          <Badge variant="secondary">Deleted</Badge>
                        ) : pendingMap[tx.id] ? (
                          <Badge variant="warning">
                            Pending {pendingMap[tx.id] === 'EDIT' ? 'Edit' : 'Delete'}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-200 text-emerald-700">
                            Active
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="View Details"
                            aria-label={`View details for ${tx.transaction_number}`}
                            onClick={() => setViewTx(tx)}
                          >
                            <Eye className="h-4 w-4 text-slate-600" />
                          </Button>
                          {!tx.is_deleted && tx.transaction_type === 'INCOME' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              asChild
                              title={
                                tx.customer_phone
                                  ? `Send bill to ${tx.customer_phone} on WhatsApp`
                                  : 'Share bill on WhatsApp'
                              }
                            >
                              <a
                                href={buildWhatsAppShareUrl(
                                  transactionToBillReceipt(tx),
                                  salonSettings,
                                )}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Send WhatsApp bill for ${tx.transaction_number}`}
                              >
                                <MessageCircle className="h-4 w-4 text-emerald-600" />
                              </a>
                            </Button>
                          )}
                          {!tx.is_deleted && (
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={!isAdmin && Boolean(pendingMap[tx.id])}
                                aria-label={
                                  isAdmin
                                    ? `Edit transaction ${tx.transaction_number}`
                                    : `Request edit for ${tx.transaction_number}`
                                }
                                title={
                                  !isAdmin && pendingMap[tx.id]
                                    ? 'Approval request already pending'
                                    : isAdmin
                                      ? 'Edit Transaction'
                                      : 'Request Edit'
                                }
                                onClick={() => setEditTx(tx)}
                              >
                                <Edit className="h-4 w-4 text-indigo-600" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                disabled={!isAdmin && Boolean(pendingMap[tx.id])}
                                aria-label={
                                  isAdmin
                                    ? `Soft delete ${tx.transaction_number}`
                                    : `Request delete for ${tx.transaction_number}`
                                }
                                title={
                                  !isAdmin && pendingMap[tx.id]
                                    ? 'Approval request already pending'
                                    : isAdmin
                                      ? 'Soft Delete'
                                      : 'Request Delete'
                                }
                                onClick={() => setDeleteTx(tx)}
                              >
                                <Trash2 className="h-4 w-4 text-rose-600" />
                              </Button>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                <p>
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of{' '}
                  {total} records
                </p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Previous
                  </Button>
                  <span className="text-xs font-medium">
                    Page {page} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Modals */}
      <ViewTransactionDialog
        transaction={viewTx}
        salon={salonSettings}
        open={Boolean(viewTx)}
        onOpenChange={(open) => !open && setViewTx(null)}
      />

      {isAdmin && profile ? (
        <>
          <AdminEditTransactionDialog
            transaction={editTx}
            categories={categories}
            adminId={profile.id}
            open={Boolean(editTx)}
            onOpenChange={(open) => !open && setEditTx(null)}
            onSuccess={fetchTransactions}
          />
          <AdminSoftDeleteDialog
            transaction={deleteTx}
            open={Boolean(deleteTx)}
            onOpenChange={(open) => !open && setDeleteTx(null)}
            onSuccess={fetchTransactions}
          />
        </>
      ) : (
        <>
          <ReceptionistEditRequestDialog
            transaction={editTx}
            categories={categories}
            open={Boolean(editTx)}
            onOpenChange={(open) => !open && setEditTx(null)}
            onSuccess={fetchTransactions}
          />
          <ReceptionistDeleteRequestDialog
            transaction={deleteTx}
            open={Boolean(deleteTx)}
            onOpenChange={(open) => !open && setDeleteTx(null)}
            onSuccess={fetchTransactions}
          />
        </>
      )}
    </div>
  );
}
