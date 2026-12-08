import { useCallback, useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Check,
  Copy,
  Loader2,
  Plus,
  Search,
  Sparkles,
  TicketPercent,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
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
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { discountCouponSchema } from '@/schemas';
import {
  createDiscountCoupon,
  deleteDiscountCoupon,
  generateRandomCouponCode,
  listDiscountCoupons,
  toggleDiscountCouponStatus,
} from '@/services/couponService';
import type { DiscountCoupon } from '@/types/database';
import { formatINR, formatISTDate, toISTDateString } from '@/utils/format';

type CouponFormValues = z.infer<typeof discountCouponSchema>;

export function DiscountCouponsPage() {
  const { profile } = useAuth();
  const [coupons, setCoupons] = useState<DiscountCoupon[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DiscountCoupon | null>(null);
  const [deleting, setDeleting] = useState(false);

  const form = useForm<CouponFormValues>({
    resolver: zodResolver(discountCouponSchema),
    defaultValues: {
      code: '',
      description: '',
      discount_type: 'FIXED',
      discount_value: '' as unknown as number,
      max_discount_amount: '' as unknown as null,
      min_bill_amount: 0,
      max_uses: '' as unknown as null,
      valid_until: '',
    },
  });

  const discountType = form.watch('discount_type');

  const [loadError, setLoadError] = useState<string | null>(null);

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await listDiscountCoupons();
      setCoupons(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load discount coupons';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  const handleAutoGenerateCode = () => {
    form.setValue('code', generateRandomCouponCode('SALON'), {
      shouldValidate: true,
      shouldDirty: true,
    });
  };

  const onCreateCoupon = async (values: CouponFormValues) => {
    setCreating(true);
    try {
      const created = await createDiscountCoupon({
        code: values.code,
        description: values.description || undefined,
        discount_type: values.discount_type,
        discount_value: Number(values.discount_value),
        max_discount_amount:
          values.discount_type === 'PERCENTAGE' ? values.max_discount_amount ?? null : null,
        min_bill_amount: Number(values.min_bill_amount ?? 0),
        max_uses: values.max_uses ?? null,
        valid_until: values.valid_until || null,
        created_by: profile?.id ?? null,
      });
      setCoupons((prev) => [created, ...prev]);
      toast.success(`Coupon ${created.code} generated`);
      form.reset({
        code: '',
        description: '',
        discount_type: 'FIXED',
        discount_value: '' as unknown as number,
        max_discount_amount: '' as unknown as null,
        min_bill_amount: 0,
        max_uses: '' as unknown as null,
        valid_until: '',
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create coupon');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyCode = async (coupon: DiscountCoupon) => {
    try {
      await navigator.clipboard.writeText(coupon.code);
      setCopiedId(coupon.id);
      toast.success(`Copied coupon code ${coupon.code}`);
      setTimeout(() => setCopiedId((curr) => (curr === coupon.id ? null : curr)), 2000);
    } catch {
      toast.error('Unable to copy code to clipboard');
    }
  };

  const handleToggle = async (coupon: DiscountCoupon, nextActive: boolean) => {
    setTogglingId(coupon.id);
    try {
      const updated = await toggleDiscountCouponStatus(coupon.id, nextActive);
      setCoupons((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      toast.success(`Coupon ${updated.code} ${nextActive ? 'activated' : 'disabled'}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update coupon status');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteDiscountCoupon(deleteTarget.id);
      setCoupons((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      toast.success(`Deleted coupon ${deleteTarget.code}`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete coupon');
    } finally {
      setDeleting(false);
    }
  };

  const todayIST = toISTDateString();
  const activeCount = coupons.filter(
    (c) =>
      c.is_active &&
      (!c.valid_until || c.valid_until >= todayIST) &&
      (c.max_uses === null || c.used_count < c.max_uses),
  ).length;
  const totalRedemptions = coupons.reduce((sum, c) => sum + Number(c.used_count || 0), 0);

  const filteredCoupons = coupons.filter((c) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      c.code.toLowerCase().includes(q) ||
      (c.description && c.description.toLowerCase().includes(q))
    );
  });

  const COUPON_PAGE_SIZE = 20;
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(filteredCoupons.length / COUPON_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedCoupons = filteredCoupons.slice(
    (safePage - 1) * COUPON_PAGE_SIZE,
    safePage * COUPON_PAGE_SIZE,
  );

  if (loading) return <LoadingState label="Loading discount coupons..." />;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <TicketPercent className="h-5 w-5 text-primary" />
          Discount Coupons
        </h2>
        <p className="text-sm text-slate-500">
          Generate controlled coupon codes here. Receptionists and staff can only apply discounts on Add Income using these Admin-issued codes.
        </p>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Total Coupons</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">{coupons.length}</p>
            </div>
            <div className="rounded-xl bg-slate-100 p-2.5 text-slate-600">
              <TicketPercent className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Active &amp; Valid</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">{activeCount}</p>
            </div>
            <div className="rounded-xl bg-emerald-50 p-2.5 text-emerald-600">
              <Check className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500">Total Redemptions</p>
              <p className="text-2xl font-bold text-indigo-700 mt-1">{totalRedemptions}</p>
            </div>
            <div className="rounded-xl bg-indigo-50 p-2.5 text-indigo-600">
              <Sparkles className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Generate Coupon Form */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Generate New Coupon</CardTitle>
          <CardDescription>
            Create a fixed-rupee or percentage coupon with optional minimum bill, usage cap, and expiry date.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={form.handleSubmit(onCreateCoupon)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="space-y-1.5 sm:col-span-2 lg:col-span-2">
                <Label htmlFor="coupon_code">Coupon Code *</Label>
                <div className="flex gap-2">
                  <Input
                    id="coupon_code"
                    placeholder="e.g. WELCOME50 or FESTIVE15"
                    className="uppercase font-mono"
                    {...form.register('code')}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleAutoGenerateCode}
                    className="shrink-0"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Auto Generate
                  </Button>
                </div>
                {form.formState.errors.code && (
                  <p className="text-xs text-rose-600">{form.formState.errors.code.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-discount-type">Discount Type *</Label>
                <Controller
                  control={form.control}
                  name="discount_type"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="coupon-discount-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="FIXED">Fixed Amount (₹)</SelectItem>
                        <SelectItem value="PERCENTAGE">Percentage (%)</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="discount_value">
                  {discountType === 'PERCENTAGE' ? 'Discount (%) *' : 'Discount Amount (₹) *'}
                </Label>
                <Input
                  id="discount_value"
                  type="number"
                  step="any"
                  min="1"
                  max={discountType === 'PERCENTAGE' ? '100' : undefined}
                  placeholder={discountType === 'PERCENTAGE' ? 'e.g. 15' : 'e.g. 100'}
                  {...form.register('discount_value')}
                />
                {form.formState.errors.discount_value && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.discount_value.message}
                  </p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {discountType === 'PERCENTAGE' && (
                <div className="space-y-1.5">
                  <Label htmlFor="max_discount_amount">Max Discount Cap (₹)</Label>
                  <Input
                    id="max_discount_amount"
                    type="number"
                    step="any"
                    min="1"
                    placeholder="Optional cap (e.g. 300)"
                    {...form.register('max_discount_amount')}
                  />
                  {form.formState.errors.max_discount_amount && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.max_discount_amount.message}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="min_bill_amount">Min Service Amount (₹)</Label>
                <Input
                  id="min_bill_amount"
                  type="number"
                  step="any"
                  min="0"
                  placeholder="0 (no minimum)"
                  {...form.register('min_bill_amount')}
                />
                {form.formState.errors.min_bill_amount && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.min_bill_amount.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="max_uses">Max Uses</Label>
                <Input
                  id="max_uses"
                  type="number"
                  step="1"
                  min="1"
                  placeholder="Blank = unlimited"
                  {...form.register('max_uses')}
                />
                {form.formState.errors.max_uses && (
                  <p className="text-xs text-rose-600">{form.formState.errors.max_uses.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="valid_until">Valid Until (Optional)</Label>
                <Input
                  id="valid_until"
                  type="date"
                  min={todayIST}
                  {...form.register('valid_until')}
                />
                {form.formState.errors.valid_until && (
                  <p className="text-xs text-rose-600">{form.formState.errors.valid_until.message}</p>
                )}
              </div>

              <div className="space-y-1.5 sm:col-span-2 lg:col-span-1">
                <Label htmlFor="coupon_description">Label / Campaign Note</Label>
                <Input
                  id="coupon_description"
                  placeholder="e.g. VIP Client Offer"
                  {...form.register('description')}
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={creating}>
                {creating ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Generating...
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" /> Generate Coupon
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Coupon Directory */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">Coupon Directory ({filteredCoupons.length})</CardTitle>
            <CardDescription>Share codes with receptionists or toggle availability anytime.</CardDescription>
          </div>
          <div className="relative w-full sm:w-64">
            <Search aria-hidden="true" className="h-4 w-4 text-slate-500 absolute left-3 top-3.5 sm:top-2.5" />
            <Input
              aria-label="Search coupons by code or description"
              placeholder="Search code or label..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9 pr-9"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear coupon search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState label="Loading discount coupons..." />
          ) : loadError ? (
            <ErrorState
              title="Failed to load discount coupons"
              description={loadError}
              onRetry={loadCoupons}
            />
          ) : filteredCoupons.length === 0 ? (
            <EmptyState
              title="No discount coupons found"
              description="Generate a coupon code above to allow discounts on Add Income."
            />
          ) : (
            <>
              {/* Mobile / Tablet Card View (< md) */}
              <div className="space-y-3 md:hidden">
                {pagedCoupons.map((coupon) => {
                  const isExpired = Boolean(coupon.valid_until && coupon.valid_until < todayIST);
                  const isExhausted =
                    coupon.max_uses !== null && coupon.used_count >= coupon.max_uses;

                  return (
                    <div
                      key={coupon.id}
                      className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {coupon.code}
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-9 w-9"
                            title="Copy coupon code"
                            aria-label={`Copy coupon ${coupon.code}`}
                            onClick={() => handleCopyCode(coupon)}
                          >
                            {copiedId === coupon.id ? (
                              <Check className="h-4 w-4 text-emerald-600" />
                            ) : (
                              <Copy className="h-4 w-4 text-slate-500" />
                            )}
                          </Button>
                        </div>
                        {!coupon.is_active ? (
                          <Badge variant="secondary">Disabled</Badge>
                        ) : isExpired ? (
                          <Badge variant="destructive">Expired</Badge>
                        ) : isExhausted ? (
                          <Badge variant="warning">Limit Reached</Badge>
                        ) : (
                          <Badge variant="success">Active</Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-emerald-700">
                          {coupon.discount_type === 'FIXED'
                            ? `${formatINR(coupon.discount_value)} OFF`
                            : `${Number(coupon.discount_value)}% OFF`}
                          {coupon.discount_type === 'PERCENTAGE' && coupon.max_discount_amount
                            ? ` (Max ${formatINR(coupon.max_discount_amount)})`
                            : ''}
                        </span>
                        <span className="text-slate-600">
                          Used: {coupon.used_count} / {coupon.max_uses ?? '∞'}
                        </span>
                      </div>

                      {coupon.description && (
                        <p className="text-slate-600 break-words">{coupon.description}</p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600 pt-1 border-t border-slate-100">
                        <span>
                          {Number(coupon.min_bill_amount) > 0
                            ? `Min ${formatINR(coupon.min_bill_amount)}`
                            : 'No min bill'}{' '}
                          &middot; {coupon.valid_until ? `Exp ${formatISTDate(coupon.valid_until)}` : 'No expiry'}
                        </span>
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={coupon.is_active}
                            disabled={togglingId === coupon.id}
                            onCheckedChange={(v) => handleToggle(coupon, v)}
                            aria-label={`Toggle ${coupon.code}`}
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-9 w-9 text-rose-600 hover:bg-rose-50"
                            title="Delete coupon"
                            aria-label={`Delete coupon ${coupon.code}`}
                            onClick={() => setDeleteTarget(coupon)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table View (>= md) */}
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Coupon Code</TableHead>
                      <TableHead>Discount</TableHead>
                      <TableHead>Rules</TableHead>
                      <TableHead>Usage</TableHead>
                      <TableHead>Expiry</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {pagedCoupons.map((coupon) => {
                      const isExpired = Boolean(coupon.valid_until && coupon.valid_until < todayIST);
                      const isExhausted =
                        coupon.max_uses !== null && coupon.used_count >= coupon.max_uses;

                      return (
                        <TableRow key={coupon.id}>
                          <TableCell>
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                {coupon.code}
                              </span>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-8 w-8"
                                title="Copy coupon code"
                                aria-label={`Copy coupon ${coupon.code}`}
                                onClick={() => handleCopyCode(coupon)}
                              >
                                {copiedId === coupon.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                                )}
                              </Button>
                            </div>
                            {coupon.description && (
                              <p className="text-xs text-slate-500 mt-0.5">{coupon.description}</p>
                            )}
                          </TableCell>
                          <TableCell className="font-semibold text-emerald-700 whitespace-nowrap">
                            {coupon.discount_type === 'FIXED'
                              ? `${formatINR(coupon.discount_value)} OFF`
                              : `${Number(coupon.discount_value)}% OFF`}
                            {coupon.discount_type === 'PERCENTAGE' && coupon.max_discount_amount && (
                              <span className="block text-xs font-normal text-slate-500">
                                Max {formatINR(coupon.max_discount_amount)}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-slate-600 whitespace-nowrap">
                            {Number(coupon.min_bill_amount) > 0
                              ? `Min bill ${formatINR(coupon.min_bill_amount)}`
                              : 'No min bill'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-slate-700">
                            {coupon.used_count} / {coupon.max_uses ?? '∞'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs text-slate-600">
                            {coupon.valid_until ? formatISTDate(coupon.valid_until) : 'No expiry'}
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {!coupon.is_active ? (
                              <Badge variant="secondary">Disabled</Badge>
                            ) : isExpired ? (
                              <Badge variant="destructive">Expired</Badge>
                            ) : isExhausted ? (
                              <Badge variant="warning">Limit Reached</Badge>
                            ) : (
                              <Badge variant="success">Active</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-3">
                              <Switch
                                checked={coupon.is_active}
                                disabled={togglingId === coupon.id}
                                onCheckedChange={(v) => handleToggle(coupon, v)}
                                aria-label={`Toggle ${coupon.code}`}
                              />
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-8 w-8 text-rose-600 hover:bg-rose-50"
                                title="Delete coupon"
                                aria-label={`Delete coupon ${coupon.code}`}
                                onClick={() => setDeleteTarget(coupon)}
                              >
                                <Trash2 className="h-4 w-4" />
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
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 mt-3 text-xs text-slate-600">
                  <span>
                    Page {safePage} of {totalPages} &middot; {filteredCoupons.length} coupons
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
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

      <Dialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Coupon {deleteTarget?.code}?</DialogTitle>
            <DialogDescription>
              Past bills that used this coupon will keep their recorded discount and coupon code, but nobody will be able to apply it on new entries.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={handleConfirmDelete}
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Delete Coupon'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
