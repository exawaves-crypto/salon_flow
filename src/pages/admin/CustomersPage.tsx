import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ContactRound,
  Eye,
  IndianRupee,
  Loader2,
  Phone,
  Repeat,
  Search,
  Users,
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
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import {
  getCustomerSummaryStats,
  getCustomerTransactions,
  listCustomers,
  updateCustomerDetails,
} from '@/services/customerService';
import type { Customer, CustomerTransactionItem } from '@/types/database';
import { formatINR, formatISTDate, formatPaymentMethod } from '@/utils/format';

const PAGE_SIZE = 20;

export function CustomersPage() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({
    totalCustomers: 0,
    repeatCustomers: 0,
    totalCustomerRevenue: 0,
  });
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [sortBy, setSortBy] = useState<'last_visit_date' | 'visit_count' | 'total_spent'>(
    'last_visit_date',
  );
  const [page, setPage] = useState(1);

  // Inspect & edit modal
  const [selected, setSelected] = useState<Customer | null>(null);
  const [history, setHistory] = useState<CustomerTransactionItem[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [saving, setSaving] = useState(false);

  const requestSeqRef = useRef(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadStats = useCallback(async () => {
    try {
      const statsRes = await getCustomerSummaryStats();
      setStats(statsRes);
    } catch {
      // Non-fatal stats background refresh
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setLoadError(null);
    try {
      const listRes = await listCustomers({
        search: debouncedSearch,
        sortBy,
        sortOrder: 'desc',
        page,
        pageSize: PAGE_SIZE,
      });
      if (requestSeqRef.current !== seq) return;
      setCustomers(listRes.rows);
      setTotal(listRes.total);
    } catch (err) {
      if (requestSeqRef.current !== seq) return;
      const msg = err instanceof Error ? err.message : 'Failed to load customers';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      if (requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, sortBy, page]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const refreshCustomers = useCallback(async () => {
    await Promise.all([loadStats(), loadCustomers()]);
  }, [loadStats, loadCustomers]);

  useRefreshSignal(refreshCustomers);

  const openCustomerModal = async (cust: Customer) => {
    setSelected(cust);
    setEditName(cust.full_name || '');
    setEditPhone(cust.phone_display);
    setLoadingHistory(true);
    try {
      const rows = await getCustomerTransactions(cust.id);
      setHistory(rows);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load customer visit history');
      setHistory([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleSaveCustomer = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await updateCustomerDetails(selected.id, {
        full_name: editName,
        phone_display: editPhone,
      });
      setSelected(updated);
      toast.success('Customer profile updated');
      await loadCustomers();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update customer');
    } finally {
      setSaving(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <ContactRound className="h-5 w-5 text-primary" />
          Customer Directory
        </h2>
        <p className="text-sm text-slate-500">
          Automatically built from unique customer phone numbers on income entries.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          title="Tracked Customers"
          value={String(stats.totalCustomers)}
          subtitle="Unique phone profiles"
          icon={Users}
          tone="indigo"
        />
        <StatCard
          title="Repeat Visitors"
          value={String(stats.repeatCustomers)}
          subtitle="Customers with 2+ visits"
          icon={Repeat}
          tone="emerald"
        />
        <StatCard
          title="Tracked Customer Revenue"
          value={formatINR(stats.totalCustomerRevenue)}
          subtitle="Cumulative spend across visits"
          icon={IndianRupee}
          tone="default"
        />
      </div>

      {/* Search & Sort Bar */}
      <Card>
        <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4">
          <div className="relative sm:col-span-2">
            <Search aria-hidden="true" className="absolute left-3 top-3.5 sm:top-2.5 h-4 w-4 text-slate-500" />
            <Input
              aria-label="Search customers by name or phone number"
              placeholder="Search by customer name or phone number..."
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
                aria-label="Clear customer search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <Select
            value={sortBy}
            onValueChange={(v) => {
              setSortBy(v as typeof sortBy);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="Sort customers">
              <SelectValue placeholder="Sort by" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="last_visit_date">Most Recent Visit</SelectItem>
              <SelectItem value="visit_count">Most Visits</SelectItem>
              <SelectItem value="total_spent">Highest Spend</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Customer Table */}
      <Card>
        <CardContent className="p-0">
          {loading && customers.length === 0 ? (
            <LoadingState label="Loading customers..." />
          ) : loadError ? (
            <div className="p-6">
              <ErrorState
                title="Failed to load customers"
                description={loadError}
                onRetry={loadCustomers}
              />
            </div>
          ) : customers.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No customers found"
                description="Customers appear automatically whenever an income transaction includes a phone number."
                action={
                  search ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setSearch('');
                        setPage(1);
                      }}
                    >
                      Clear Search
                    </Button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : undefined}>
              {/* Mobile / Tablet Card View (< xl) */}
              <div className="divide-y divide-slate-100 xl:hidden">
                {customers.map((c) => (
                  <div key={c.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {c.full_name || <span className="text-slate-400 italic">Unnamed</span>}
                        </p>
                        <p className="font-mono text-xs text-slate-600 inline-flex items-center gap-1 mt-0.5">
                          <Phone className="h-3 w-3 text-slate-400" />
                          {c.phone_display}
                        </p>
                      </div>
                      <Badge variant={c.visit_count > 1 ? 'success' : 'secondary'}>
                        {c.visit_count} {c.visit_count === 1 ? 'visit' : 'visits'}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-emerald-700 text-sm">
                        {formatINR(c.total_spent)}
                      </span>
                      <span>
                        Last: {formatISTDate(c.last_visit_date)}
                        {c.last_category?.name ? ` · ${c.last_category.name}` : ''}
                      </span>
                    </div>

                    <div className="flex justify-end">
                      <Button size="sm" variant="outline" onClick={() => openCustomerModal(c)}>
                        <Eye className="h-3.5 w-3.5" /> Inspect
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop Table View (>= xl) */}
              <div className="hidden xl:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Customer</TableHead>
                      <TableHead>Phone Number</TableHead>
                      <TableHead>Visits</TableHead>
                      <TableHead>Total Spent</TableHead>
                      <TableHead>Last Visit</TableHead>
                      <TableHead>Last Service</TableHead>
                      <TableHead>Preferred Payment</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {customers.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="font-semibold text-slate-900">
                          {c.full_name || <span className="text-slate-400 italic">Unnamed</span>}
                        </TableCell>
                        <TableCell className="font-mono text-xs whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <Phone className="h-3.5 w-3.5 text-slate-400" />
                            {c.phone_display}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={c.visit_count > 1 ? 'success' : 'secondary'}>
                            {c.visit_count} {c.visit_count === 1 ? 'visit' : 'visits'}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-semibold text-emerald-700 whitespace-nowrap">
                          {formatINR(c.total_spent)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatISTDate(c.last_visit_date)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {c.last_category?.name || '—'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {c.last_payment_method ? formatPaymentMethod(c.last_payment_method) : '—'}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button size="sm" variant="outline" onClick={() => openCustomerModal(c)}>
                            <Eye className="h-3.5 w-3.5" /> Inspect
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm text-slate-600">
                <span>
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of{' '}
                  {total} customers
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
            </div>
          )}
        </CardContent>
      </Card>

      {/* Customer Detail & History Modal */}
      <Dialog open={Boolean(selected)} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {selected?.full_name || 'Customer'} ({selected?.phone_display})
            </DialogTitle>
            <DialogDescription>
              {selected?.visit_count} recorded {selected?.visit_count === 1 ? 'visit' : 'visits'} ·
              Total spent: {formatINR(selected?.total_spent)}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 p-4 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Edit Customer Profile
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="cust-edit-name">Customer Name</Label>
                  <Input
                    id="cust-edit-name"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Customer name"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="cust-edit-phone">Phone Number</Label>
                  <Input
                    id="cust-edit-phone"
                    type="tel"
                    inputMode="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="10-digit phone"
                  />
                </div>
              </div>
              <Button size="sm" onClick={handleSaveCustomer} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Customer Details'}
              </Button>
            </div>

            <div>
              <h4 className="text-sm font-semibold text-slate-900 mb-2">Visit & Service History</h4>
              {loadingHistory ? (
                <LoadingState label="Loading visit history..." />
              ) : history.length === 0 ? (
                <EmptyState title="No active visit history found" />
              ) : (
                <>
                  {/* Mobile History Cards (< md) */}
                  <div className="space-y-2.5 md:hidden">
                    {history.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {item.transaction_number}
                          </span>
                          <span className="font-bold text-emerald-700">{formatINR(item.amount)}</span>
                        </div>
                        <p className="text-slate-800 font-medium break-words">
                          {item.category_name ? `${item.category_name} — ` : ''}
                          {item.description}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                          <span>
                            {formatISTDate(item.transaction_date)} &middot;{' '}
                            {formatPaymentMethod(item.payment_method)}
                          </span>
                          {item.staff_name && <span>Staff: {item.staff_name}</span>}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop History Table (>= md) */}
                  <div className="hidden md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>ID</TableHead>
                          <TableHead>Date</TableHead>
                          <TableHead>Service</TableHead>
                          <TableHead>Description</TableHead>
                          <TableHead>Payment</TableHead>
                          <TableHead>Staff</TableHead>
                          <TableHead className="text-right">Amount</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {history.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="font-mono text-xs">{item.transaction_number}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              {formatISTDate(item.transaction_date)}
                            </TableCell>
                            <TableCell>{item.category_name || '—'}</TableCell>
                            <TableCell className="max-w-[180px] truncate">{item.description}</TableCell>
                            <TableCell>{formatPaymentMethod(item.payment_method)}</TableCell>
                            <TableCell className="text-xs text-slate-600">
                              {item.staff_name || '—'}
                            </TableCell>
                            <TableCell className="text-right font-semibold text-emerald-700">
                              {formatINR(item.amount)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
