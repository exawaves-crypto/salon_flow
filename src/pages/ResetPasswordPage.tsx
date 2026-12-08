import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabase } from '@/lib/supabase';
import { changePasswordSchema } from '@/schemas';
import { updateOwnPassword } from '@/services/authService';
import { useAuth } from '@/hooks/useAuth';

type FormValues = z.infer<typeof changePasswordSchema>;

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { refreshProfile } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasValidSession, setHasValidSession] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const form = useForm<FormValues>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { new_password: '', confirm_password: '' },
  });

  useEffect(() => {
    let mounted = true;
    const urlHasRecoveryHint =
      typeof window !== 'undefined' &&
      (window.location.hash.includes('type=recovery') ||
        window.location.search.includes('code=') ||
        window.location.search.includes('type=recovery'));

    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      if (data.session) {
        setHasValidSession(true);
        setCheckingSession(false);
      } else if (urlHasRecoveryHint) {
        // Wait briefly for PKCE / recovery hash event before marking expired
        fallbackTimer = setTimeout(() => {
          if (!mounted) return;
          setCheckingSession(false);
        }, 1500);
      } else {
        setHasValidSession(false);
        setCheckingSession(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN') {
        if (fallbackTimer) clearTimeout(fallbackTimer);
        setHasValidSession(Boolean(session));
        setCheckingSession(false);
      }
    });

    return () => {
      mounted = false;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      subscription.unsubscribe();
    };
  }, []);

  const onSubmit = async (values: FormValues) => {
    setSubmitting(true);
    try {
      await updateOwnPassword(values.new_password);
      await refreshProfile();
      toast.success('Password updated successfully. Redirecting...');
      navigate('/', { replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update password');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-br from-white via-[#FCF9F0] to-[#F8EDCA] p-4 sm:p-6">
      <Card className="w-full max-w-[440px] overflow-hidden rounded-2xl border-[#E5D5AA] shadow-xl shadow-amber-950/10">
        <div className="h-1.5 w-full bg-gradient-to-r from-[#B88416] via-[#F4D56B] to-[#B88416]" />
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex flex-col items-center gap-2">
            <LovelySalonLogo size="lg" />
            <LovelySalonWordmark size="sm" />
          </div>
          <CardTitle>Set New Password</CardTitle>
          <CardDescription>Choose a strong password for your Lovely Salon account.</CardDescription>
        </CardHeader>
        <CardContent>
          {checkingSession ? (
            <div className="flex items-center justify-center py-6 text-sm text-slate-500 gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Verifying recovery link...
            </div>
          ) : !hasValidSession ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
                <p>
                  This password reset link is invalid or has expired. Please request a new reset link
                  from the login page.
                </p>
              </div>
              <Button className="w-full h-11 sm:h-10" asChild>
                <Link to="/login">Back to Login</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="new_password">New Password</Label>
                <div className="relative">
                  <Input
                    id="new_password"
                    type={showNewPw ? 'text' : 'password'}
                    className="pr-11"
                    {...form.register('new_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPw((prev) => !prev)}
                    aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {form.formState.errors.new_password && (
                  <p role="alert" className="text-xs text-rose-600">
                    {form.formState.errors.new_password.message}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirm_password">Confirm Password</Label>
                <div className="relative">
                  <Input
                    id="confirm_password"
                    type={showConfirmPw ? 'text' : 'password'}
                    className="pr-11"
                    {...form.register('confirm_password')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPw((prev) => !prev)}
                    aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {form.formState.errors.confirm_password && (
                  <p role="alert" className="text-xs text-rose-600">
                    {form.formState.errors.confirm_password.message}
                  </p>
                )}
              </div>

              <Button type="submit" className="w-full h-11 sm:h-10" disabled={submitting}>
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Update Password'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
