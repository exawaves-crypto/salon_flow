import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Sparkles,
} from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { z } from 'zod';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { COMPANY_INFO } from '@/config/company';
import { useAuth } from '@/hooks/useAuth';
import { isSupabaseConfigured } from '@/lib/supabase';
import { getDashboardPathForRole } from '@/routes/ProtectedRoute';
import { forgotPasswordSchema, loginSchema } from '@/schemas';
import { fetchOwnProfile, requestPasswordReset, signInWithPassword } from '@/services/authService';
import type { UserRole } from '@/types/database';

type LoginFormValues = z.infer<typeof loginSchema>;
type ForgotFormValues = z.infer<typeof forgotPasswordSchema>;

function isSafeRolePath(role: UserRole, pathname: string): boolean {
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname === '/login') {
    return false;
  }
  if (pathname === '/about') return true;
  if (role === 'STAFF') return pathname.startsWith('/staff/');
  if (pathname === '/transactions' || pathname === '/income/new' || pathname === '/expenses/new') {
    return role === 'ADMIN' || role === 'RECEPTIONIST';
  }
  if (role === 'ADMIN') return pathname.startsWith('/admin/');
  if (role === 'RECEPTIONIST') return pathname.startsWith('/receptionist/');
  return false;
}

export function LoginPage() {
  const { session, profile, loading, authNotice, clearAuthNotice } = useAuth();
  const location = useLocation();
  const [mode, setMode] = useState<'login' | 'forgot'>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const loginForm = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const forgotForm = useForm<ForgotFormValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  if (!loading && session && profile && profile.is_active) {
    const fromLoc = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
    const fromPath = fromLoc?.pathname || '';
    const target = isSafeRolePath(profile.role, fromPath)
      ? `${fromPath}${fromLoc?.search || ''}`
      : getDashboardPathForRole(profile.role);
    return <Navigate to={target} replace />;
  }

  const onLogin = async (values: LoginFormValues) => {
    if (!isSupabaseConfigured) {
      toast.error('Supabase environment variables are not configured.');
      return;
    }
    clearAuthNotice();
    setSubmitting(true);
    try {
      const authData = await signInWithPassword(values.email, values.password);
      const userId = authData.user?.id;
      if (userId) {
        const prof = await fetchOwnProfile(userId);
        if (prof && prof.is_active) {
          toast.success('Signed in successfully');
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid login credentials');
    } finally {
      setSubmitting(false);
    }
  };

  const onForgot = async (values: ForgotFormValues) => {
    if (!isSupabaseConfigured) {
      toast.error('Supabase environment variables are not configured.');
      return;
    }
    setSubmitting(true);
    try {
      await requestPasswordReset(values.email);
      setResetSent(true);
      toast.success('Password reset email sent. Check your inbox.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to send reset email');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] grid grid-cols-1 lg:grid-cols-2 bg-gradient-to-br from-white via-[#FCF9F0] to-[#F8EDCA]">
      {/* Left Brand Panel — Laptop & PC (Shining Gold & White) */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden border-r border-[#E6D7B0] bg-gradient-to-br from-white via-[#FFFDF7] to-[#FAF0CE] p-12 xl:p-16 text-slate-900">
        <div className="pointer-events-none absolute -top-24 -left-24 h-80 w-80 rounded-full bg-[#F6DC7D]/35 blur-3xl" />
        <div className="pointer-events-none absolute bottom-0 right-0 h-96 w-96 rounded-full bg-[#D4AF37]/20 blur-3xl" />

        <div className="relative flex items-center gap-3.5">
          <LovelySalonLogo size="lg" />
          <div className="space-y-0.5">
            <LovelySalonWordmark size="md" />
            <p className="text-xs font-medium uppercase tracking-widest text-[#8B6516]">
              {COMPANY_INFO.clientTagline}
            </p>
          </div>
        </div>

        <div className="relative max-w-md space-y-5 my-auto">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#E5C97B] bg-white/90 px-3 py-1 text-xs font-semibold text-[#9A6B0C] shadow-sm">
            <Sparkles className="h-3.5 w-3.5 text-[#C8931A]" />
            <span>{COMPANY_INFO.appName} by {COMPANY_INFO.name}</span>
          </div>
          <h2 className="text-3xl xl:text-4xl font-bold tracking-tight leading-tight text-slate-900">
            Manage Your Salon, Simply.
          </h2>
          <p className="text-sm xl:text-base text-slate-600 leading-relaxed">
            Manage daily income, WhatsApp receipts, coupons, staff payroll, and cash flow all in one luminous workspace.
          </p>
          <div className="h-px w-24 bg-gradient-to-r from-[#D4AF37] to-transparent" />
        </div>

        <div className="relative flex items-center justify-between text-xs font-medium text-[#7D6538]">
          <span>{COMPANY_INFO.clientName} &middot; {COMPANY_INFO.appName}</span>
          <span>Secure &middot; Simple &middot; Organized</span>
        </div>
      </div>

      {/* Right Sign-In Panel — Mobile, Tablet, Laptop & PC */}
      <div className="flex flex-col items-center justify-center p-4 sm:p-8 lg:p-12">
        <div className="w-full max-w-[440px] space-y-5">
          {/* Compact Brand Header for Mobile & Tablet */}
          <div className="flex flex-col items-center text-center lg:hidden space-y-2">
            <LovelySalonLogo size="lg" />
            <LovelySalonWordmark size="md" className="mt-1" />
            <p className="text-xs font-medium text-[#8B6516]">
              {COMPANY_INFO.appName} &middot; {COMPANY_INFO.clientTagline}
            </p>
          </div>

          {!isSupabaseConfigured && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" />
              <div>
                <p className="font-semibold">Supabase Not Configured</p>
                <p className="mt-0.5">
                  Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in{' '}
                  <code>.env</code> to connect to your Supabase project.
                </p>
              </div>
            </div>
          )}

          {authNotice && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-600" />
              <p>{authNotice}</p>
            </div>
          )}

          <Card className="overflow-hidden rounded-2xl border-[#E5D5AA] bg-white/95 shadow-xl shadow-amber-950/10">
            <div className="h-1.5 w-full bg-gradient-to-r from-[#B88416] via-[#F4D56B] to-[#B88416]" />
            <CardHeader className="space-y-1.5 pb-4">
              <CardTitle className="text-xl font-bold text-slate-900">
                {mode === 'login' ? 'Welcome Back!' : 'Reset password'}
              </CardTitle>
              <CardDescription>
                {mode === 'login'
                  ? `Sign in to access the ${COMPANY_INFO.clientName} dashboard.`
                  : 'Enter your registered email to receive a password reset link.'}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {mode === 'login' ? (
                <form onSubmit={loginForm.handleSubmit(onLogin)} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Email Address</Label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                      <Input
                        id="email"
                        type="email"
                        placeholder="staff@yoursalon.in"
                        className="h-10 pl-10"
                        autoComplete="email"
                        {...loginForm.register('email')}
                      />
                    </div>
                    {loginForm.formState.errors.email && (
                      <p className="text-xs text-rose-600">
                        {loginForm.formState.errors.email.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="password">Password</Label>
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setResetSent(false);
                        }}
                        className="min-h-[32px] px-1 text-xs font-medium text-[#7C5306] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
                      >
                        Forgot Password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock aria-hidden="true" className="absolute left-3.5 top-3.5 sm:top-3 h-4 w-4 text-slate-500" />
                      <Input
                        id="password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Enter your password"
                        className="h-11 sm:h-10 pl-10 pr-11"
                        autoComplete="current-password"
                        {...loginForm.register('password')}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {loginForm.formState.errors.password && (
                      <p role="alert" className="text-xs text-rose-600">
                        {loginForm.formState.errors.password.message}
                      </p>
                    )}
                  </div>

                  <Button type="submit" className="w-full h-11 sm:h-10 text-sm font-semibold" disabled={submitting}>
                    {submitting ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Signing in...
                      </>
                    ) : (
                      'Sign In'
                    )}
                  </Button>
                </form>
              ) : (
                <form onSubmit={forgotForm.handleSubmit(onForgot)} className="space-y-4">
                  {resetSent ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm text-emerald-800">
                      If an account exists for that email, a reset link has been sent.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <Label htmlFor="reset-email">Email Address</Label>
                      <Input
                        id="reset-email"
                        type="email"
                        placeholder="staff@yoursalon.in"
                        className="h-10"
                        {...forgotForm.register('email')}
                      />
                      {forgotForm.formState.errors.email && (
                        <p className="text-xs text-rose-600">
                          {forgotForm.formState.errors.email.message}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col gap-2">
                    {!resetSent && (
                      <Button type="submit" className="w-full h-11 sm:h-10" disabled={submitting}>
                        {submitting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          'Send Reset Link'
                        )}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      className="w-full"
                      onClick={() => setMode('login')}
                    >
                      <ArrowLeft className="h-4 w-4" />
                      Back to Login
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          <div className="space-y-1 text-center">
            <p className="text-xs text-[#6B5B3E]">
              SalonFlow ERP &middot; Secure &middot; Simple &middot; Organized
            </p>
            <p className="text-[11px] font-semibold text-[#8A661B]">
              {COMPANY_INFO.poweredByText}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
