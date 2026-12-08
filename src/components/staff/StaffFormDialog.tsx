import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, KeyRound, Loader2, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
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
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { STAFF_DESIGNATIONS, staffProfileSchema } from '@/schemas';
import {
  createStaffLoginAccount,
  createStaffProfile,
  deleteStaffProfile,
  isStaffEmailAvailable,
  SALARY_METHOD_LABELS,
  updateStaffProfile,
} from '@/services/staffService';
import type { SalaryMethod, StaffProfile } from '@/types/database';
import { toISTDateString } from '@/utils/format';

type StaffFormValues = z.infer<typeof staffProfileSchema>;

const SALARY_METHODS: SalaryMethod[] = [
  'FIXED_DAILY',
  'PER_CUSTOMER',
  'PERCENTAGE_COMMISSION',
  'FIXED_PLUS_COMMISSION',
  'CUSTOM_DAILY',
];

function normalizeDesignation(raw?: string | null): (typeof STAFF_DESIGNATIONS)[number] {
  return raw?.trim().toLowerCase() === 'receptionist' ? 'Receptionist' : 'Stylist';
}

export function StaffFormDialog({
  open,
  onOpenChange,
  staff,
  existingStaff = [],
  suggestedEmployeeCode,
  onSuccess,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staff: StaffProfile | null;
  existingStaff?: StaffProfile[];
  suggestedEmployeeCode?: string;
  onSuccess: () => void;
}) {
  const { profile } = useAuth();
  const isEdit = Boolean(staff);
  const [saving, setSaving] = useState(false);
  const [createLoginNow, setCreateLoginNow] = useState(false);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showQuickPw, setShowQuickPw] = useState(false);
  const [quickLoginError, setQuickLoginError] = useState<string | null>(null);

  const form = useForm<StaffFormValues>({
    resolver: zodResolver(staffProfileSchema),
    defaultValues: {
      employee_code: suggestedEmployeeCode || 'EMP-001',
      full_name: '',
      phone: '',
      email: '',
      designation: 'Stylist',
      joining_date: toISTDateString(),
      employment_status: 'ACTIVE',
      notes: '',
      salary_method: 'FIXED_DAILY',
      fixed_daily_amount: 500,
      per_customer_amount: 0,
      commission_percentage: 0,
      effective_from: toISTDateString(),
      salary_notes: '',
    },
  });

  const { reset, watch, setValue } = form;
  const watchedMethod = watch('salary_method');
  const watchedDesignation = watch('designation');
  const watchedStatus = watch('employment_status');

  const handleSalaryMethodChange = (method: StaffFormValues['salary_method']) => {
    setValue('salary_method', method, { shouldDirty: true, shouldValidate: true });
    if (method !== 'FIXED_DAILY' && method !== 'FIXED_PLUS_COMMISSION') {
      setValue('fixed_daily_amount', 0, { shouldValidate: true });
    }
    if (method !== 'PER_CUSTOMER') {
      setValue('per_customer_amount', 0, { shouldValidate: true });
    }
    if (method !== 'PERCENTAGE_COMMISSION' && method !== 'FIXED_PLUS_COMMISSION') {
      setValue('commission_percentage', 0, { shouldValidate: true });
    }
  };

  useEffect(() => {
    if (!open) return;
    setCreateLoginNow(false);
    setLoginEmail('');
    setLoginPassword('');
    if (staff) {
      const currentSetting = staff.current_salary_setting;
      reset({
        employee_code: staff.employee_code,
        full_name: staff.full_name,
        phone: staff.phone,
        email: staff.email || '',
        designation: normalizeDesignation(staff.designation),
        joining_date: staff.joining_date,
        employment_status: staff.employment_status,
        notes: staff.notes || '',
        salary_method: currentSetting?.salary_method ?? 'FIXED_DAILY',
        fixed_daily_amount: Number(currentSetting?.fixed_daily_amount ?? 0),
        per_customer_amount: Number(currentSetting?.per_customer_amount ?? 0),
        commission_percentage: Number(currentSetting?.commission_percentage ?? 0),
        effective_from: currentSetting?.effective_from ?? toISTDateString(),
        salary_notes: currentSetting?.notes || '',
      });
    } else {
      reset({
        employee_code: suggestedEmployeeCode || 'EMP-001',
        full_name: '',
        phone: '',
        email: '',
        designation: 'Stylist',
        joining_date: toISTDateString(),
        employment_status: 'ACTIVE',
        notes: '',
        salary_method: 'FIXED_DAILY',
        fixed_daily_amount: 500,
        per_customer_amount: 0,
        commission_percentage: 0,
        effective_from: toISTDateString(),
        salary_notes: '',
      });
    }
  }, [open, staff, suggestedEmployeeCode, reset]);

  const onSubmit = async (values: StaffFormValues) => {
    const cleanProfileEmail = (values.email || '').trim().toLowerCase();
    const cleanLoginEmail =
      !staff && createLoginNow ? (loginEmail || values.email || '').trim().toLowerCase() : '';

    setQuickLoginError(null);

    if (!staff && createLoginNow) {
      if (values.employment_status === 'INACTIVE') {
        const msg = 'Cannot create a login for an Inactive member. Set status to Active first.';
        setQuickLoginError(msg);
        toast.error(msg);
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanLoginEmail)) {
        const msg = 'Enter a valid login email for the portal account.';
        setQuickLoginError(msg);
        toast.error(msg);
        return;
      }
      if (loginPassword.length < 8) {
        const msg = 'Portal login password must be at least 8 characters.';
        setQuickLoginError(msg);
        toast.error(msg);
        return;
      }
    }

    const emailTakenLocally = (candidate: string) =>
      Boolean(
        candidate &&
          existingStaff.some(
            (s) =>
              s.id !== staff?.id &&
              ((s.email || '').trim().toLowerCase() === candidate ||
                (s.login_account?.email || '').trim().toLowerCase() === candidate),
          ),
      );

    if (cleanProfileEmail && emailTakenLocally(cleanProfileEmail)) {
      form.setError('email', {
        message: 'This email is already assigned to another team member.',
      });
      toast.error('Each team member must have a unique email address.');
      return;
    }

    if (cleanLoginEmail && emailTakenLocally(cleanLoginEmail)) {
      toast.error(
        'This login email is already assigned to another team member or role. Enter a unique email.',
      );
      return;
    }

    setSaving(true);
    try {
      if (cleanProfileEmail) {
        const available = await isStaffEmailAvailable(cleanProfileEmail, staff?.id);
        if (!available) {
          form.setError('email', {
            message: 'This email is already registered to another user or team member.',
          });
          toast.error('This email address is already in use.');
          return;
        }
      }

      if (cleanLoginEmail && cleanLoginEmail !== cleanProfileEmail) {
        const loginAvailable = await isStaffEmailAvailable(cleanLoginEmail);
        if (!loginAvailable) {
          toast.error('This login email is already registered to another account.');
          return;
        }
      }

      const payload = {
        ...values,
        email: cleanProfileEmail || undefined,
        created_by: profile?.id,
      };
      if (staff) {
        await updateStaffProfile(staff.id, payload);
        toast.success(`Updated ${values.full_name} (${values.employee_code})`);
      } else {
        const created = await createStaffProfile(payload);
        if (createLoginNow) {
          try {
            await createStaffLoginAccount(created.id, cleanLoginEmail, loginPassword);
            toast.success(
              `Created ${values.designation} profile & ${
                values.designation === 'Receptionist' ? 'Receptionist' : 'Employee Portal'
              } login for ${values.full_name}`,
            );
          } catch (loginErr) {
            // Roll back profile so failed login creation never leaves partial duplicate state
            await deleteStaffProfile(created.id).catch(() => {});
            toast.error(
              loginErr instanceof Error
                ? loginErr.message
                : 'Unable to create login account. Please use a unique email.',
            );
            return;
          }
        } else {
          toast.success(`Created ${values.designation.toLowerCase()} profile for ${values.full_name}`);
        }
      }
      onOpenChange(false);
      onSuccess();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save staff profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCheck className="h-5 w-5 text-primary" />
            {isEdit ? `Edit Staff Profile (${staff?.employee_code})` : 'Add Team Member'}
          </DialogTitle>
          <DialogDescription>
            Choose Stylist or Receptionist, configure daily salary, and optionally issue portal login in one place.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          {/* Basic Profile Section */}
          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Employee Information
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <Label htmlFor="employee_code">Employee ID *</Label>
                <Input
                  id="employee_code"
                  placeholder="EMP-001"
                  {...form.register('employee_code')}
                />
                {form.formState.errors.employee_code && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.employee_code.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="full_name">Full Name *</Label>
                <Input
                  id="full_name"
                  placeholder="e.g. Ananya Verma"
                  {...form.register('full_name')}
                />
                {form.formState.errors.full_name && (
                  <p className="text-xs text-rose-600">{form.formState.errors.full_name.message}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="phone">Phone Number *</Label>
                <Input
                  id="phone"
                  type="tel"
                  placeholder="+91 98765 43210"
                  {...form.register('phone')}
                />
                {form.formState.errors.phone && (
                  <p className="text-xs text-rose-600">{form.formState.errors.phone.message}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="email">Email (Optional)</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="stylist@salon.in"
                  {...form.register('email')}
                />
                {form.formState.errors.email && (
                  <p className="text-xs text-rose-600">{form.formState.errors.email.message}</p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="staff_designation">Role / Designation *</Label>
                <Controller
                  control={form.control}
                  name="designation"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="staff_designation">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STAFF_DESIGNATIONS.map((roleOpt) => (
                          <SelectItem key={roleOpt} value={roleOpt}>
                            {roleOpt}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
                <p className="text-[11px] text-slate-500">
                  {watchedDesignation === 'Receptionist'
                    ? 'Front-desk billing, cash closing, Clock-In/Out & salary (excluded from service bills).'
                    : 'Performs salon services & gets Employee Portal Clock-In/Out & salary.'}
                </p>
                {form.formState.errors.designation && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.designation.message}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="joining_date">Joining Date *</Label>
                <Input id="joining_date" type="date" {...form.register('joining_date')} />
                {form.formState.errors.joining_date && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.joining_date.message}
                  </p>
                )}
              </div>

              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="staff_employment_status">Employment Status *</Label>
                <Controller
                  control={form.control}
                  name="employment_status"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="staff_employment_status">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ACTIVE">Active</SelectItem>
                        <SelectItem value="ON_LEAVE">On Leave</SelectItem>
                        <SelectItem value="INACTIVE">Inactive</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="staff_notes">Notes</Label>
              <Textarea
                id="staff_notes"
                rows={2}
                placeholder="Specializations, shift timings, or internal remarks..."
                {...form.register('notes')}
              />
            </div>
          </div>

          {/* Salary Configuration Section */}
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                Salary Configuration (Effective-Dated)
              </h4>
              <span className="text-[11px] text-slate-500">
                Past approved/paid salary snapshots stay unchanged.
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="space-y-1">
                <Label htmlFor="staff_salary_method">Salary Calculation Method *</Label>
                <Controller
                  control={form.control}
                  name="salary_method"
                  render={({ field }) => (
                    <Select value={field.value} onValueChange={handleSalaryMethodChange}>
                      <SelectTrigger id="staff_salary_method">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SALARY_METHODS.map((m) => (
                          <SelectItem key={m} value={m}>
                            {SALARY_METHOD_LABELS[m]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="effective_from">Effective From Date *</Label>
                <Input id="effective_from" type="date" {...form.register('effective_from')} />
                {isEdit && staff?.current_salary_setting?.effective_from === watch('effective_from') && (
                  <p className="text-[11px] text-amber-700">
                    Same effective date will overwrite that date&apos;s rule. Pick a newer date to keep rate history.
                  </p>
                )}
                {form.formState.errors.effective_from && (
                  <p className="text-xs text-rose-600">
                    {form.formState.errors.effective_from.message}
                  </p>
                )}
              </div>

              {(watchedMethod === 'FIXED_DAILY' || watchedMethod === 'FIXED_PLUS_COMMISSION') && (
                <div className="space-y-1">
                  <Label htmlFor="fixed_daily_amount">Fixed Daily Amount (₹)</Label>
                  <Input
                    id="fixed_daily_amount"
                    type="number"
                    step="0.01"
                    min="0"
                    {...form.register('fixed_daily_amount')}
                  />
                  {form.formState.errors.fixed_daily_amount && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.fixed_daily_amount.message}
                    </p>
                  )}
                </div>
              )}

              {watchedMethod === 'PER_CUSTOMER' && (
                <div className="space-y-1">
                  <Label htmlFor="per_customer_amount">Amount Per Customer (₹)</Label>
                  <Input
                    id="per_customer_amount"
                    type="number"
                    step="0.01"
                    min="0"
                    {...form.register('per_customer_amount')}
                  />
                  {form.formState.errors.per_customer_amount && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.per_customer_amount.message}
                    </p>
                  )}
                </div>
              )}

              {(watchedMethod === 'PERCENTAGE_COMMISSION' ||
                watchedMethod === 'FIXED_PLUS_COMMISSION') && (
                <div className="space-y-1">
                  <Label htmlFor="commission_percentage">Commission Percentage (%)</Label>
                  <Input
                    id="commission_percentage"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    {...form.register('commission_percentage')}
                  />
                  {form.formState.errors.commission_percentage && (
                    <p className="text-xs text-rose-600">
                      {form.formState.errors.commission_percentage.message}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="salary_notes">Salary Config Note (Optional)</Label>
                <Input
                  id="salary_notes"
                  placeholder="e.g. Revised monthly rate effective from Dec 1"
                  {...form.register('salary_notes')}
                />
              </div>
            </div>
          </div>

          {!isEdit && (
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-start gap-2">
                  <KeyRound className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                      Create Login Account Now (Optional)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Automatically assigns{' '}
                      <strong>
                        {watchedDesignation === 'Receptionist' ? 'Receptionist' : 'Employee Portal'}
                      </strong>{' '}
                      permissions matching the selected role.
                    </p>
                  </div>
                </div>
                <Switch
                  aria-label="Create login account now"
                  checked={createLoginNow}
                  disabled={watchedStatus === 'INACTIVE'}
                  onCheckedChange={(checked) => {
                    setCreateLoginNow(checked);
                    setQuickLoginError(null);
                    if (checked && !loginEmail) {
                      setLoginEmail(form.getValues('email') || '');
                    }
                  }}
                />
              </div>

              {createLoginNow && (
                <div className="space-y-2 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="quick_login_email">Login Email *</Label>
                      <Input
                        id="quick_login_email"
                        type="email"
                        placeholder="login@salon.in"
                        value={loginEmail}
                        onChange={(e) => {
                          setLoginEmail(e.target.value);
                          if (quickLoginError) setQuickLoginError(null);
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quick_login_password">Password (min 8 chars) *</Label>
                      <div className="relative">
                        <Input
                          id="quick_login_password"
                          type={showQuickPw ? 'text' : 'password'}
                          placeholder="Minimum 8 characters"
                          className="pr-11"
                          value={loginPassword}
                          onChange={(e) => {
                            setLoginPassword(e.target.value);
                            if (quickLoginError) setQuickLoginError(null);
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => setShowQuickPw((prev) => !prev)}
                          aria-label={showQuickPw ? 'Hide password' : 'Show password'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                        >
                          {showQuickPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                  {quickLoginError && (
                    <p role="alert" className="text-xs text-rose-600">
                      {quickLoginError}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {isEdit ? 'Save Staff Updates' : 'Create Staff Profile'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
