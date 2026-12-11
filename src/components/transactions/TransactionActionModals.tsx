import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ExternalLink, FileText, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { deleteRequestSchema, editRequestSchema, validateStaffAllocationTotal } from '@/schemas';
import { submitDeleteRequest, submitEditRequest } from '@/services/approvalService';
import { roundCurrency } from '@/services/couponService';
import { listActiveStaffOptions } from '@/services/staffService';
import {
  adminSoftDeleteTransaction,
  adminUpdateTransaction,
  getReceiptSignedUrl,
} from '@/services/transactionService';
import type {
  Category,
  SalonSettings,
  StaffAssignmentInput,
  StaffOption,
  Transaction,
} from '@/types/database';
import { formatINR, formatISTDate, formatISTDateTime, formatPaymentMethod } from '@/utils/format';
import { transactionToBillReceipt } from '@/utils/whatsappBill';

// ============================================================================
// Shared Helper: include inactive/existing assigned staff inside edit pickers
// ============================================================================
function mergeAssignedStaffOptions(
  clockedInStaff: StaffOption[],
  transaction: Transaction,
): StaffOption[] {
  return [
    ...clockedInStaff,
    ...(transaction.staff_assignments ?? [])
      .filter((sa) => !clockedInStaff.some((opt) => opt.id === sa.staff_id))
      .map((sa) => ({
        id: sa.staff_id,
        employee_code: sa.employee_code,
        full_name: `${sa.full_name} (Historical Assignment)`,
        designation: sa.designation,
      })),
  ];
}

