import { useCallback, useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Check,
  Clock,
  Crosshair,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Plus,
  Settings as SettingsIcon,
  ShieldAlert,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { COMPANY_INFO } from '@/config/company';
import { useAuth } from '@/hooks/useAuth';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { supabase } from '@/lib/supabase';
import {
  adminAccountSchema,
  attendanceSettingsSchema,
  changeOwnPasswordSchema,
  salonSettingsSchema,
} from '@/schemas';
import {
  changeOwnEmail,
  changeOwnPassword,
  updateOwnPhone,
} from '@/services/authService';
import {
  createCategory,
  listCategories,
  renameCategory,
  toggleCategoryStatus,
} from '@/services/categoryService';
import {
  getSalonSettings,
  updateAttendanceSettings,
  updateSalonSettings,
} from '@/services/settingsService';
import type { Category, SalonSettings, TransactionType } from '@/types/database';
import { requestBrowserLocation } from '@/utils/format';

type SalonFormValues = z.infer<typeof salonSettingsSchema>;
type PasswordFormValues = z.infer<typeof changeOwnPasswordSchema>;
type AdminAccountFormValues = z.infer<typeof adminAccountSchema> & {
  current_password?: string;
};
type AttendanceFormValues = z.infer<typeof attendanceSettingsSchema>;

export function SettingsPage() {
  const { profile, refreshProfile, refreshSalonSettings } = useAuth();
  const [settings, setSettings] = useState<SalonSettings | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [savingAccount, setSavingAccount] = useState(false);
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [detectingGps, setDetectingGps] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [newIncomeCat, setNewIncomeCat] = useState('');
  const [newExpenseCat, setNewExpenseCat] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState('');
  const [renamingCat, setRenamingCat] = useState(false);
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [accountCurrentPw, setAccountCurrentPw] = useState('');
  const [mapsLinkInput, setMapsLinkInput] = useState('');

  const salonForm = useForm<SalonFormValues>({
    resolver: zodResolver(salonSettingsSchema),
  });
  const { reset: resetSalonForm } = salonForm;

  const accountForm = useForm<AdminAccountFormValues>({
    resolver: zodResolver(adminAccountSchema),
    defaultValues: {
      email: profile?.email || '',
      phone: profile?.phone || '',
    },
  });
  const { reset: resetAccountForm } = accountForm;

  const pwForm = useForm<PasswordFormValues>({
    resolver: zodResolver(changeOwnPasswordSchema),
    defaultValues: { current_password: '', new_password: '', confirm_password: '' },
  });

  const attendanceForm = useForm<AttendanceFormValues>({
    resolver: zodResolver(attendanceSettingsSchema),
    defaultValues: {
      branch_latitude: null,
      branch_longitude: null,
      attendance_radius_meters: 100,
      geofence_enabled: true,
      full_day_min_hours: 8,
      half_day_min_hours: 4,
      clockout_grace_minutes: 30,
      auto_deactivate_missed_clockout: true,
    },
  });
  const { reset: resetAttendanceForm } = attendanceForm;

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [s, cats] = await Promise.all([getSalonSettings(), listCategories(undefined, true)]);
      setSettings(s);
      setCategories(cats);
      resetSalonForm({
        salon_name: COMPANY_INFO.clientName,
        address: s.address,
        phone: s.phone,
        email: s.email,
        currency: s.currency,
        timezone: s.timezone,
        opening_time: s.opening_time.slice(0, 5),
        closing_time: s.closing_time.slice(0, 5),
      });
      resetAttendanceForm({
        branch_latitude: s.branch_latitude ?? null,
        branch_longitude: s.branch_longitude ?? null,
        attendance_radius_meters: s.attendance_radius_meters ?? 100,
        geofence_enabled: s.geofence_enabled ?? true,
        full_day_min_hours: Number(s.full_day_min_hours ?? 8),
        half_day_min_hours: Number(s.half_day_min_hours ?? 4),
        clockout_grace_minutes: Number(s.clockout_grace_minutes ?? 30),
        auto_deactivate_missed_clockout: s.auto_deactivate_missed_clockout ?? true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load settings';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [resetSalonForm, resetAttendanceForm]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useRefreshSignal(loadAll);

  useEffect(() => {
    if (profile && !accountForm.formState.isDirty) {
      resetAccountForm({
        email: profile.email || '',
        phone: profile.phone || '',
      });
    }
  }, [profile, accountForm.formState.isDirty, resetAccountForm]);

  const onSaveSalon = async (values: SalonFormValues) => {
    if (!settings || !profile) return;
    setSavingSettings(true);
    try {
      const updated = await updateSalonSettings(settings.id, {
        ...values,
        salon_name: COMPANY_INFO.clientName,
        updated_by: profile.id,
      });
      setSettings(updated);
      await refreshSalonSettings();
      toast.success('Salon contact & timings updated');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const onSaveAccount = async (values: AdminAccountFormValues) => {
    if (!profile) return;
    const nextEmail = values.email.trim().toLowerCase();
    const prevEmail = profile.email.trim().toLowerCase();
    const emailChanged = nextEmail !== prevEmail;

    if (emailChanged && !accountCurrentPw) {
      toast.error('Please enter your current password to verify the Login Mail ID change.');
      return;
    }

    setSavingAccount(true);
    try {
      if (emailChanged) {
        await changeOwnEmail({
          currentPassword: accountCurrentPw,
          newEmail: nextEmail,
        });
        await supabase.auth.refreshSession();
      }
      await updateOwnPhone(profile.id, values.phone || null);
      await refreshProfile();
      setAccountCurrentPw('');
      toast.success(
        emailChanged
          ? `Admin Login Mail ID updated directly to ${nextEmail} (no confirmation email sent).`
          : 'Admin contact number updated',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update account details');
    } finally {
      setSavingAccount(false);
    }
  };

  const onSaveAttendance = async (values: AttendanceFormValues) => {
    if (!settings || !profile) return;
    setSavingAttendance(true);
    try {
      const updated = await updateAttendanceSettings(settings.id, {
        ...values,
        updated_by: profile.id,
      });
      setSettings(updated);
      await refreshSalonSettings();
      toast.success('Branch attendance location & working hours rules saved');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save attendance settings');
    } finally {
      setSavingAttendance(false);
    }
  };

  const handleCaptureBranchGps = async () => {
    setDetectingGps(true);
    try {
      const pos = await requestBrowserLocation();
      attendanceForm.setValue('branch_latitude', Number(pos.lat.toFixed(6)), {
        shouldDirty: true,
        shouldValidate: true,
      });
      attendanceForm.setValue('branch_longitude', Number(pos.lng.toFixed(6)), {
        shouldDirty: true,
        shouldValidate: true,
      });
      toast.success(
        `Captured current GPS location (±${Math.round(pos.accuracy)}m accuracy)`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to read GPS location. Allow location permission.');
    } finally {
      setDetectingGps(false);
    }
  };

  const handleAddCategory = async (type: TransactionType) => {
    const name = (type === 'INCOME' ? newIncomeCat : newExpenseCat).trim();
    if (name.length < 2) {
      toast.error('Category name must be at least 2 characters');
      return;
    }
    setAddingCat(true);
    try {
      await createCategory(name, type);
      if (type === 'INCOME') setNewIncomeCat('');
      else setNewExpenseCat('');
      toast.success(`${name} added to ${type.toLowerCase()} categories`);
      const cats = await listCategories(undefined, true);
      setCategories(cats);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleToggleCat = async (cat: Category, active: boolean) => {
    try {
      await toggleCategoryStatus(cat.id, active);
      setCategories((prev) =>
        prev.map((c) => (c.id === cat.id ? { ...c, is_active: active } : c)),
      );
      toast.success(`${cat.name} ${active ? 'enabled' : 'disabled'}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update category');
    }
  };

  const handleParseMapsCoordinates = () => {
    const raw = mapsLinkInput.trim();
    if (!raw) return;
    // Matches @lat,lng | ?q=lat,lng | ll=lat,lng | plain "lat, lng"
    const match =
      raw.match(/@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
      raw.match(/[?&](?:q|ll)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/) ||
      raw.match(/^\s*(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)\s*$/);
    if (!match) {
      toast.error('Could not find coordinates. Paste a Google Maps URL with @lat,lng or type "13.0827, 80.2707".');
      return;
    }
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      toast.error('Extracted latitude or longitude is out of range.');
      return;
    }
    attendanceForm.setValue('branch_latitude', Number(lat.toFixed(6)), {
      shouldDirty: true,
      shouldValidate: true,
    });
    attendanceForm.setValue('branch_longitude', Number(lng.toFixed(6)), {
      shouldDirty: true,
      shouldValidate: true,
    });
    setMapsLinkInput('');
    toast.success(`Coordinates extracted: ${lat.toFixed(6)}, ${lng.toFixed(6)}`);
  };

  const handleRenameCat = async (cat: Category) => {
    if (renamingCat) return;
    const clean = editingCatName.trim();
    if (clean.length < 2) {
      toast.error('Category name must be at least 2 characters');
      return;
    }
    setRenamingCat(true);
    try {
      const updated = await renameCategory(cat.id, clean);
      setCategories((prev) => prev.map((c) => (c.id === cat.id ? updated : c)));
      setEditingCatId(null);
      setEditingCatName('');
      toast.success(`Renamed category to ${updated.name}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to rename category');
    } finally {
      setRenamingCat(false);
    }
  };

  const onSavePassword = async (values: PasswordFormValues) => {
    setSavingPassword(true);
    try {
      await changeOwnPassword({
        currentPassword: values.current_password,
        newPassword: values.new_password,
        confirmPassword: values.confirm_password,
      });
      await supabase.auth.refreshSession();
      await refreshProfile();
      pwForm.reset();
      toast.success('Admin password updated successfully');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Password update failed');
    } finally {
      setSavingPassword(false);
    }
  };

  if (loading) return <LoadingState label="Loading settings..." />;

  if (loadError || !settings) {
    return (
      <EmptyState
        title="Unable to load salon settings"
        description={loadError || 'Settings record could not be retrieved.'}
        action={
          <Button type="button" onClick={loadAll}>
            Retry
          </Button>
        }
      />
    );
  }

  const incomeCats = categories.filter((c) => c.category_type === 'INCOME');
  const expenseCats = categories.filter((c) => c.category_type === 'EXPENSE');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900 flex items-center gap-2">
          <SettingsIcon className="h-5 w-5 text-primary" />
          Salon & Application Settings
        </h2>
        <p className="text-sm text-slate-500">
          Configure salon profile, service/expense categories, security credentials, and backups.
        </p>
      </div>

      <Tabs defaultValue="salon">
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="salon">Profile &amp; Password</TabsTrigger>
          <TabsTrigger value="attendance">Attendance &amp; Location</TabsTrigger>
          <TabsTrigger value="categories">Categories</TabsTrigger>
          <TabsTrigger value="backup">Backup &amp; Recovery</TabsTrigger>
        </TabsList>

        <TabsContent value="salon">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Salon Contact & Timings (Client Name Fixed as Lovely Salon) */}
            <Card>
              <CardHeader>
                <CardTitle>Salon Profile &amp; Contact</CardTitle>
                <CardDescription>
                  Update contact number, business email, address, and working hours displayed on bills &amp; exports.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={salonForm.handleSubmit(onSaveSalon)} className="space-y-4">
                  {/* Fixed Client Identity */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E8DFC8] bg-[#FCF9F0] p-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <LovelySalonLogo size="sm" />
                      <div className="min-w-0">
                        <LovelySalonWordmark size="xs" />
                        <p className="text-[11px] text-[#7C5E22]">Fixed Client Brand Name</p>
                      </div>
                    </div>
                    <Badge variant="outline" className="border-[#E5C97B] bg-white text-[#8A6010] text-[10px]">
                      <Lock className="mr-1 h-3 w-3" /> Locked
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="phone">Salon Contact Number</Label>
                      <Input id="phone" placeholder="+91 ..." {...salonForm.register('phone')} />
                      {salonForm.formState.errors.phone && (
                        <p className="text-xs text-rose-600">
                          {salonForm.formState.errors.phone.message}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="salon_email">Salon Business Email</Label>
                      <Input id="salon_email" type="email" {...salonForm.register('email')} />
                      <p className="text-[11px] text-slate-500">
                        Displayed on customer bills &amp; exports (separate from Admin Login Mail ID).
                      </p>
                      {salonForm.formState.errors.email && (
                        <p className="text-xs text-rose-600">
                          {salonForm.formState.errors.email.message}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="address">Address</Label>
                    <Input
                      id="address"
                      placeholder="Street, Area, City, PIN"
                      {...salonForm.register('address')}
                    />
                    {salonForm.formState.errors.address && (
                      <p className="text-xs text-rose-600">
                        {salonForm.formState.errors.address.message}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label>Currency</Label>
                      <Controller
                        control={salonForm.control}
                        name="currency"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="INR">INR (₹ Indian Rupee)</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Timezone</Label>
                      <Controller
                        control={salonForm.control}
                        name="timezone"
                        render={({ field }) => (
                          <Select value={field.value} onValueChange={field.onChange}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Asia/Kolkata">India Standard Time (IST)</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="opening_time">Opening Time</Label>
                      <Input id="opening_time" type="time" {...salonForm.register('opening_time')} />
                      {salonForm.formState.errors.opening_time && (
                        <p className="text-xs text-rose-600">
                          {salonForm.formState.errors.opening_time.message}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="closing_time">Closing Time</Label>
                      <Input id="closing_time" type="time" {...salonForm.register('closing_time')} />
                      {salonForm.formState.errors.closing_time && (
                        <p className="text-xs text-rose-600">
                          {salonForm.formState.errors.closing_time.message}
                        </p>
                      )}
                    </div>
                  </div>

                  <Button type="submit" disabled={savingSettings}>
                    {savingSettings ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                      </>
                    ) : (
                      'Save Salon Details'
                    )}
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Admin Login Mail ID, Contact Number & Password Reset */}
            <Card>
              <CardHeader>
                <CardTitle>Admin Account &amp; Password Reset</CardTitle>
                <CardDescription>
                  Signed in as <strong>{profile?.full_name}</strong> ({profile?.email})
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
                <form onSubmit={accountForm.handleSubmit(onSaveAccount)} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="admin_email">Login Mail ID *</Label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                      <Input
                        id="admin_email"
                        type="email"
                        className="pl-9"
                        placeholder="admin@lovelysalon.in"
                        {...accountForm.register('email')}
                      />
                    </div>
                    {accountForm.formState.errors.email && (
                      <p className="text-xs text-rose-600">
                        {accountForm.formState.errors.email.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="admin_phone">Admin Contact Number</Label>
                    <div className="relative">
                      <Phone className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                      <Input
                        id="admin_phone"
                        type="tel"
                        className="pl-9"
                        placeholder="e.g. 98765 43210"
                        {...accountForm.register('phone')}
                      />
                    </div>
                    {accountForm.formState.errors.phone && (
                      <p className="text-xs text-rose-600">
                        {accountForm.formState.errors.phone.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="admin_account_pw">
                      Current Password <span className="text-xs font-normal text-slate-500">(Required only when changing Mail ID)</span>
                    </Label>
                    <Input
                      id="admin_account_pw"
                      type="password"
                      autoComplete="current-password"
                      placeholder="Verify current password to update email"
                      value={accountCurrentPw}
                      onChange={(e) => setAccountCurrentPw(e.target.value)}
                    />
                  </div>

                  <Button type="submit" variant="outline" disabled={savingAccount}>
                    {savingAccount ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" /> Updating Account...
                      </>
                    ) : (
                      'Update Mail ID & Contact'
                    )}
                  </Button>
                </form>

                <div className="border-t border-[#EFE8D5] pt-5">
                  <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-2 mb-3">
                    <KeyRound className="h-4 w-4 text-primary" />
                    Change Password
                  </h4>
                  <form onSubmit={pwForm.handleSubmit(onSavePassword)} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="current_pw">Current Password *</Label>
                      <div className="relative">
                        <Input
                          id="current_pw"
                          type={showCurrentPw ? 'text' : 'password'}
                          autoComplete="current-password"
                          className="pr-11"
                          {...pwForm.register('current_password')}
                        />
                        <button
                          type="button"
                          onClick={() => setShowCurrentPw((prev) => !prev)}
                          aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                          className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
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

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label htmlFor="new_pw">New Password *</Label>
                        <div className="relative">
                          <Input
                            id="new_pw"
                            type={showNewPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            className="pr-11"
                            {...pwForm.register('new_password')}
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
                        {pwForm.formState.errors.new_password && (
                          <p className="text-xs text-rose-600">
                            {pwForm.formState.errors.new_password.message}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="confirm_pw">Confirm Password *</Label>
                        <div className="relative">
                          <Input
                            id="confirm_pw"
                            type={showConfirmPw ? 'text' : 'password'}
                            autoComplete="new-password"
                            className="pr-11"
                            {...pwForm.register('confirm_password')}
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
                        {pwForm.formState.errors.confirm_password && (
                          <p className="text-xs text-rose-600">
                            {pwForm.formState.errors.confirm_password.message}
                          </p>
                        )}
                      </div>
                    </div>
                    <Button type="submit" disabled={savingPassword}>
                      {savingPassword ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" /> Updating...
                        </>
                      ) : (
                        'Update Password'
                      )}
                    </Button>
                  </form>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="attendance">
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <MapPin className="h-5 w-5 text-primary" />
                Branch Location &amp; Working Hours Rules
              </CardTitle>
              <CardDescription>
                Employees can Clock In &amp; Clock Out only within the configured salon branch GPS radius. Customize minimum working hours for Full Day and Half Day pay.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={attendanceForm.handleSubmit(onSaveAttendance)} className="space-y-5">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      Enforce Branch Location Check
                    </p>
                    <p className="text-xs text-slate-500">
                      Blocks Clock-In and Clock-Out when employee is outside the allowed branch radius.
                    </p>
                  </div>
                  <Controller
                    control={attendanceForm.control}
                    name="geofence_enabled"
                    render={({ field }) => (
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        aria-label="Enforce branch location check"
                      />
                    )}
                  />
                </div>

                <div
                  className={
                    attendanceForm.watch('geofence_enabled')
                      ? 'space-y-3 rounded-xl border border-slate-200 p-4'
                      : 'space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 opacity-75'
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Exact Salon Branch Coordinates
                      </h4>
                      <p className="text-xs text-slate-500">
                        {attendanceForm.watch('geofence_enabled')
                          ? 'Stand inside the salon and capture GPS, or paste a Google Maps URL / coordinates.'
                          : 'Geofence check is currently disabled; coordinates below are saved for when re-enabled.'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={detectingGps || !attendanceForm.watch('geofence_enabled')}
                      onClick={handleCaptureBranchGps}
                    >
                      {detectingGps ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Crosshair className="h-3.5 w-3.5" />
                      )}
                      Use Current GPS
                    </Button>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      value={mapsLinkInput}
                      onChange={(e) => setMapsLinkInput(e.target.value)}
                      placeholder="Paste Google Maps link or '13.0827, 80.2707'..."
                      aria-label="Paste Google Maps link or coordinates"
                      disabled={!attendanceForm.watch('geofence_enabled')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleParseMapsCoordinates();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!attendanceForm.watch('geofence_enabled') || !mapsLinkInput.trim()}
                      onClick={handleParseMapsCoordinates}
                      className="shrink-0"
                    >
                      Extract Coords
                    </Button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="branch_latitude">Latitude *</Label>
                      <Input
                        id="branch_latitude"
                        type="number"
                        inputMode="decimal"
                        step="0.000001"
                        disabled={!attendanceForm.watch('geofence_enabled')}
                        placeholder="e.g. 13.082700"
                        {...attendanceForm.register('branch_latitude')}
                      />
                      {attendanceForm.formState.errors.branch_latitude && (
                        <p className="text-xs text-rose-600">
                          {attendanceForm.formState.errors.branch_latitude.message}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="branch_longitude">Longitude *</Label>
                      <Input
                        id="branch_longitude"
                        type="number"
                        inputMode="decimal"
                        step="0.000001"
                        disabled={!attendanceForm.watch('geofence_enabled')}
                        placeholder="e.g. 80.270700"
                        {...attendanceForm.register('branch_longitude')}
                      />
                      {attendanceForm.formState.errors.branch_longitude && (
                        <p className="text-xs text-rose-600">
                          {attendanceForm.formState.errors.branch_longitude.message}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="attendance_radius_meters">Allowed Radius (Meters) *</Label>
                      <Input
                        id="attendance_radius_meters"
                        type="number"
                        inputMode="numeric"
                        min="20"
                        max="5000"
                        disabled={!attendanceForm.watch('geofence_enabled')}
                        {...attendanceForm.register('attendance_radius_meters')}
                      />
                      {attendanceForm.formState.errors.attendance_radius_meters && (
                        <p className="text-xs text-rose-600">
                          {attendanceForm.formState.errors.attendance_radius_meters.message}
                        </p>
                      )}
                    </div>
                  </div>

                  {attendanceForm.watch('branch_latitude') !== null &&
                    attendanceForm.watch('branch_longitude') !== null &&
                    attendanceForm.watch('branch_latitude') !== undefined &&
                    attendanceForm.watch('branch_longitude') !== undefined &&
                    !(
                      Number(attendanceForm.watch('branch_latitude')) === 0 &&
                      Number(attendanceForm.watch('branch_longitude')) === 0
                    ) && (
                      <div className="pt-1">
                        <a
                          href={`https://www.google.com/maps?q=${attendanceForm.watch('branch_latitude')},${attendanceForm.watch('branch_longitude')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                        >
                          Preview Branch Location on Google Maps
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    )}
                </div>

                <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-primary" />
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Customizable Working Hours Rules
                      </h4>
                      <p className="text-xs text-slate-500">
                        Automatically classifies attendance when employees Clock Out.
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="space-y-1">
                      <Label htmlFor="full_day_min_hours">Full Day Minimum Hours (100% Pay) *</Label>
                      <Input
                        id="full_day_min_hours"
                        type="number"
                        step="0.5"
                        min="0.5"
                        max="24"
                        {...attendanceForm.register('full_day_min_hours')}
                      />
                      {attendanceForm.formState.errors.full_day_min_hours && (
                        <p className="text-xs text-rose-600">
                          {attendanceForm.formState.errors.full_day_min_hours.message}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="half_day_min_hours">Half Day Minimum Hours (50% Pay) *</Label>
                      <Input
                        id="half_day_min_hours"
                        type="number"
                        step="0.5"
                        min="0.5"
                        max="24"
                        {...attendanceForm.register('half_day_min_hours')}
                      />
                      {attendanceForm.formState.errors.half_day_min_hours && (
                        <p className="text-xs text-rose-600">
                          {attendanceForm.formState.errors.half_day_min_hours.message}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600 space-y-1">
                    <p>
                      <strong>&ge; {attendanceForm.watch('full_day_min_hours') || 8} hrs</strong>{' '}
                      worked &rarr; <strong>Present</strong> (100% fixed daily pay)
                    </p>
                    <p>
                      <strong>
                        {attendanceForm.watch('half_day_min_hours') || 4} to{' '}
                        {attendanceForm.watch('full_day_min_hours') || 8} hrs
                      </strong>{' '}
                      worked &rarr; <strong>Half Day</strong> (50% fixed daily pay)
                    </p>
                    <p>
                      <strong>&lt; {attendanceForm.watch('half_day_min_hours') || 4} hrs</strong>{' '}
                      or no Clock-In &rarr; <strong>Absent</strong> (₹0 fixed daily pay)
                    </p>
                  </div>
                </div>

                {/* Missed Clock-Out Auto-Deactivation Policy */}
                <div className="space-y-3 rounded-xl border border-slate-200 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900">
                          Missed Clock-Out Auto-Deactivation Policy
                        </h4>
                        <p className="text-xs text-slate-500">
                          Automatically deactivates Receptionist &amp; Staff accounts if they Clock In and fail to Clock Out past shop closing time ({settings.closing_time.slice(0, 5)}). Signing out normally does not trigger deactivation.
                        </p>
                      </div>
                    </div>
                    <Controller
                      control={attendanceForm.control}
                      name="auto_deactivate_missed_clockout"
                      render={({ field }) => (
                        <Switch
                          checked={field.value ?? true}
                          onCheckedChange={field.onChange}
                          aria-label="Auto-deactivate accounts on missed clock-out"
                        />
                      )}
                    />
                  </div>

                  <div className="space-y-1 max-w-xs">
                    <Label htmlFor="clockout_grace_minutes">
                      Grace Period After Closing Time (Minutes) *
                    </Label>
                    <Input
                      id="clockout_grace_minutes"
                      type="number"
                      min="0"
                      max="240"
                      step="5"
                      disabled={attendanceForm.watch('auto_deactivate_missed_clockout') === false}
                      {...attendanceForm.register('clockout_grace_minutes')}
                    />
                    <p className="text-[11px] text-slate-500">
                      Default: 30 minutes after shop closing time. Deactivated accounts require manual Admin reactivation in Staff Directory.
                    </p>
                    {attendanceForm.formState.errors.clockout_grace_minutes && (
                      <p className="text-xs text-rose-600">
                        {attendanceForm.formState.errors.clockout_grace_minutes.message}
                      </p>
                    )}
                  </div>
                </div>

                <Button type="submit" disabled={savingAttendance}>
                  {savingAttendance ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Saving Rules...
                    </>
                  ) : (
                    'Save Attendance & Location Settings'
                  )}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="categories">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Income Categories */}
            <Card>
              <CardHeader>
                <CardTitle>Income Service Categories</CardTitle>
                <CardDescription>Toggle availability or add new salon services.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddCategory('INCOME');
                  }}
                  className="flex gap-2"
                >
                  <Input
                    aria-label="New income service category"
                    placeholder="New service name (e.g. Keratin Treatment)"
                    value={newIncomeCat}
                    onChange={(e) => setNewIncomeCat(e.target.value)}
                  />
                  <Button type="submit" disabled={addingCat}>
                    <Plus className="h-4 w-4" /> Add
                  </Button>
                </form>

                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {incomeCats.map((cat) => (
                    <div key={cat.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      {editingCatId === cat.id ? (
                        <div className="flex flex-1 items-center gap-2">
                          <Input
                            aria-label={`Edit category name for ${cat.name}`}
                            value={editingCatName}
                            onChange={(e) => setEditingCatName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameCat(cat);
                              } else if (e.key === 'Escape') {
                                setEditingCatId(null);
                              }
                            }}
                            className="h-9"
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={renamingCat}
                            title="Save category name"
                            aria-label={`Save category name ${editingCatName}`}
                            onClick={() => handleRenameCat(cat)}
                          >
                            <Check className="h-4 w-4 text-emerald-600" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={renamingCat}
                            title="Cancel rename"
                            aria-label="Cancel rename"
                            onClick={() => setEditingCatId(null)}
                          >
                            <X className="h-4 w-4 text-slate-400" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-slate-800">{cat.name}</span>
                            {!cat.is_active && <Badge variant="secondary">Inactive</Badge>}
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Rename category"
                              aria-label={`Rename ${cat.name}`}
                              onClick={() => {
                                setEditingCatId(cat.id);
                                setEditingCatName(cat.name);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5 text-slate-500" />
                            </Button>
                            <Switch
                              checked={cat.is_active}
                              aria-label={`Toggle ${cat.name} active`}
                              onCheckedChange={(v) => handleToggleCat(cat, v)}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            {/* Expense Categories */}
            <Card>
              <CardHeader>
                <CardTitle>Expense Categories</CardTitle>
                <CardDescription>Manage salon operational expense classifications.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAddCategory('EXPENSE');
                  }}
                  className="flex gap-2"
                >
                  <Input
                    aria-label="New expense category"
                    placeholder="New expense category"
                    value={newExpenseCat}
                    onChange={(e) => setNewExpenseCat(e.target.value)}
                  />
                  <Button type="submit" disabled={addingCat}>
                    <Plus className="h-4 w-4" /> Add
                  </Button>
                </form>

                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {expenseCats.map((cat) => (
                    <div key={cat.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      {editingCatId === cat.id ? (
                        <div className="flex flex-1 items-center gap-2">
                          <Input
                            aria-label={`Edit category name for ${cat.name}`}
                            value={editingCatName}
                            onChange={(e) => setEditingCatName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleRenameCat(cat);
                              } else if (e.key === 'Escape') {
                                setEditingCatId(null);
                              }
                            }}
                            className="h-9"
                          />
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={renamingCat}
                            title="Save category name"
                            aria-label={`Save category name ${editingCatName}`}
                            onClick={() => handleRenameCat(cat)}
                          >
                            <Check className="h-4 w-4 text-emerald-600" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            disabled={renamingCat}
                            title="Cancel rename"
                            aria-label="Cancel rename"
                            onClick={() => setEditingCatId(null)}
                          >
                            <X className="h-4 w-4 text-slate-400" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-slate-800">{cat.name}</span>
                            {!cat.is_active && <Badge variant="secondary">Inactive</Badge>}
                          </div>
                          <div className="flex items-center gap-2">
                            <Button
                              size="icon"
                              variant="ghost"
                              title="Rename category"
                              aria-label={`Rename ${cat.name}`}
                              onClick={() => {
                                setEditingCatId(cat.id);
                                setEditingCatName(cat.name);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5 text-slate-500" />
                            </Button>
                            <Switch
                              checked={cat.is_active}
                              aria-label={`Toggle ${cat.name} active`}
                              onCheckedChange={(v) => handleToggleCat(cat, v)}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="backup">
          <Card className="max-w-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Database className="h-5 w-5 text-primary" />
                Database Backup & Recovery Policy
              </CardTitle>
              <CardDescription>
                CSV/Excel/PDF exports are financial reports, not full PostgreSQL backups.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-slate-600">
              <p>
                SalonFlow ERP relies on <strong>Supabase Managed PostgreSQL Backups</strong> for
                disaster recovery:
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong>Daily Automated Backups:</strong> Enabled in Supabase Project Settings →
                  Database → Backups (24-hour RPO on Pro, or scheduled <code>pg_dump</code> on Free
                  tier).
                </li>
                <li>
                  <strong>Point-in-Time Recovery (PITR):</strong> Available on Supabase Pro+ for
                  minute-level rollback without losing audit logs.
                </li>
                <li>
                  <strong>Receipt Storage Backups:</strong> Back up the private{' '}
                  <code>receipts</code> Supabase Storage bucket alongside database snapshots.
                </li>
                <li>
                  See <code>README.md</code> for step-by-step <code>pg_dump</code> and{' '}
                  <code>pg_restore</code> CLI commands.
                </li>
              </ul>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
