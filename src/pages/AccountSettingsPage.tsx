import { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, KeyRound, Loader2, Mail, Phone, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { supabase } from '@/lib/supabase';
import { changeOwnEmailSchema, changeOwnPasswordSchema } from '@/schemas';
import { changeOwnEmail, changeOwnPassword, updateOwnPhone } from '@/services/authService';

type PasswordFormValues = z.infer<typeof changeOwnPasswordSchema>;
type EmailFormValues = z.infer<typeof changeOwnEmailSchema>;

export function AccountSettingsPage() {
  const { profile, refreshProfile } = useAuth();
  const [savingPw, setSavingPw] = useState(false);
  const [savingEmail, setSavingEmail] = useState(false);
  const [savingPhone, setSavingPhone] = useState(false);
  const [phoneInput, setPhoneInput] = useState(profile?.phone || '');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [showEmailPw, setShowEmailPw] = useState(false);

  const pwForm = useForm<PasswordFormValues>({
    resolver: zodResolver(changeOwnPasswordSchema),
    defaultValues: { current_password: '', new_password: '', confirm_password: '' },
  });

  const emailForm = useForm<EmailFormValues>({
    resolver: zodResolver(changeOwnEmailSchema),
    defaultValues: { email: profile?.email || '', current_password: '' },
  });

  useEffect(() => {
    if (profile) {
      setPhoneInput(profile.phone || '');
      if (!emailForm.formState.isDirty) {
        emailForm.reset({ email: profile.email || '', current_password: '' });
      }
    }
  }, [profile, emailForm]);

  const handlePageRefresh = useCallback(async () => {
    await refreshProfile();
  }, [refreshProfile]);

  useRefreshSignal(handlePageRefresh);

  const onSavePassword = async (values: PasswordFormValues) => {
    if (!profile) return;
    const wasForced = Boolean(profile.must_change_password);
    setSavingPw(true);
    try {
      await changeOwnPassword({
        currentPassword: values.current_password,
        newPassword: values.new_password,
        confirmPassword: values.confirm_password,
      });
      pwForm.reset();
      if (wasForced) {
        toast.success('Temporary password replaced. Please sign in with your new password.');
        await supabase.auth.signOut();
        return;
      }
      await refreshProfile();
      toast.success('Your password has been updated.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to change password');
    } finally {
      setSavingPw(false);
    }
  };

  const onSaveEmail = async (values: EmailFormValues) => {
    if (!profile) return;
    const nextEmail = values.email.trim().toLowerCase();
    if (nextEmail === profile.email.trim().toLowerCase()) {
      toast.info('Please enter a different email address to update.');
      return;
    }
    setSavingEmail(true);
    try {
      const result = await changeOwnEmail({
        currentPassword: values.current_password,
        newEmail: nextEmail,
      });
      await supabase.auth.refreshSession();
      await refreshProfile();
      emailForm.reset({ email: result.email, current_password: '' });
      toast.success(`Login email updated directly to ${result.email}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to change email');
    } finally {
      setSavingEmail(false);
    }
  };

  const onSavePhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingPhone(true);
    try {
      await updateOwnPhone(profile.id, phoneInput || null);
      await refreshProfile();
      toast.success('Contact phone updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update contact number');
    } finally {
      setSavingPhone(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-primary" />
          Account &amp; Security Settings
        </h2>
        <p className="text-sm text-slate-500">
          Manage your own login email, contact number, and password directly inside SalonFlow ERP without confirmation emails.
        </p>
      </div>

      {profile?.must_change_password && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" />
          <div>
            <p className="font-semibold">Temporary Password Active</p>
            <p className="mt-0.5 text-xs sm:text-sm">
              Your administrator reset your password. Please set a new private password below to continue securely.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Email & Contact Card */}
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Login Email &amp; Contact</CardTitle>
                <CardDescription>
                  Signed in as <strong>{profile?.full_name}</strong>
                </CardDescription>
              </div>
              <Badge variant="outline">{profile?.role}</Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <form onSubmit={emailForm.handleSubmit(onSaveEmail)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="own_new_email">Registered Login Email *</Label>
                <div className="relative">
                  <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="own_new_email"
                    type="email"
                    className="pl-9"
                    placeholder="name@salon.in"
                    {...emailForm.register('email')}
                  />
                </div>
                {emailForm.formState.errors.email && (
                  <p className="text-xs text-rose-600">{emailForm.formState.errors.email.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="own_email_current_pw">Current Password (to verify change) *</Label>
                <div className="relative">
                  <Input
                    id="own_email_current_pw"
                    type={showEmailPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    className="pr-11"
                    placeholder="Enter current password"
                    {...emailForm.register('current_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowEmailPw((v) => !v)}
                    aria-label={showEmailPw ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    {showEmailPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {emailForm.formState.errors.current_password && (
                  <p className="text-xs text-rose-600">
                    {emailForm.formState.errors.current_password.message}
                  </p>
                )}
              </div>

              <Button type="submit" disabled={savingEmail}>
                {savingEmail ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Updating Email...
                  </>
                ) : (
                  'Update Email Directly'
                )}
              </Button>
            </form>

            <form onSubmit={onSavePhone} className="space-y-3 border-t border-slate-100 pt-4">
              <div className="space-y-1.5">
                <Label htmlFor="own_phone">Contact Number</Label>
                <div className="relative">
                  <Phone className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="own_phone"
                    type="tel"
                    className="pl-9"
                    placeholder="e.g. 9876543210"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" variant="outline" size="sm" disabled={savingPhone}>
                {savingPhone ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                  </>
                ) : (
                  'Save Phone Number'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        {/* Change Own Password Card */}
        <Card>
          <CardHeader>
            <CardTitle>Change Password</CardTitle>
            <CardDescription>
              Verify your current password and choose a strong new password (min 8 characters).
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={pwForm.handleSubmit(onSavePassword)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="own_current_pw">Current Password *</Label>
                <div className="relative">
                  <Input
                    id="own_current_pw"
                    type={showCurrentPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    className="pr-11"
                    {...pwForm.register('current_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPw((v) => !v)}
                    aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {pwForm.formState.errors.current_password && (
                  <p className="text-xs text-rose-600">
                    {pwForm.formState.errors.current_password.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="own_new_pw">New Password *</Label>
                <div className="relative">
                  <Input
                    id="own_new_pw"
                    type={showNewPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="pr-11"
                    {...pwForm.register('new_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((v) => !v)}
                    aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {pwForm.formState.errors.new_password && (
                  <p className="text-xs text-rose-600">{pwForm.formState.errors.new_password.message}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="own_confirm_pw">Confirm New Password *</Label>
                <div className="relative">
                  <Input
                    id="own_confirm_pw"
                    type={showConfirmPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    className="pr-11"
                    {...pwForm.register('confirm_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw((v) => !v)}
                    aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
                  >
                    {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {pwForm.formState.errors.confirm_password && (
                  <p className="text-xs text-rose-600">
                    {pwForm.formState.errors.confirm_password.message}
                  </p>
                )}
              </div>

              <Button type="submit" disabled={savingPw}>
                {savingPw ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Updating Password...
                  </>
                ) : (
                  'Change Password'
                )}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