// ============================================================================
// View Transaction Details Modal (with Private Receipt Signed URL)
// ============================================================================
export function ViewTransactionDialog({
  transaction,
  salon,
  open,
  onOpenChange,
}: {
  transaction: Transaction | null;
  salon?: SalonSettings | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  const [loadingReceipt, setLoadingReceipt] = useState(false);

  useEffect(() => {
    if (!open || !transaction?.receipt_path) {
      setReceiptUrl(null);
      return;
    }
    setLoadingReceipt(true);
    getReceiptSignedUrl(transaction.receipt_path)
      .then(setReceiptUrl)
      .catch(() => setReceiptUrl(null))
      .finally(() => setLoadingReceipt(false));
  }, [open, transaction]);

  if (!transaction) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">
            <span>{transaction.transaction_number}</span>
            <Badge variant={transaction.transaction_type === 'INCOME' ? 'success' : 'destructive'}>
              {transaction.transaction_type}
            </Badge>
            {transaction.is_deleted && <Badge variant="secondary">Soft Deleted</Badge>}
          </DialogTitle>
          <DialogDescription>
            Created on {formatISTDateTime(transaction.created_at)} by{' '}
            {transaction.creator?.full_name || 'Staff'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm border-y border-slate-100 py-4">
          <div>
            <p className="text-xs text-slate-500">Amount</p>
            <p className="font-bold text-base text-slate-900">{formatINR(transaction.amount)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Transaction Date</p>
            <p className="font-medium text-slate-800">{formatISTDate(transaction.transaction_date)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Category</p>
            <p className="font-medium text-slate-800">{transaction.category?.name || '—'}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Payment Method</p>
            <p className="font-medium text-slate-800">
              {formatPaymentMethod(transaction.payment_method)}
            </p>
          </div>
          {transaction.customer_name && (
            <div>
              <p className="text-xs text-slate-500">Customer</p>
              <p className="font-medium text-slate-800">{transaction.customer_name}</p>
            </div>
          )}
          {transaction.customer_phone && (
            <div>
              <p className="text-xs text-slate-500">Phone</p>
              <p className="font-medium text-slate-800">{transaction.customer_phone}</p>
            </div>
          )}
          {transaction.service_name && (
            <div className="col-span-2">
              <p className="text-xs text-slate-500">Specific Service</p>
              <p className="font-medium text-slate-800">{transaction.service_name}</p>
            </div>
          )}
          {transaction.transaction_type === 'INCOME' &&
            (transaction.gross_amount !== null || Number(transaction.discount_amount) > 0) && (
              <div className="col-span-2 flex flex-wrap gap-4 rounded-lg bg-slate-50 p-2.5 text-xs">
                <div>
                  <span className="text-slate-500">Service Amount: </span>
                  <span className="font-semibold text-slate-800">
                    {formatINR(transaction.gross_amount ?? transaction.amount)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">
                    Discount{transaction.coupon_code ? ` (${transaction.coupon_code})` : ''}:{' '}
                  </span>
                  <span className="font-semibold text-amber-700">
                    -{formatINR(transaction.discount_amount || 0)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Final Value: </span>
                  <span className="font-semibold text-emerald-700">
                    {formatINR(transaction.amount)}
                  </span>
                </div>
              </div>
            )}
          <div className="col-span-2">
            <p className="text-xs text-slate-500">Description</p>
            <p className="font-medium text-slate-800">{transaction.description}</p>
          </div>
          {transaction.staff_assignments && transaction.staff_assignments.length > 0 && (
            <div className="col-span-2">
              <p className="text-xs text-slate-500 mb-1.5">Assigned Staff Attribution</p>
              <div className="space-y-1.5">
                {transaction.staff_assignments.map((sa) => (
                  <div
                    key={sa.staff_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                  >
                    <div>
                      <span className="font-semibold text-slate-800">{sa.full_name}</span>{' '}
                      <span className="text-slate-500 font-mono">({sa.employee_code})</span>
                      <Badge variant="outline" className="ml-2 text-[10px]">
                        {sa.assignment_role}
                      </Badge>
                    </div>
                    <span className="font-semibold text-slate-900">
                      {Number(sa.allocation_percentage)}% &middot; {formatINR(sa.attributed_amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {transaction.notes && (
            <div className="col-span-2">
              <p className="text-xs text-slate-500">Notes</p>
              <p className="text-slate-700">{transaction.notes}</p>
            </div>
          )}
          {transaction.receipt_path && (
            <div className="col-span-2 pt-1">
              <p className="text-xs text-slate-500 mb-1.5">Receipt Attachment</p>
              {loadingReceipt ? (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading secure receipt...
                </div>
              ) : receiptUrl ? (
                <a
                  href={receiptUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-primary hover:bg-slate-100"
                >
                  <FileText className="h-4 w-4" />
                  Open Receipt in New Tab
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <p className="text-xs text-rose-600">Unable to load receipt preview.</p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex-wrap items-center justify-between gap-2 sm:justify-between">
          {transaction.transaction_type === 'INCOME' && !transaction.is_deleted ? (
            <BillShareButtons
              bill={transactionToBillReceipt(transaction)}
              salon={salon}
              compact
            />
          ) : (
            <span />
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Admin Direct Edit Dialog
// ============================================================================
const adminEditSchema = editRequestSchema.omit({ reason: true });
type AdminEditValues = z.infer<typeof adminEditSchema>;

export function AdminEditTransactionDialog({
  transaction,
  categories,
  adminId,
  open,
  onOpenChange,
  onSuccess,
}: {
  transaction: Transaction | null;
  categories: Category[];
  adminId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [staffAssignments, setStaffAssignments] = useState<StaffAssignmentInput[]>([]);
  const [serviceName, setServiceName] = useState('');
  const [discountAmount, setDiscountAmount] = useState<number>(0);

  const form = useForm<AdminEditValues>({
    resolver: zodResolver(adminEditSchema),
  });
  const { reset } = form;

  useEffect(() => {
    if (open && transaction?.transaction_type === 'INCOME') {
      let cancelled = false;
      setLoadingStaff(true);
      listActiveStaffOptions()
        .then((opts) => {
          if (!cancelled) setStaffOptions(opts);
        })
        .catch(() => {
          if (!cancelled) setStaffOptions([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingStaff(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [open, transaction]);

  useEffect(() => {
    if (transaction && open) {
      const initialGross = Number(transaction.gross_amount ?? transaction.amount);
      setServiceName(transaction.service_name || '');
      setDiscountAmount(Number(transaction.discount_amount ?? 0));
      setStaffAssignments(
        (transaction.staff_assignments ?? []).map((sa) => ({
          staff_id: sa.staff_id,
          assignment_role: sa.assignment_role,
          allocation_percentage: Number(sa.allocation_percentage),
        })),
      );
      reset({
        category_id: transaction.category_id,
        customer_name: transaction.customer_name || '',
        customer_phone: transaction.customer_phone || '',
        description: transaction.description,
        amount: initialGross,
        payment_method: transaction.payment_method,
        transaction_date: transaction.transaction_date,
        notes: transaction.notes || '',
      });
    }
  }, [transaction, open, reset]);

  if (!transaction) return null;

  const watchedGross = roundCurrency(Number(form.watch('amount') || 0));
  const netAmount =
    transaction.transaction_type === 'INCOME'
      ? Math.max(0, roundCurrency(watchedGross - roundCurrency(Number(discountAmount || 0))))
      : watchedGross;

  const mergedStaffOptions = mergeAssignedStaffOptions(staffOptions, transaction);

  const baseCats = categories.filter((c) => c.category_type === transaction.transaction_type);
  const hasCurrentCat = baseCats.some((c) => c.id === transaction.category_id);
  const filteredCats = hasCurrentCat
    ? baseCats
    : [
      {
        id: transaction.category_id,
        name: `${transaction.category?.name || 'Previous Category'} (Inactive)`,
        category_type: transaction.transaction_type,
        is_active: false,
        created_at: '',
        created_by: null,
      },
      ...baseCats,
    ];

  const onSubmit = async (values: AdminEditValues) => {
    if (transaction.transaction_type === 'INCOME') {
      if (discountAmount < 0 || discountAmount >= Number(values.amount)) {
        toast.error('Discount must be non-negative and less than service amount.');
        return;
      }
      const allocErr = validateStaffAllocationTotal(staffAssignments);
      if (allocErr) {
        toast.error(allocErr);
        return;
      }
    }

    setSaving(true);
    try {
      await adminUpdateTransaction({
        id: transaction.id,
        category_id: values.category_id,
        customer_name: values.customer_name,
        customer_phone: values.customer_phone,
        service_name: transaction.transaction_type === 'INCOME' ? serviceName : null,
        description: values.description,
        gross_amount: transaction.transaction_type === 'INCOME' ? Number(values.amount) : null,
        discount_amount: transaction.transaction_type === 'INCOME' ? Number(discountAmount || 0) : 0,
        amount: transaction.transaction_type === 'INCOME' ? netAmount : Number(values.amount),
        payment_method: values.payment_method,
        transaction_date: values.transaction_date,
        notes: values.notes,
        updated_by: adminId,
        staff_assignments:
          transaction.transaction_type === 'INCOME' ? staffAssignments : null,
      });
      toast.success(`Updated ${transaction.transaction_number}`);
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update transaction');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Transaction ({transaction.transaction_number})</DialogTitle>
          <DialogDescription>
            Changes are logged automatically in the immutable audit trail.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="admin-edit-category">Category</Label>
              <Controller
                control={form.control}
                name="category_id"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="admin-edit-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {filteredCats.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="admin-edit-amount">Amount (₹)</Label>
              <Input
                id="admin-edit-amount"
                type="number"
                inputMode="decimal"
                step="any"
                {...form.register('amount')}
              />
              {form.formState.errors.amount && (
                <p className="text-xs text-rose-600">{form.formState.errors.amount.message}</p>
              )}
            </div>
          </div>

          {transaction.transaction_type === 'INCOME' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="admin-edit-customer-name">Customer Name</Label>
                <Input id="admin-edit-customer-name" {...form.register('customer_name')} />
                {form.formState.errors.customer_name && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.customer_name.message}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <Label htmlFor="admin-edit-customer-phone">Customer Phone</Label>
                <Input
                  id="admin-edit-customer-phone"
                  type="tel"
                  inputMode="tel"
                  {...form.register('customer_phone')}
                />
                {form.formState.errors.customer_phone && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.customer_phone.message}
                  </p>
                )}
              </div>
            </div>
          )}

          {transaction.transaction_type === 'INCOME' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="admin-edit-service-name">Specific Service Name</Label>
                  <Input
                    id="admin-edit-service-name"
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="e.g. Keratin Spa"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="admin-edit-discount">Discount (₹)</Label>
                  <Input
                    id="admin-edit-discount"
                    type="number"
                    inputMode="decimal"
                    step="any"
                    min="0"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(Number(e.target.value || 0))}
                  />
                </div>
              </div>
              <StaffAssignmentSection
                staffOptions={mergedStaffOptions}
                assignments={staffAssignments}
                onChange={setStaffAssignments}
                netAmount={netAmount}
                isAdmin={true}
                required={false}
                loadingStaff={loadingStaff}
              />

              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                <span className="font-medium text-emerald-900">Final Net Payable Preview</span>
                <span className="text-sm font-bold text-emerald-800">{formatINR(netAmount)}</span>
              </div>
            </>
          )}

          <div className="space-y-1">
            <Label htmlFor="admin-edit-description">Description</Label>
            <Input id="admin-edit-description" {...form.register('description')} />
            {form.formState.errors.description && (
              <p className="text-xs text-rose-600">{form.formState.errors.description.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="admin-edit-payment-method">Payment Method</Label>
              <Controller
                control={form.control}
                name="payment_method"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="admin-edit-payment-method">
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

            <div className="space-y-1">
              <Label htmlFor="admin-edit-date">Date</Label>
              <Input id="admin-edit-date" type="date" {...form.register('transaction_date')} />
              {form.formState.errors.transaction_date && (
                <p className="text-xs text-rose-600">
                  {form.formState.errors.transaction_date.message}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="admin-edit-notes">Notes</Label>
            <Textarea id="admin-edit-notes" rows={2} {...form.register('notes')} />
            {form.formState.errors.notes && (
              <p className="text-xs text-rose-600">{form.formState.errors.notes.message}</p>
            )}
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Admin Soft-Delete Confirmation Dialog
// ============================================================================
export function AdminSoftDeleteDialog({
  transaction,
  open,
  onOpenChange,
  onSuccess,
}: {
  transaction: Transaction | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [reason, setReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) {
      setReason('');
    }
  }, [open, transaction?.id]);

  if (!transaction) return null;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await adminSoftDeleteTransaction(transaction.id, reason);
      toast.success(`Soft-deleted ${transaction.transaction_number}`);
      setReason('');
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete transaction');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Soft Delete {transaction.transaction_number}?</AlertDialogTitle>
          <AlertDialogDescription>
            This will mark the {formatINR(transaction.amount)} transaction as deleted and exclude it
            from financial reports while preserving the record in the audit database.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="delete-reason">Deletion Note (Optional)</Label>
          <Input
            id="delete-reason"
            placeholder="e.g. Duplicate entry or cancelled service"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              e.preventDefault();
              handleConfirm();
            }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={deleting}
          >
            {deleting ? 'Deleting...' : 'Confirm Soft Delete'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// ============================================================================
// Receptionist Edit Request Dialog
// ============================================================================
type EditRequestValues = z.infer<typeof editRequestSchema>;

export function ReceptionistEditRequestDialog({
  transaction,
  categories,
  open,
  onOpenChange,
  onSuccess,
}: {
  transaction: Transaction | null;
  categories: Category[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [staffAssignments, setStaffAssignments] = useState<StaffAssignmentInput[]>([]);
  const [serviceName, setServiceName] = useState('');

  const form = useForm<EditRequestValues>({
    resolver: zodResolver(editRequestSchema),
  });
  const { reset } = form;

  useEffect(() => {
    if (open && transaction?.transaction_type === 'INCOME') {
      let cancelled = false;
      setLoadingStaff(true);
      listActiveStaffOptions()
        .then((opts) => {
          if (!cancelled) setStaffOptions(opts);
        })
        .catch(() => {
          if (!cancelled) setStaffOptions([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingStaff(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [open, transaction]);

  useEffect(() => {
    if (transaction && open) {
      const initialGross = Number(transaction.gross_amount ?? transaction.amount);
      setServiceName(transaction.service_name || '');
      setStaffAssignments(
        (transaction.staff_assignments ?? []).map((sa) => ({
          staff_id: sa.staff_id,
          assignment_role: sa.assignment_role,
          allocation_percentage: Number(sa.allocation_percentage),
        })),
      );
      reset({
        category_id: transaction.category_id,
        customer_name: transaction.customer_name || '',
        customer_phone: transaction.customer_phone || '',
        description: transaction.description,
        amount: initialGross,
        payment_method: transaction.payment_method,
        transaction_date: transaction.transaction_date,
        notes: transaction.notes || '',
        reason: '',
      });
    }
  }, [transaction, open, reset]);

  if (!transaction) return null;

  const watchedGross = roundCurrency(Number(form.watch('amount') || 0));
  const lockedDiscount = roundCurrency(Number(transaction.discount_amount ?? 0));
  const netAmount =
    transaction.transaction_type === 'INCOME'
      ? Math.max(0, roundCurrency(watchedGross - lockedDiscount))
      : watchedGross;

  const mergedStaffOptions = mergeAssignedStaffOptions(staffOptions, transaction);

  const baseCats = categories.filter((c) => c.category_type === transaction.transaction_type);
  const hasCurrentCat = baseCats.some((c) => c.id === transaction.category_id);
  const filteredCats = hasCurrentCat
    ? baseCats
    : [
      {
        id: transaction.category_id,
        name: `${transaction.category?.name || 'Previous Category'} (Inactive)`,
        category_type: transaction.transaction_type,
        is_active: false,
        created_at: '',
        created_by: null,
      },
      ...baseCats,
    ];

  const onSubmit = async (values: EditRequestValues) => {
    if (transaction.transaction_type === 'INCOME') {
      if (lockedDiscount >= roundCurrency(Number(values.amount))) {
        toast.error('Proposed service amount must remain greater than the applied discount.');
        return;
      }
      const allocErr = validateStaffAllocationTotal(staffAssignments);
      if (allocErr) {
        toast.error(allocErr);
        return;
      }
    }

    setSubmitting(true);
    try {
      const { reason, ...rest } = values;
      const proposed =
        transaction.transaction_type === 'INCOME'
          ? {
            ...rest,
            amount: netAmount,
            service_name: serviceName.trim() || null,
            gross_amount: roundCurrency(Number(rest.amount)),
            discount_amount: lockedDiscount,
            staff_assignments: staffAssignments,
          }
          : rest;
      await submitEditRequest(transaction.id, proposed, reason);
      toast.success(`Edit request submitted for ${transaction.transaction_number}`);
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit edit request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Request Edit ({transaction.transaction_number})</DialogTitle>
          <DialogDescription>
            Propose changes below. The original transaction remains unchanged until an Admin approves.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rec-edit-category">Category</Label>
              <Controller
                control={form.control}
                name="category_id"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="rec-edit-category">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {filteredCats.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="rec-edit-amount">Proposed Amount (₹)</Label>
              <Input
                id="rec-edit-amount"
                type="number"
                inputMode="decimal"
                step="any"
                {...form.register('amount')}
              />
              {form.formState.errors.amount && (
                <p className="text-xs text-rose-600">{form.formState.errors.amount.message}</p>
              )}
            </div>
          </div>

          {transaction.transaction_type === 'INCOME' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="rec-edit-customer-name">Customer Name</Label>
                  <Input id="rec-edit-customer-name" {...form.register('customer_name')} />
                  {form.formState.errors.customer_name && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.customer_name.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rec-edit-customer-phone">Phone Number</Label>
                  <Input
                    id="rec-edit-customer-phone"
                    type="tel"
                    inputMode="tel"
                    {...form.register('customer_phone')}
                  />
                  {form.formState.errors.customer_phone && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.customer_phone.message}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rec-edit-service-name">Specific Service Name</Label>
                  <Input
                    id="rec-edit-service-name"
                    value={serviceName}
                    onChange={(e) => setServiceName(e.target.value)}
                    placeholder="e.g. Keratin Spa"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Coupon Discount (Admin Locked)</Label>
                  <div className="flex h-9 items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs text-slate-600">
                    <span>
                      {transaction.coupon_code ? `Coupon ${transaction.coupon_code}` : 'No coupon'}
                    </span>
                    <span className="font-semibold text-amber-700">
                      -{formatINR(lockedDiscount)}
                    </span>
                  </div>
                </div>
              </div>
              <StaffAssignmentSection
                staffOptions={mergedStaffOptions}
                assignments={staffAssignments}
                onChange={setStaffAssignments}
                netAmount={netAmount}
                isAdmin={false}
                required={false}
                loadingStaff={loadingStaff}
              />

              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                <span className="font-medium text-emerald-900">
                  Proposed Net Payable{lockedDiscount > 0 ? ` (after ${formatINR(lockedDiscount)} discount)` : ''}
                </span>
                <span className="text-sm font-bold text-emerald-800">{formatINR(netAmount)}</span>
              </div>
            </>
          )}

          <div className="space-y-1">
            <Label htmlFor="rec-edit-description">Proposed Description</Label>
            <Input id="rec-edit-description" {...form.register('description')} />
            {form.formState.errors.description && (
              <p className="text-xs text-rose-600">{form.formState.errors.description.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rec-edit-payment-method">Payment Method</Label>
              <Controller
                control={form.control}
                name="payment_method"
                render={({ field }) => (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <SelectTrigger id="rec-edit-payment-method">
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

            <div className="space-y-1">
              <Label htmlFor="rec-edit-date">Date</Label>
              <Input id="rec-edit-date" type="date" {...form.register('transaction_date')} />
              {form.formState.errors.transaction_date && (
                <p className="text-xs text-rose-600">
                  {form.formState.errors.transaction_date.message}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="rec-edit-notes">Proposed Notes</Label>
            <Textarea id="rec-edit-notes" rows={2} placeholder="Optional notes..." {...form.register('notes')} />
            {form.formState.errors.notes && (
              <p className="text-xs text-rose-600">{form.formState.errors.notes.message}</p>
            )}
          </div>

          <div className="space-y-1">
            <Label htmlFor="rec-edit-reason">Reason for Edit Request *</Label>
            <Textarea
              id="rec-edit-reason"
              rows={2}
              placeholder="Explain why this entry needs to be modified..."
              {...form.register('reason')}
            />
            {form.formState.errors.reason && (
              <p className="text-xs text-rose-600">{form.formState.errors.reason.message}</p>
            )}
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit Edit Request'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// Receptionist Delete Request Dialog
// ============================================================================
type DeleteRequestValues = z.infer<typeof deleteRequestSchema>;

export function ReceptionistDeleteRequestDialog({
  transaction,
  open,
  onOpenChange,
  onSuccess,
}: {
  transaction: Transaction | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const form = useForm<DeleteRequestValues>({
    resolver: zodResolver(deleteRequestSchema),
    defaultValues: { reason: '' },
  });
  const { reset } = form;

  useEffect(() => {
    if (open) reset({ reason: '' });
  }, [open, reset]);

  if (!transaction) return null;

  const onSubmit = async (values: DeleteRequestValues) => {
    setSubmitting(true);
    try {
      await submitDeleteRequest(transaction.id, values.reason);
      toast.success(`Delete request submitted for ${transaction.transaction_number}`);
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit delete request');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Request Deletion ({transaction.transaction_number})</DialogTitle>
          <DialogDescription>
            This submits a deletion request for {formatINR(transaction.amount)} to an Admin. The
            transaction stays active until approved.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-1.5">
            <Label>Mandatory Reason *</Label>
            <Textarea
              rows={3}
              placeholder="Explain why this transaction should be deleted..."
              {...form.register('reason')}
            />
            {form.formState.errors.reason && (
              <p className="text-xs text-rose-600">{form.formState.errors.reason.message}</p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" disabled={submitting}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Submit Delete Request'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
