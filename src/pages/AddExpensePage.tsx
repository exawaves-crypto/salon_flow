import { useCallback, useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowDownCircle, CheckCircle2, Loader2, Lock, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { expenseSchema } from '@/schemas';
import { listCategories } from '@/services/categoryService';
import { createExpenseTransaction } from '@/services/transactionService';
import type { Category, Transaction } from '@/types/database';
import { formatINR, toISTDateString } from '@/utils/format';

type FormValues = z.infer<typeof expenseSchema>;

export function AddExpensePage() {
  const { profile } = useAuth();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadingCats, setLoadingCats] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [lastCreated, setLastCreated] = useState<Transaction | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      category_id: '',
      amount: '' as unknown as number,
      description: '',
      payment_method: 'CASH',
      transaction_date: toISTDateString(),
      notes: '',
    },
  });

  const { setValue, getValues } = form;
  const [categoryError, setCategoryError] = useState<string | null>(null);

  const loadExpenseCategories = useCallback(async () => {
    setLoadingCats(true);
    setCategoryError(null);
    try {
      const cats = await listCategories('EXPENSE');
      setCategories(cats);
      if (cats.length > 0 && !getValues('category_id')) {
        setValue('category_id', cats[0].id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load expense categories';
      setCategoryError(msg);
      toast.error(msg);
    } finally {
      setLoadingCats(false);
    }
  }, [setValue, getValues]);

  useEffect(() => {
    void loadExpenseCategories();
  }, [loadExpenseCategories]);

  useRefreshSignal(loadExpenseCategories);

  const onSubmit = async (values: FormValues) => {
    if (!profile) return;
    setSubmitting(true);
    try {
      const tx = await createExpenseTransaction({
        ...values,
        idempotency_key: idempotencyKey,
        created_by: profile.id,
      });
      setLastCreated(tx);
      toast.success(`Expense recorded: ${tx.transaction_number} (${formatINR(tx.amount)})`);
      setIdempotencyKey(crypto.randomUUID());
      form.reset({
        category_id: categories[0]?.id ?? '',
        amount: '' as unknown as number,
        description: '',
        payment_method: 'CASH',
        transaction_date: toISTDateString(),
        notes: '',
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record expense');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ArrowDownCircle className="h-5 w-5 text-rose-600" />
            Record Salon Expense
          </h2>
          <p className="text-sm text-slate-500">
            Track salon operational costs in INR (₹).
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
            <strong>Audit Lock Policy:</strong> Submitted expenses cannot be edited or deleted
            directly. Use the Approval Request workflow if changes are needed.
          </p>
        </div>
      )}

      {lastCreated && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
            <div className="min-w-0">
              <p className="font-semibold break-words">
                Recorded {lastCreated.transaction_number} — {formatINR(lastCreated.amount)}
              </p>
              <p className="text-xs text-emerald-700 break-words">{lastCreated.description}</p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={() => setLastCreated(null)} className="shrink-0">
            Dismiss
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Expense Entry Details</CardTitle>
          <CardDescription>Fill in the expense category, amount, and payment details below.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="expense_category_id">Expense Category *</Label>
                <Controller
                  control={form.control}
                  name="category_id"
                  render={({ field }) => (
                    <Select
                      value={field.value}
                      onValueChange={field.onChange}
                      disabled={loadingCats}
                    >
                      <SelectTrigger id="expense_category_id">
                        <SelectValue placeholder={loadingCats ? 'Loading...' : 'Select category'} />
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
                {categoryError && (
                  <div className="flex items-center justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-700">
                    <span>Unable to load categories</span>
                    <button
                      type="button"
                      onClick={loadExpenseCategories}
                      className="inline-flex items-center gap-1 font-semibold underline"
                    >
                      <RefreshCw className="h-3 w-3" /> Retry
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="amount">Amount (₹ INR) *</Label>
                <Input
                  id="amount"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0.01"
                  placeholder="e.g. 500"
                  {...form.register('amount')}
                />
                {form.formState.errors.amount && (
                  <p className="text-xs text-rose-600">{form.formState.errors.amount.message}</p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">Expense Description *</Label>
              <Input
                id="description"
                placeholder="e.g. L'Oréal Hair Color Stock Refill"
                {...form.register('description')}
              />
              {form.formState.errors.description && (
                <p className="text-xs text-rose-600">{form.formState.errors.description.message}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="expense_payment_method">Payment Method *</Label>
                <Controller
                  control={form.control}
                  name="payment_method"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="expense_payment_method">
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
                <Label htmlFor="transaction_date">Expense Date *</Label>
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
                placeholder="Vendor invoice number or remarks..."
                rows={3}
                {...form.register('notes')}
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => form.reset()}
                className="w-full sm:w-auto"
              >
                Reset
              </Button>
              <Button type="submit" size="lg" disabled={submitting || loadingCats} className="w-full sm:w-auto">
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving Expense...
                  </>
                ) : (
                  'Save Expense Entry'
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
