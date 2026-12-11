import { useCallback, useEffect, useRef, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowUpCircle,
  CheckCircle2,
  Loader2,
  Lock,
  Sparkles,
  Tag,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { Textarea } from '@/components/ui/textarea';
import { StaffAssignmentSection } from '@/components/staff/StaffAssignmentSection';
import { BillShareButtons } from '@/components/transactions/BillShareButtons';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { incomeSchema, validateStaffAllocationTotal } from '@/schemas';
import { listCategories } from '@/services/categoryService';
import { computeCouponDiscountAmount, roundCurrency, validateDiscountCoupon } from '@/services/couponService';
import { lookupCustomerByPhone } from '@/services/customerService';
import { listActiveStaffOptions } from '@/services/staffService';
import { createIncomeTransaction } from '@/services/transactionService';
import type {
  Category,
  CustomerLookupResult,
  StaffAssignmentInput,
  StaffOption,
  Transaction,
  ValidatedCoupon,
} from '@/types/database';
import {
  formatINR,
  formatISTDate,
  formatPaymentMethod,
  normalizePhone,
  toISTDateString,
} from '@/utils/format';
import { type BillReceiptData, transactionToBillReceipt } from '@/utils/whatsappBill';

type FormValues = z.infer<typeof incomeSchema>;

export function AddIncomePage() {
  const { profile, salonSettings } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(true);
  const [staffAssignments, setStaffAssignments] = useState<StaffAssignmentInput[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [lastCreated, setLastCreated] = useState<Transaction | null>(null);
  const [lastBillReceipt, setLastBillReceipt] = useState<BillReceiptData | null>(null);
  const [billDialogOpen, setBillDialogOpen] = useState(false);

  // Coupon state (Admin-generated coupons replace manual discount input)
  const [couponInput, setCouponInput] = useState('');
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [appliedCoupon, setAppliedCoupon] = useState<ValidatedCoupon | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);

  // Returning-customer phone lookup state
  const [lookupStatus, setLookupStatus] = useState<'idle' | 'loading' | 'found' | 'new'>('idle');
  const [foundCustomer, setFoundCustomer] = useState<CustomerLookupResult | null>(null);
  const lastLookedUpPhoneRef = useRef<string | null>(null);
  const autoFilledNameRef = useRef<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(incomeSchema),
    defaultValues: {
      customer_name: '',
      customer_phone: '',
      category_id: '',
      service_name: '',
      description: '',
      amount: '' as unknown as number,
      discount_amount: 0,
      coupon_code: '',
      payment_method: 'CASH',
      transaction_date: toISTDateString(),
      notes: '',
    },
  });

  const { setValue, getValues } = form;
  const watchedPhone = form.watch('customer_phone');
  const watchedGross = roundCurrency(Number(form.watch('amount') || 0));
  const couponEval = appliedCoupon
    ? computeCouponDiscountAmount(appliedCoupon, watchedGross)
    : { discount: 0, valid: true as const };
  const watchedDiscount = couponEval.valid ? couponEval.discount : 0;
  const computedNetValue = Math.max(0, roundCurrency(watchedGross - watchedDiscount));

  const loadFormOptions = useCallback(async () => {
    try {
      const [cats, opts] = await Promise.all([
        listCategories('INCOME'),
        listActiveStaffOptions().catch(() => [] as StaffOption[]),
      ]);
      setCategories(cats);
      if (cats.length > 0 && !getValues('category_id')) {
        setValue('category_id', cats[0].id);
      }
      setStaffOptions(opts);
      const clockedIds = new Set(opts.map((o) => o.id));
      setStaffAssignments((prev) => prev.filter((a) => !a.staff_id || clockedIds.has(a.staff_id)));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load form options');
    } finally {
      setLoadingCats(false);
      setLoadingStaff(false);
    }
  }, [getValues, setValue]);

  useEffect(() => {
    void loadFormOptions();
  }, [loadFormOptions]);

  useRefreshSignal(loadFormOptions);

  // Debounced auto-fetch when a valid 10+ digit phone number is entered
  useEffect(() => {
    const clearAutoFilledName = () => {
      const currentName = (getValues('customer_name') ?? '').trim();
      if (autoFilledNameRef.current !== null && currentName === autoFilledNameRef.current) {
        setValue('customer_name', '', { shouldDirty: false });
      }
      autoFilledNameRef.current = null;
    };

    const normalized = normalizePhone(watchedPhone);
    if (!normalized) {
      lastLookedUpPhoneRef.current = null;
      setFoundCustomer(null);
      setLookupStatus('idle');
      clearAutoFilledName();
      return;
    }

    if (lastLookedUpPhoneRef.current === normalized) {
      return;
    }

    let cancelled = false;
    setLookupStatus('loading');

    const timer = setTimeout(async () => {
      try {
        const result = await lookupCustomerByPhone(normalized);
        if (cancelled) return;

        lastLookedUpPhoneRef.current = normalized;

        if (result) {
          setFoundCustomer(result);
          setLookupStatus('found');

          const currentName = (getValues('customer_name') ?? '').trim();
          const wasAutoFilled =
            autoFilledNameRef.current !== null && currentName === autoFilledNameRef.current;

          if (result.full_name && (!currentName || wasAutoFilled)) {
            setValue('customer_name', result.full_name, { shouldDirty: true });
            autoFilledNameRef.current = result.full_name;
          }
        } else {
          setFoundCustomer(null);
          setLookupStatus('new');
          clearAutoFilledName();
        }
      } catch {
        if (!cancelled) {
          setLookupStatus('idle');
        }
      }
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [watchedPhone, setValue, getValues]);

  const applyLastPreferences = () => {
    if (!foundCustomer) return;
    let applied = false;
    let inactiveCategorySkipped = false;

    if (foundCustomer.last_category_id) {
      const catActive = categories.some((c) => c.id === foundCustomer.last_category_id);
      if (catActive) {
        setValue('category_id', foundCustomer.last_category_id, { shouldDirty: true });
        applied = true;
      } else {
        inactiveCategorySkipped = true;
      }
    }

    if (foundCustomer.last_service_name && !(getValues('service_name') ?? '').trim()) {
      setValue('service_name', foundCustomer.last_service_name, { shouldDirty: true });
      applied = true;
    }

    if (foundCustomer.last_payment_method) {
      setValue('payment_method', foundCustomer.last_payment_method, { shouldDirty: true });
      applied = true;
    }

    if (foundCustomer.last_description && !(getValues('description') ?? '').trim()) {
      setValue('description', foundCustomer.last_description, { shouldDirty: true });
      applied = true;
    }

    if (inactiveCategorySkipped) {
      toast.info(
        `Previous service category (${foundCustomer.last_category_name || 'archived'}) is inactive; applied available preferences.`,
      );
    } else if (applied) {
      toast.success('Applied customer’s last service & payment preference');
    }
  };

  const handleApplyCoupon = async () => {
    const code = couponInput.trim().toUpperCase();
    setCouponError(null);
    if (!code) {
      setCouponError('Enter a coupon code first.');
      return;
    }
    const gross = roundCurrency(Number(getValues('amount') || 0));
    if (gross <= 0) {
      setCouponError('Enter service amount before applying a coupon.');
      return;
    }
    setValidatingCoupon(true);
    try {
      const validated = await validateDiscountCoupon(code, gross, getValues('transaction_date'));
      setAppliedCoupon(validated);
      setCouponInput(validated.code);
      setValue('coupon_code', validated.code);
      setValue('discount_amount', validated.discount_amount);
      toast.success(`Coupon ${validated.code} applied (-${formatINR(validated.discount_amount)})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid coupon code';
      setAppliedCoupon(null);
      setValue('coupon_code', '');
      setValue('discount_amount', 0);
      setCouponError(msg);
      toast.error(msg);
    } finally {
      setValidatingCoupon(false);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponInput('');
    setCouponError(null);
    setValue('coupon_code', '');
    setValue('discount_amount', 0);
  };

  const onSubmit = async (values: FormValues) => {
    if (!profile || submitting || validatingCoupon) return;

    if (staffOptions.length > 0 && staffAssignments.length === 0) {
      toast.error('Please select the assigned staff member who performed this service.');
      return;
    }

    const allocErr = validateStaffAllocationTotal(staffAssignments);
    if (allocErr) {
      toast.error(allocErr);
      return;
    }

    const grossAmount = roundCurrency(Number(values.amount));
    let activeCoupon = appliedCoupon;
    const typedCode = couponInput.trim().toUpperCase();

    setSubmitting(true);
    try {
      // If user typed a coupon code and clicked Save directly without clicking Apply, validate it first
      if (typedCode && (!activeCoupon || activeCoupon.code !== typedCode)) {
        setValidatingCoupon(true);
        try {
          activeCoupon = await validateDiscountCoupon(
            typedCode,
            grossAmount,
            values.transaction_date,
          );
          setAppliedCoupon(activeCoupon);
          setCouponError(null);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Invalid coupon code';
          setCouponError(msg);
          toast.error(msg);
          return;
        } finally {
          setValidatingCoupon(false);
        }
      }

      let finalDiscount = 0;
      if (activeCoupon) {
        const evalResult = computeCouponDiscountAmount(activeCoupon, grossAmount);
        if (!evalResult.valid) {
          const msg = evalResult.reason || 'Coupon is not valid for this service amount.';
          setCouponError(msg);
          toast.error(msg);
          return;
        }
        finalDiscount = evalResult.discount;
      }

      const tx = await createIncomeTransaction({
        ...values,
        amount: grossAmount,
        discount_amount: finalDiscount,
        coupon_code: activeCoupon?.code || null,
        idempotency_key: idempotencyKey,
        created_by: profile.id,
        staff_assignments: staffAssignments,
      });
      const catName = categories.find((c) => c.id === values.category_id)?.name ?? null;
      const stylistNames = staffAssignments
        .map((a) => staffOptions.find((opt) => opt.id === a.staff_id)?.full_name)
        .filter((n): n is string => Boolean(n));

      setLastCreated(tx);
      setLastBillReceipt(transactionToBillReceipt(tx, catName, stylistNames));
      setBillDialogOpen(true);
      toast.success(`Income recorded: ${tx.transaction_number} (${formatINR(tx.amount)})`);
      setIdempotencyKey(crypto.randomUUID());
      lastLookedUpPhoneRef.current = null;
      autoFilledNameRef.current = null;
      setFoundCustomer(null);
      setLookupStatus('idle');
      setStaffAssignments([]);
      setAppliedCoupon(null);
      setCouponInput('');
      setCouponError(null);
      form.reset({
        customer_name: '',
        customer_phone: '',
        category_id: categories[0]?.id ?? '',
        service_name: '',
        description: '',
        amount: '' as unknown as number,
        discount_amount: 0,
        coupon_code: '',
        payment_method: 'CASH',
        transaction_date: toISTDateString(),
        notes: '',
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record income');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseBillDialog = () => {
    setBillDialogOpen(false);
    setLastCreated(null);
    setLastBillReceipt(null);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const billServiceLabel = lastBillReceipt
    ? Array.from(
      new Set(
        [lastBillReceipt.categoryName, lastBillReceipt.serviceName || lastBillReceipt.description]
          .map((p) => p?.trim())
          .filter(Boolean),
      ),
    ).join(' — ')
    : '';

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ArrowUpCircle className="h-5 w-5 text-emerald-600" />
            Record Salon Income
          </h2>
          <p className="text-sm text-slate-500">
            Log customer service payments. Enter phone number to auto-fetch returning customers.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/transactions">View Transactions</Link>
        </Button>
      </div>

      {profile?.role === 'RECEPTIONIST' && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs text-amber-900">
          <Lock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
          <p>
            <strong>Audit Lock Policy:</strong> Submitted entries are locked immediately. If a
            correction is needed later, submit an Edit or Delete request for Admin approval.
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Income Entry Details</CardTitle>
          <CardDescription>
            Enter phone number first to auto-fill returning customer details.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="customer_phone">Phone Number *</Label>
                <div className="relative">
                  <Input
                    id="customer_phone"
                    type="tel"
                    inputMode="tel"
                    placeholder="e.g. 98765 43210"
                    className="pr-9"
                    {...form.register('customer_phone')}
                  />
                  {lookupStatus === 'loading' && (
                    <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-slate-400" />
                  )}
                </div>
                {form.formState.errors.customer_phone && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.customer_phone.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="customer_name">Customer Name *</Label>
                <Input
                  id="customer_name"
                  placeholder="e.g. Priya Sharma"
                  {...form.register('customer_name')}
                />
                {form.formState.errors.customer_name && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.customer_name.message}
                  </p>
                )}
              </div>
            </div>

            {lookupStatus === 'found' && foundCustomer && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs text-indigo-950">
                <div className="flex items-start gap-2.5">
                  <UserCheck className="h-4 w-4 shrink-0 mt-0.5 text-indigo-600" />
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">
                        Returning Customer{foundCustomer.full_name ? `: ${foundCustomer.full_name}` : ''}
                      </span>
                      <Badge variant="default" className="text-[10px]">
                        {foundCustomer.visit_count}{' '}
                        {foundCustomer.visit_count === 1 ? 'prior visit' : 'prior visits'}
                      </Badge>
                    </div>
                    <p className="text-indigo-800">
                      Last visit: {formatISTDate(foundCustomer.last_visit_date)}
                      {foundCustomer.last_category_name && ` · ${foundCustomer.last_category_name}`}
                      {foundCustomer.last_service_name && ` (${foundCustomer.last_service_name})`}
                      {foundCustomer.last_payment_method &&
                        ` · ${formatPaymentMethod(foundCustomer.last_payment_method)}`}
                    </p>
                  </div>
                </div>

                {(foundCustomer.last_category_id ||
                  foundCustomer.last_service_name ||
                  foundCustomer.last_payment_method) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="shrink-0 bg-white border-indigo-200 text-indigo-700 hover:bg-indigo-100"
                      onClick={applyLastPreferences}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Apply Last Service
                    </Button>
                  )}
              </div>
            )}

            {lookupStatus === 'new' && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <UserPlus className="h-3.5 w-3.5 text-slate-500" />
                <span>New customer — details will be saved automatically for future visits.</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="income_category_id">Service Category *</Label>
                <Controller
                  control={form.control}
                  name="category_id"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={loadingCats}
                    >
                      <SelectTrigger id="income_category_id">
                        <SelectValue placeholder={loadingCats ? 'Loading...' : 'Select service'} />
                      </SelectTrigger>
                      <SelectContent>
                        {categories.map((cat) => (
                          <SelectItem key={cat.id} value={cat.id}>
                            {cat.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                {form.formState.errors.category_id && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.category_id.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="service_name">Specific Service Name</Label>
                <Input
                  id="service_name"
                  placeholder="e.g. Keratin Spa / Bridal Hairdo"
                  {...form.register('service_name')}
                />
                {form.formState.errors.service_name && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.service_name.message}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">Service Description *</Label>
              <Input
                id="description"
                placeholder="e.g. Haircut + Blowdry & Styling"
                {...form.register('description')}
              />
              {form.formState.errors.description && (
                <p className="text-xs text-rose-600">{form.formState.errors.description.message}</p>
              )}
            </div>

            <StaffAssignmentSection
              staffOptions={staffOptions}
              loadingStaff={loadingStaff}
              assignments={staffAssignments}
              onChange={setStaffAssignments}
              netAmount={computedNetValue}
              isAdmin={profile?.role === 'ADMIN'}
              required={staffOptions.length > 0}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="amount">Service Amount (₹ INR) *</Label>
                <Input
                  id="amount"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0.01"
                  placeholder="e.g. 1200"
                  {...form.register('amount')}
                />
                {form.formState.errors.amount && (
                  <p className="text-xs text-rose-600">{form.formState.errors.amount.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon_code_input">Discount Coupon (Optional)</Label>
                {appliedCoupon ? (
                  <div className="flex min-h-[44px] sm:min-h-0 sm:h-9 items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Tag className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                      <span className="font-mono font-bold text-indigo-900 truncate">
                        {appliedCoupon.code}
                      </span>
                      <span className="text-emerald-700 font-semibold whitespace-nowrap">
                        {couponEval.valid ? `(-${formatINR(couponEval.discount)})` : 'Invalid'}
                      </span>
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 shrink-0 text-slate-600 hover:text-rose-700"
                      title="Remove coupon"
                      aria-label="Remove coupon"
                      onClick={handleRemoveCoupon}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex gap-1.5">
                    <Input
                      id="coupon_code_input"
                      placeholder="Enter code"
                      className="uppercase font-mono placeholder:normal-case placeholder:font-sans"
                      value={couponInput}
                      onChange={(e) => {
                        setCouponInput(e.target.value.toUpperCase());
                        if (couponError) setCouponError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleApplyCoupon();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={validatingCoupon || !couponInput.trim()}
                      onClick={handleApplyCoupon}
                      className="shrink-0 h-9"
                    >
                      {validatingCoupon ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Apply'}
                    </Button>
                  </div>
                )}
                {appliedCoupon && !couponEval.valid && (
                  <p className="text-xs text-amber-700">{couponEval.reason}</p>
                )}
                {couponError && <p className="text-xs text-rose-600">{couponError}</p>}
              </div>

              <div className="space-y-1.5">
                <Label>Final Service Value</Label>
                <div className="flex h-9 items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold text-emerald-800">
                  {formatINR(computedNetValue)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="income_payment_method">Payment Method *</Label>
                <Controller
                  control={form.control}
                  name="payment_method"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="income_payment_method">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="CASH">Cash</SelectItem>
                        <SelectItem value="UPI">UPI</SelectItem>
                        <SelectItem value="CARD">Card</SelectItem>
                        <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                        <SelectItem value="OTHER">Other</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="transaction_date">Transaction Date *</Label>
                <Input
                  id="transaction_date"
                  type="date"
                  {...form.register('transaction_date')}
                />
                {form.formState.errors.transaction_date && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.transaction_date.message}
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="notes">Notes (Optional)</Label>
              <Textarea
                id="notes"
                placeholder="Stylist name, package reference, or remarks..."
                rows={3}
                {...form.register('notes')}
              />
            </div>

            <div className="sticky bottom-2 z-10 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 rounded-xl border border-slate-200/80 bg-white/95 p-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:pt-2 sm:backdrop-blur-none">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => {
                  setAppliedCoupon(null);
                  setCouponInput('');
                  setCouponError(null);
                  setFoundCustomer(null);
                  setLookupStatus('idle');
                  setStaffAssignments([]);
                  form.reset({
                    customer_name: '',
                    customer_phone: '',
                    category_id: categories[0]?.id ?? '',
                    service_name: '',
                    description: '',
                    amount: '' as unknown as number,
                    discount_amount: 0,
                    coupon_code: '',
                    payment_method: 'CASH',
                    transaction_date: toISTDateString(),
                    notes: '',
                  });
                }}
                className="w-full sm:w-auto"
              >
                Reset Form
              </Button>
              <Button
                type="submit"
                variant="emerald"
                size="lg"
                disabled={submitting || loadingCats || validatingCoupon}
                className="w-full sm:w-auto"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving Income...
                  </>
                ) : (
                  'Save Income Entry'
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Dialog
        open={billDialogOpen && Boolean(lastCreated && lastBillReceipt)}
        onOpenChange={() => {
          // Deliberately controlled: closes only when user explicitly clicks a Close button.
        }}
      >
        {lastCreated && lastBillReceipt && (
          <DialogContent
            hideCloseButton
            onPointerDownOutside={(e) => e.preventDefault()}
            onInteractOutside={(e) => e.preventDefault()}
            onEscapeKeyDown={(e) => e.preventDefault()}
            className="w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-lg"
          >
            <DialogHeader className="pr-8 relative">
              <div className="flex items-start gap-2.5">
                <div className="rounded-full bg-emerald-100 p-1.5 text-emerald-700 shrink-0 mt-0.5">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <DialogTitle className="text-base sm:text-lg text-slate-900">
                    Bill Generated
                  </DialogTitle>
                  <DialogDescription className="text-xs sm:text-sm break-words">
                    <span className="font-mono font-semibold text-slate-800">
                      {lastCreated.transaction_number}
                    </span>{' '}
                    · {formatISTDate(lastCreated.transaction_date)}
                  </DialogDescription>
                </div>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Close bill dialog icon"
                onClick={handleCloseBillDialog}
                className="absolute right-0 top-0 h-8 w-8 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </Button>
            </DialogHeader>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 sm:p-4 space-y-3 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {lastCreated.customer_name && (
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Customer</p>
                    <p className="font-semibold text-slate-900 break-words">
                      {lastCreated.customer_name}
                    </p>
                  </div>
                )}
                {lastCreated.customer_phone && (
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Phone</p>
                    <p className="font-medium text-slate-800 break-words">
                      {lastCreated.customer_phone}
                    </p>
                  </div>
                )}
                {billServiceLabel && (
                  <div className="sm:col-span-2 min-w-0">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Service</p>
                    <p className="font-medium text-slate-800 break-words">{billServiceLabel}</p>
                  </div>
                )}
                {lastBillReceipt.stylistNames && lastBillReceipt.stylistNames.length > 0 && (
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Stylist</p>
                    <p className="font-medium text-slate-800 break-words">
                      {lastBillReceipt.stylistNames.join(', ')}
                    </p>
                  </div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wide text-slate-500">Payment Mode</p>
                  <p className="font-medium text-slate-800">
                    {formatPaymentMethod(lastCreated.payment_method)}
                  </p>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-2.5 space-y-1">
                {Number(lastCreated.discount_amount) > 0 &&
                  lastCreated.gross_amount !== null && (
                    <>
                      <div className="flex items-center justify-between text-xs text-slate-600">
                        <span>Service Amount</span>
                        <span className="font-medium">{formatINR(lastCreated.gross_amount)}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-amber-700">
                        <span>
                          Discount{lastCreated.coupon_code ? ` (${lastCreated.coupon_code})` : ''}
                        </span>
                        <span className="font-medium">
                          -{formatINR(lastCreated.discount_amount)}
                        </span>
                      </div>
                    </>
                  )}
                <div className="flex items-center justify-between pt-1">
                  <span className="text-sm font-semibold text-slate-800">Total Paid</span>
                  <span className="text-lg font-bold text-emerald-700">
                    {formatINR(lastCreated.amount)}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-3.5 space-y-2.5">
              <p className="text-xs font-medium text-emerald-900">
                Share bill receipt with customer:
              </p>
              <BillShareButtons
                bill={lastBillReceipt}
                salon={salonSettings}
                fullWidthOnMobile
              />
            </div>

            <DialogFooter className="pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={handleCloseBillDialog}
                className="w-full sm:w-auto min-w-[110px]"
              >
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
