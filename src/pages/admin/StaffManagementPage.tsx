import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Edit,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Loader2,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { StatCard } from '@/components/common/StatCard';
import { StaffFormDialog } from '@/components/staff/StaffFormDialog';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { triggerSessionWatchdog } from '@/services/authService';
import {
  createStaffLoginAccount,
  deleteStaffMember,
  EMPLOYMENT_STATUS_LABELS,
  formatSalaryRateSummary,
  isStaffEmailAvailable,
  listStaffProfiles,
  listStaffSalarySettings,
  resetStaffLoginPassword,
  SALARY_METHOD_LABELS,
  toggleStaffLoginStatus,
  updateStaffEmploymentStatus,
  updateStaffLoginEmail,
} from '@/services/staffService';
import type { StaffEmploymentStatus, StaffProfile, StaffSalarySetting } from '@/types/database';
import { formatISTDate, formatISTDateTime } from '@/utils/format';

export function StaffManagementPage() {
  const [searchParams] = useSearchParams();
  const initialRole = searchParams.get('role');
  const [staffList, setStaffList] = useState<StaffProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'Stylist' | 'Receptionist'>(
    initialRole === 'Receptionist' ? 'Receptionist' : initialRole === 'Stylist' ? 'Stylist' : 'ALL',
  );
  const [statusFilter, setStatusFilter] = useState<StaffEmploymentStatus | 'ALL'>('ALL');

  const [formOpen, setFormOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<StaffProfile | null>(null);

  const [historyStaff, setHistoryStaff] = useState<StaffProfile | null>(null);
  const [salaryHistory, setSalaryHistory] = useState<StaffSalarySetting[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Employee Portal Login Dialog
  const [loginTarget, setLoginTarget] = useState<StaffProfile | null>(null);
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [confirmLoginPassword, setConfirmLoginPassword] = useState('');
  const [requirePwChange, setRequirePwChange] = useState(true);
  const [savingLogin, setSavingLogin] = useState(false);

  // Permanent Delete Confirmation Dialog
  const [deleteTarget, setDeleteTarget] = useState<StaffProfile | null>(null);
  const [deletingStaff, setDeletingStaff] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [togglingStaffId, setTogglingStaffId] = useState<string | null>(null);
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      await triggerSessionWatchdog();
      const data = await listStaffProfiles();
      setStaffList(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load staff profiles';
      setLoadError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  useRefreshSignal(loadStaff);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staffList.filter((s) => {
      if (statusFilter !== 'ALL' && s.employment_status !== statusFilter) return false;
      if (roleFilter === 'Receptionist' && s.designation.trim().toLowerCase() !== 'receptionist') {
        return false;
      }
      if (roleFilter === 'Stylist' && s.designation.trim().toLowerCase() === 'receptionist') {
        return false;
      }
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.employee_code.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.designation.toLowerCase().includes(q)
      );
    });
  }, [staffList, search, statusFilter, roleFilter]);

  const counts = useMemo(() => {
    return {
      total: staffList.length,
      active: staffList.filter((s) => s.employment_status === 'ACTIVE').length,
      onLeave: staffList.filter((s) => s.employment_status === 'ON_LEAVE').length,
      inactive: staffList.filter((s) => s.employment_status === 'INACTIVE').length,
    };
  }, [staffList]);

  const suggestedCode = useMemo(() => {
    const maxNum = staffList.reduce((max, item) => {
      const match = item.employee_code?.match(/EMP-(\d+)/i);
      const parsed = match ? Number.parseInt(match[1], 10) : 0;
      return Number.isFinite(parsed) && parsed > max ? parsed : max;
    }, 0);
    return `EMP-${String(maxNum + 1).padStart(3, '0')}`;
  }, [staffList]);

  const handleToggleStatus = async (staff: StaffProfile) => {
    if (togglingStaffId === staff.id) return;
    const nextStatus: StaffEmploymentStatus =
      staff.employment_status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setTogglingStaffId(staff.id);
    try {
      await updateStaffEmploymentStatus(staff.id, nextStatus);
      toast.success(
        `${staff.full_name} marked ${nextStatus === 'ACTIVE' ? 'Active' : 'Inactive'}`,
      );
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update staff status');
    } finally {
      setTogglingStaffId(null);
    }
  };

  const openSalaryHistory = async (staff: StaffProfile) => {
    setHistoryStaff(staff);
    setLoadingHistory(true);
    try {
      const rows = await listStaffSalarySettings(staff.id);
      setSalaryHistory(rows);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to load salary config history');
    } finally {
      setLoadingHistory(false);
    }
  };

  const openLoginDialog = (staff: StaffProfile) => {
    setLoginTarget(staff);
    setLoginEmail(staff.login_account?.email || staff.email || '');
    setLoginPassword('');
    setConfirmLoginPassword('');
    setRequirePwChange(true);
  };

  const handleCreateLogin = async () => {
    if (!loginTarget) return;
    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Please enter a valid login email.');
      return;
    }
    if (loginPassword.length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }

    const usedLocally = staffList.some(
      (s) =>
        s.id !== loginTarget.id &&
        ((s.email || '').trim().toLowerCase() === cleanEmail ||
          (s.login_account?.email || '').trim().toLowerCase() === cleanEmail),
    );
    if (usedLocally) {
      toast.error('This email is already assigned to another team member. Use a unique email.');
      return;
    }

    setSavingLogin(true);
    try {
      const available = await isStaffEmailAvailable(cleanEmail, loginTarget.id);
      if (!available) {
        toast.error('This email is already registered to another user account. Use a unique email.');
        return;
      }
      await createStaffLoginAccount(loginTarget.id, cleanEmail, loginPassword);
      toast.success(`Login created for ${loginTarget.full_name}`);
      setLoginTarget(null);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create login account');
    } finally {
      setSavingLogin(false);
    }
  };

  const handleResetLoginPassword = async () => {
    if (!loginTarget) return;
    if (loginPassword.length < 8) {
      toast.error('New password must be at least 8 characters.');
      return;
    }
    if (loginPassword !== confirmLoginPassword) {
      toast.error('Temporary password and confirmation do not match.');
      return;
    }
    setSavingLogin(true);
    try {
      await resetStaffLoginPassword(loginTarget.id, loginPassword, {
        confirmPassword: confirmLoginPassword,
        requirePasswordChange: requirePwChange,
      });
      toast.success(
        `Password updated for ${loginTarget.full_name}${requirePwChange ? ' (required to change on next login)' : ''}`,
      );
      setLoginPassword('');
      setConfirmLoginPassword('');
      setLoginTarget(null);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setSavingLogin(false);
    }
  };

  const handleUpdateLoginEmail = async () => {
    if (!loginTarget?.login_account) return;
    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast.error('Please enter a valid email address.');
      return;
    }
    if (cleanEmail === loginTarget.login_account.email.trim().toLowerCase()) {
      toast.info('Email is unchanged.');
      return;
    }
    setSavingLogin(true);
    try {
      await updateStaffLoginEmail(loginTarget.id, cleanEmail);
      toast.success(`Login email updated directly to ${cleanEmail} (no confirmation email sent).`);
      setLoginTarget(null);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update login email');
    } finally {
      setSavingLogin(false);
    }
  };

  const handleQuickReactivate = async (staff: StaffProfile) => {
    if (togglingStaffId === staff.id) return;
    setTogglingStaffId(staff.id);
    try {
      await toggleStaffLoginStatus(staff.id, true);
      toast.success(`${staff.full_name} account reactivated.`);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reactivate account');
    } finally {
      setTogglingStaffId(null);
    }
  };

  const handleToggleLoginActive = async () => {
    if (!loginTarget?.login_account) return;
    const nextActive = !loginTarget.login_account.is_active;
    setSavingLogin(true);
    try {
      await toggleStaffLoginStatus(loginTarget.id, nextActive);
      toast.success(
        `${loginTarget.full_name} login ${nextActive ? 'enabled' : 'disabled'}`,
      );
      setLoginTarget(null);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update login status');
    } finally {
      setSavingLogin(false);
    }
  };

  const handleConfirmDeleteStaff = async () => {
    if (!deleteTarget) return;
    setDeletingStaff(true);
    try {
      await deleteStaffMember(deleteTarget.id);
      toast.success(`Deleted ${deleteTarget.full_name} (${deleteTarget.employee_code})`);
      setDeleteTarget(null);
      await loadStaff();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete staff member');
    } finally {
      setDeletingStaff(false);
    }
  };

  const statusBadgeVariant = (status: StaffEmploymentStatus) => {
    if (status === 'ACTIVE') return 'success';
    if (status === 'ON_LEAVE') return 'warning';
    return 'secondary';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Team &amp; Staff Directory</h2>
          <p className="text-sm text-slate-500">
            Manage Stylists &amp; Receptionists, portal logins, attendance eligibility, and effective-dated salary rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link to="/admin/staff-performance">
              <BarChart3 className="h-4 w-4" />
              Staff Performance
            </Link>
          </Button>
          <Button
            onClick={() => {
              setEditTarget(null);
              setFormOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Add Staff Member
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard title="Total Staff" value={String(counts.total)} icon={Users} tone="default" />
        <StatCard title="Active Staff" value={String(counts.active)} icon={UserCheck} tone="emerald" />
        <StatCard title="On Leave" value={String(counts.onLeave)} icon={History} tone="amber" />
        <StatCard title="Inactive" value={String(counts.inactive)} icon={UserMinus} tone="rose" />
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="relative sm:col-span-2">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-3 sm:top-2.5" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by employee ID, name, phone, or role..."
                aria-label="Search staff by ID, name, phone, or role"
                className="pl-9 pr-9"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear staff search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <Select
              value={roleFilter}
              onValueChange={(v) => setRoleFilter(v as 'ALL' | 'Stylist' | 'Receptionist')}
            >
              <SelectTrigger aria-label="Filter by staff role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Roles</SelectItem>
                <SelectItem value="Stylist">Stylists Only</SelectItem>
                <SelectItem value="Receptionist">Receptionists Only</SelectItem>
              </SelectContent>
            </Select>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as StaffEmploymentStatus | 'ALL')}
            >
              <SelectTrigger aria-label="Filter by employment status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Statuses</SelectItem>
                <SelectItem value="ACTIVE">Active Only</SelectItem>
                <SelectItem value="ON_LEAVE">On Leave</SelectItem>
                <SelectItem value="INACTIVE">Inactive Only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* Staff List */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Staff Directory ({filtered.length})</CardTitle>
          <CardDescription>
            Click a staff name to open their individual performance, service history, and salary ledger.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <LoadingState label="Loading salon staff..." />
          ) : loadError ? (
            <ErrorState description={loadError} onRetry={loadStaff} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No staff members found"
              description="Add your salon stylists, therapists, and technicians to start tracking service attribution and daily salaries."
              action={
                <Button
                  onClick={() => {
                    setEditTarget(null);
                    setFormOpen(true);
                  }}
                >
                  <Plus className="h-4 w-4" />
                  Add First Staff Member
                </Button>
              }
            />
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden lg:block overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Designation</TableHead>
                      <TableHead>Contact</TableHead>
                      <TableHead>Salary Method</TableHead>
                      <TableHead>Joined</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>
                          <Link
                            to={`/admin/staff/${s.id}`}
                            className="font-semibold text-primary hover:underline block"
                          >
                            {s.full_name}
                          </Link>
                          <span className="text-xs font-mono text-slate-500">{s.employee_code}</span>
                        </TableCell>
                        <TableCell className="text-slate-700">{s.designation}</TableCell>
                        <TableCell className="text-xs text-slate-600">
                          <div className="flex items-center gap-1">
                            <Phone className="h-3 w-3 text-slate-400" />
                            {s.phone}
                          </div>
                          {s.email && <p className="text-slate-400 truncate max-w-[180px]">{s.email}</p>}
                        </TableCell>
                        <TableCell>
                          <p className="text-xs font-semibold text-slate-800">
                            {s.current_salary_setting
                              ? SALARY_METHOD_LABELS[s.current_salary_setting.salary_method]
                              : 'Not set'}
                          </p>
                          <p className="text-xs text-slate-500">
                            {formatSalaryRateSummary(s.current_salary_setting)}
                          </p>
                        </TableCell>
                        <TableCell className="text-xs text-slate-600">
                          {formatISTDate(s.joining_date)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={statusBadgeVariant(s.employment_status)}>
                            {EMPLOYMENT_STATUS_LABELS[s.employment_status]}
                          </Badge>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {s.login_account ? (
                              s.login_account.requires_admin_reactivation ||
                              s.login_account.account_status === 'REQUIRES_ADMIN_REACTIVATION' ? (
                                <Badge variant="destructive" className="text-[10px]">
                                  <AlertTriangle className="h-3 w-3 mr-1" />
                                  Requires Reactivation
                                </Badge>
                              ) : (
                                <Badge
                                  variant={s.login_account.is_active ? 'outline' : 'secondary'}
                                  className="text-[10px]"
                                >
                                  {s.login_account.role === 'RECEPTIONIST'
                                    ? 'Receptionist'
                                    : 'Portal'}{' '}
                                  &middot; {s.login_account.is_active ? 'Active' : 'Deactivated'}
                                </Badge>
                              )
                            ) : (
                              <span className="text-[11px] text-slate-400">No login</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1.5">
                            {s.login_account &&
                              (s.login_account.requires_admin_reactivation ||
                                s.login_account.account_status === 'REQUIRES_ADMIN_REACTIVATION') && (
                                <Button
                                  size="sm"
                                  variant="emerald"
                                  disabled={togglingStaffId === s.id}
                                  onClick={() => handleQuickReactivate(s)}
                                  title="Manually reactivate account after abandoned session"
                                >
                                  <ShieldCheck className="h-3.5 w-3.5" />
                                  Reactivate
                                </Button>
                              )}
                            <Button size="sm" variant="outline" asChild>
                              <Link to={`/admin/staff/${s.id}`}>View Profile</Link>
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              title="Employee Portal Login"
                              onClick={() => {
                                setShowLoginPassword(false);
                                openLoginDialog(s);
                              }}
                            >
                              <KeyRound className="h-3.5 w-3.5" />
                              {s.login_account ? 'Login' : 'Set Login'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Salary Config History"
                              aria-label={`Salary config history for ${s.full_name}`}
                              onClick={() => openSalaryHistory(s)}
                            >
                              <History className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Edit Staff"
                              aria-label={`Edit ${s.full_name}`}
                              onClick={() => {
                                setEditTarget(s);
                                setFormOpen(true);
                              }}
                            >
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={togglingStaffId === s.id}
                              onClick={() => handleToggleStatus(s)}
                            >
                              {togglingStaffId === s.id
                                ? 'Updating...'
                                : s.employment_status === 'ACTIVE'
                                  ? 'Deactivate'
                                  : 'Activate'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                              title="Delete Staff"
                              aria-label={`Delete ${s.full_name}`}
                              onClick={() => setDeleteTarget(s)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Mobile & Tablet Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 lg:hidden">
                {filtered.map((s) => (
                  <div key={s.id} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          to={`/admin/staff/${s.id}`}
                          className="font-semibold text-primary hover:underline"
                        >
                          {s.full_name}
                        </Link>
                        <p className="text-xs text-slate-500">
                          <span className="font-mono">{s.employee_code}</span> &middot; {s.designation}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge variant={statusBadgeVariant(s.employment_status)}>
                          {EMPLOYMENT_STATUS_LABELS[s.employment_status]}
                        </Badge>
                        {s.login_account ? (
                          s.login_account.requires_admin_reactivation ||
                          s.login_account.account_status === 'REQUIRES_ADMIN_REACTIVATION' ? (
                            <Badge variant="destructive" className="text-[10px]">
                              <AlertTriangle className="h-3 w-3 mr-1" />
                              Requires Reactivation
                            </Badge>
                          ) : (
                            <Badge
                              variant={s.login_account.is_active ? 'outline' : 'secondary'}
                              className="text-[10px]"
                            >
                              {s.login_account.role === 'RECEPTIONIST' ? 'Receptionist' : 'Portal'}{' '}
                              &middot; {s.login_account.is_active ? 'Active' : 'Deactivated'}
                            </Badge>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-400">No login</span>
                        )}
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1">
                      <p>Phone: {s.phone}</p>
                      <p>
                        Salary:{' '}
                        <span className="font-medium text-slate-800">
                          {formatSalaryRateSummary(s.current_salary_setting)}
                        </span>
                      </p>
                      <p className="text-slate-400">Joined {formatISTDate(s.joining_date)}</p>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      {s.login_account &&
                        (s.login_account.requires_admin_reactivation ||
                          s.login_account.account_status === 'REQUIRES_ADMIN_REACTIVATION') && (
                          <Button
                            size="sm"
                            variant="emerald"
                            disabled={togglingStaffId === s.id}
                            onClick={() => handleQuickReactivate(s)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            Reactivate Login
                          </Button>
                        )}
                      <Button size="sm" variant="outline" asChild className="flex-1">
                        <Link to={`/admin/staff/${s.id}`}>View Profile</Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setShowLoginPassword(false);
                          openLoginDialog(s);
                        }}
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        {s.login_account ? 'Login' : 'Set Login'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        title="Salary Config History"
                        onClick={() => openSalaryHistory(s)}
                      >
                        <History className="h-3.5 w-3.5" />
                        History
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditTarget(s);
                          setFormOpen(true);
                        }}
                      >
                        <Edit className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={togglingStaffId === s.id}
                        onClick={() => handleToggleStatus(s)}
                      >
                        {togglingStaffId === s.id
                          ? 'Updating...'
                          : s.employment_status === 'ACTIVE'
                            ? 'Deactivate'
                            : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="text-rose-600 border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                        onClick={() => setDeleteTarget(s)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <StaffFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        staff={editTarget}
        existingStaff={staffList}
        suggestedEmployeeCode={suggestedCode}
        onSuccess={loadStaff}
      />

      {/* Effective-Dated Salary Settings History Dialog */}
      <Dialog open={Boolean(historyStaff)} onOpenChange={(o) => !o && setHistoryStaff(null)}>
        <DialogContent className="max-w-lg max-h-[85dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Salary Configuration History</DialogTitle>
            <DialogDescription>
              {historyStaff?.full_name} ({historyStaff?.employee_code}) — past effective dates preserve historical calculations.
            </DialogDescription>
          </DialogHeader>
          {loadingHistory ? (
            <LoadingState label="Loading salary settings..." />
          ) : salaryHistory.length === 0 ? (
            <p className="text-sm text-slate-500 py-4">No salary configurations found.</p>
          ) : (
            <div className="space-y-2.5">
              {salaryHistory.map((item, idx) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {SALARY_METHOD_LABELS[item.salary_method]}
                    </span>
                    <Badge variant={idx === 0 ? 'default' : 'secondary'}>
                      Effective {formatISTDate(item.effective_from)}
                    </Badge>
                  </div>
                  <p className="text-slate-700 font-medium">{formatSalaryRateSummary(item)}</p>
                  {item.notes && <p className="text-slate-500">{item.notes}</p>}
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setHistoryStaff(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Employee Login Account Dialog */}
      <Dialog open={Boolean(loginTarget)} onOpenChange={(o) => !o && setLoginTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-5 w-5 text-primary" />
              {loginTarget?.login_account
                ? `Manage ${loginTarget.designation === 'Receptionist' ? 'Receptionist' : 'Employee'} Login (${loginTarget.employee_code})`
                : `Create ${loginTarget?.designation === 'Receptionist' ? 'Receptionist' : 'Employee'} Login (${loginTarget?.employee_code})`}
            </DialogTitle>
            <DialogDescription>
              {loginTarget?.designation === 'Receptionist'
                ? `Grants ${loginTarget.full_name} front-desk billing, cash closing, Clock-In/Out attendance, and settled salary access.`
                : `Allows ${loginTarget?.full_name} to sign in only to their personal attendance (Clock In/Out) and settled salary view.`}
            </DialogDescription>
          </DialogHeader>

          {loginTarget?.login_account ? (
            <div className="space-y-4">
              {loginTarget.login_account.requires_admin_reactivation && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
                  <p className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                    Requires Admin Reactivation
                  </p>
                  <p>
                    {loginTarget.login_account.deactivated_reason ||
                      'Clocked in and missed Clock-Out after shop closing time.'}
                    {loginTarget.login_account.abandoned_at
                      ? ` (${formatISTDateTime(loginTarget.login_account.abandoned_at)})`
                      : ''}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Account Status</span>
                  <Badge
                    variant={
                      loginTarget.login_account.requires_admin_reactivation
                        ? 'destructive'
                        : loginTarget.login_account.is_active
                          ? 'success'
                          : 'secondary'
                    }
                  >
                    {loginTarget.login_account.requires_admin_reactivation
                      ? 'Requires Admin Reactivation'
                      : loginTarget.login_account.is_active
                        ? 'Active'
                        : 'Deactivated'}
                  </Badge>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-staff-login-email">Registered Login Email</Label>
                  <div className="flex gap-2">
                    <Input
                      id="edit-staff-login-email"
                      type="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      className="bg-white"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        savingLogin ||
                        loginEmail.trim().toLowerCase() ===
                          loginTarget.login_account.email.trim().toLowerCase()
                      }
                      onClick={handleUpdateLoginEmail}
                    >
                      Update Email
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-slate-200 p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="reset-staff-pw">Temporary Password (min 8 chars)</Label>
                  <div className="relative">
                    <Input
                      id="reset-staff-pw"
                      type={showLoginPassword ? 'text' : 'password'}
                      placeholder="Enter new temporary password..."
                      className="pr-11"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPassword((prev) => !prev)}
                      aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                    >
                      {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="confirm-staff-pw">Confirm Temporary Password</Label>
                  <Input
                    id="confirm-staff-pw"
                    type={showLoginPassword ? 'text' : 'password'}
                    placeholder="Re-enter temporary password..."
                    value={confirmLoginPassword}
                    onChange={(e) => setConfirmLoginPassword(e.target.value)}
                  />
                  {loginPassword.length > 0 && loginPassword.length < 8 && (
                    <p className="text-xs text-amber-700">
                      Enter at least {8 - loginPassword.length} more character(s).
                    </p>
                  )}
                  {confirmLoginPassword.length > 0 && loginPassword !== confirmLoginPassword && (
                    <p className="text-xs text-rose-600">Passwords do not match.</p>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requirePwChange}
                    onChange={(e) => setRequirePwChange(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-primary"
                  />
                  Require user to change this temporary password at next login
                </label>
              </div>

              <DialogFooter className="flex-col sm:flex-row gap-2">
                <Button
                  type="button"
                  variant={loginTarget.login_account.is_active ? 'outline' : 'emerald'}
                  disabled={savingLogin}
                  onClick={handleToggleLoginActive}
                >
                  {loginTarget.login_account.requires_admin_reactivation
                    ? 'Reactivate Account'
                    : loginTarget.login_account.is_active
                      ? 'Disable Login'
                      : 'Enable Login'}
                </Button>
                <Button
                  type="button"
                  disabled={
                    savingLogin ||
                    loginPassword.length < 8 ||
                    loginPassword !== confirmLoginPassword
                  }
                  onClick={handleResetLoginPassword}
                >
                  {savingLogin && <Loader2 className="h-4 w-4 animate-spin" />}
                  Reset Password
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="staff-login-email">Login Email *</Label>
                <Input
                  id="staff-login-email"
                  type="email"
                  placeholder="employee@salon.in"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staff-login-pw">Password (min 8 chars) *</Label>
                <div className="relative">
                  <Input
                    id="staff-login-pw"
                    type={showLoginPassword ? 'text' : 'password'}
                    placeholder="Create password..."
                    className="pr-11"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {showLoginPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                {loginPassword.length > 0 && loginPassword.length < 8 && (
                  <p className="text-xs text-rose-600">Password must be at least 8 characters.</p>
                )}
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setLoginTarget(null)}>
                  Cancel
                </Button>
                <Button type="button" disabled={savingLogin} onClick={handleCreateLogin}>
                  {savingLogin && <Loader2 className="h-4 w-4 animate-spin" />}
                  Create Login
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Permanent Delete Staff Confirmation */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {deleteTarget?.full_name} ({deleteTarget?.employee_code})?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the staff profile, salary rules, attendance logs
              {deleteTarget?.login_account ? ', and linked login account' : ''}. Members with
              existing bills, service attributions, salaries, or cash closings cannot be deleted
              permanently — use Deactivate instead to preserve reports.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingStaff}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deletingStaff}
              onClick={(e) => {
                e.preventDefault();
                handleConfirmDeleteStaff();
              }}
            >
              {deletingStaff ? 'Deleting...' : 'Delete Permanently'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
