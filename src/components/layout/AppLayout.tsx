import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  BarChart3,
  Bell,
  CheckSquare,
  ClipboardList,
  Clock,
  ContactRound,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ReceiptText,
  RefreshCw,
  Settings,
  ShieldCheck,
  TicketPercent,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { LovelySalonLogo, LovelySalonWordmark } from '@/components/common/LovelySalonLogo';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { COMPANY_INFO } from '@/config/company';
import { useAuth } from '@/hooks/useAuth';
import { dispatchGlobalRefresh } from '@/hooks/useRefreshSignal';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { cn } from '@/lib/utils';
import { APPROVALS_UPDATED_EVENT, getPendingApprovalCount } from '@/services/approvalService';
import { formatISTDate, toISTDateString } from '@/utils/format';

interface NavItem {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  section?: string;
}

const ADMIN_NAV: NavItem[] = [
  { label: 'Dashboard', to: '/admin/dashboard', icon: LayoutDashboard, section: 'Overview' },
  { label: 'Add Income', to: '/income/new', icon: ArrowUpCircle, section: 'Billing & Cash' },
  { label: 'Add Expense', to: '/expenses/new', icon: ArrowDownCircle, section: 'Billing & Cash' },
  { label: 'Transactions', to: '/transactions', icon: ReceiptText, section: 'Billing & Cash' },
  { label: 'Cash Closings', to: '/admin/cash-closings', icon: Wallet, section: 'Billing & Cash' },
  { label: 'Customers', to: '/admin/customers', icon: ContactRound, section: 'Customers & Promos' },
  { label: 'Discount Coupons', to: '/admin/coupons', icon: TicketPercent, section: 'Customers & Promos' },
  { label: 'Staff Directory', to: '/admin/staff', icon: UserCheck, section: 'Team & Payroll' },
  { label: 'Staff Attendance', to: '/admin/staff-attendance', icon: Clock, section: 'Team & Payroll' },
  { label: 'Staff Performance', to: '/admin/staff-performance', icon: TrendingUp, section: 'Team & Payroll' },
  { label: 'Daily Staff Salary', to: '/admin/staff-salary', icon: Banknote, section: 'Team & Payroll' },
  { label: 'Financial Reports', to: '/admin/reports', icon: BarChart3, section: 'Reports & Governance' },
  { label: 'Approval Requests', to: '/admin/approvals', icon: CheckSquare, section: 'Reports & Governance' },
  { label: 'Audit Logs', to: '/admin/audit-logs', icon: ShieldCheck, section: 'Reports & Governance' },
  { label: 'Settings', to: '/admin/settings', icon: Settings, section: 'System' },
];

const RECEPTIONIST_NAV: NavItem[] = [
  { label: 'Dashboard', to: '/receptionist/dashboard', icon: LayoutDashboard },
  { label: 'Attendance & Pay', to: '/receptionist/attendance', icon: Clock },
  { label: 'Add Income', to: '/income/new', icon: ArrowUpCircle },
  { label: 'Add Expense', to: '/expenses/new', icon: ArrowDownCircle },
  { label: 'My Transactions', to: '/transactions', icon: ReceiptText },
  { label: 'My Requests', to: '/receptionist/requests', icon: ClipboardList },
  { label: 'Daily Cash Closing', to: '/receptionist/cash-closing', icon: Wallet },
  { label: 'Account & Security', to: '/receptionist/account', icon: KeyRound },
];

const INFO_NAV: NavItem[] = [
  { label: 'About', to: '/about', icon: Info },
];

const STAFF_PORTAL_NAV: NavItem[] = [
  { label: 'My Portal', to: '/staff/dashboard', icon: LayoutDashboard },
  { label: 'Salary & History', to: '/staff/history', icon: Banknote },
  { label: 'Account & Security', to: '/staff/account', icon: KeyRound },
];

export function AppLayout() {
  const { profile, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const location = useLocation();
  const isAdmin = profile?.role === 'ADMIN';
  const isStaff = profile?.role === 'STAFF';

  const navItems = isAdmin ? ADMIN_NAV : isStaff ? STAFF_PORTAL_NAV : RECEPTIONIST_NAV;
  const isStaffProfileRoute =
    isAdmin &&
    location.pathname.startsWith('/admin/staff/') &&
    location.pathname !== '/admin/staff-performance' &&
    location.pathname !== '/admin/staff-salary';
  const currentNav = [...navItems, ...INFO_NAV].find(
    (n) => location.pathname === n.to || location.pathname.startsWith(`${n.to}/`),
  );
  const pageTitle = isStaffProfileRoute ? 'Staff Profile' : currentNav?.label || COMPANY_INFO.appName;
  const roleLabel =
    profile?.role === 'ADMIN'
      ? 'Administrator'
      : profile?.role === 'STAFF'
        ? 'Employee'
        : 'Receptionist';

  useEffect(() => {
    document.title = 'SalonFlow ERP';
  }, [pageTitle]);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileOpen]);

  const refreshPendingApprovals = useCallback(async () => {
    if (!isAdmin || !isSupabaseConfigured) {
      setPendingApprovals(0);
      return;
    }
    try {
      const count = await getPendingApprovalCount();
      setPendingApprovals(count);
    } catch {
      // Non-fatal background indicator fetch
    }
  }, [isAdmin]);

  useEffect(() => {
    refreshPendingApprovals();
  }, [refreshPendingApprovals, location.pathname]);

  useEffect(() => {
    if (!isAdmin || !isSupabaseConfigured) return;

    const handleLocalUpdate = () => {
      refreshPendingApprovals();
    };
    window.addEventListener(APPROVALS_UPDATED_EVENT, handleLocalUpdate);

    // Real-time subscription so Receptionist requests appear immediately on Admin tab
    const channel = supabase
      .channel('admin-pending-approvals-badge')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'approval_requests' },
        () => {
          refreshPendingApprovals();
        },
      )
      .subscribe();

    // Fallback polling every 30s if Realtime is not enabled on the table
    const interval = setInterval(refreshPendingApprovals, 30000);

    return () => {
      window.removeEventListener(APPROVALS_UPDATED_EVENT, handleLocalUpdate);
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [isAdmin, refreshPendingApprovals]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      toast.success('Signed out safely');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to sign out');
    } finally {
      setLoggingOut(false);
    }
  };

  const handleGlobalRefresh = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    try {
      await Promise.allSettled([
        dispatchGlobalRefresh(),
        refreshPendingApprovals(),
      ]);
    } finally {
      refreshingRef.current = false;
      setIsRefreshing(false);
    }
  };

  const accountSettingsRoute = isAdmin
    ? '/admin/settings'
    : isStaff
      ? '/staff/account'
      : '/receptionist/account';

  const SidebarContent = () => (
    <div className="flex h-full flex-col bg-white border-r border-[#E8DFC8]">
      <div className="flex items-center gap-2.5 px-4 py-3.5 border-b border-[#EFE8D5] bg-gradient-to-r from-white via-[#FFFDF7] to-[#FBF4DE]">
        <LovelySalonLogo size="md" />
        <div className="min-w-0 flex-1 pr-12 lg:pr-0">
          <LovelySalonWordmark size="sm" />
          <p className="mt-0.5 text-[11px] font-medium text-[#7C5E22] truncate">
            {COMPANY_INFO.appName}
          </p>
        </div>
      </div>

      <nav aria-label="Primary navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const showPendingBadge =
            isAdmin && item.to === '/admin/approvals' && pendingApprovals > 0;
          const showSectionHeading =
            Boolean(item.section) && (idx === 0 || navItems[idx - 1]?.section !== item.section);
          return (
            <div key={item.to}>
              {showSectionHeading && (
                <p
                  className={cn(
                    'px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400',
                    idx > 0 ? 'pt-3.5' : 'pt-0.5',
                  )}
                >
                  {item.section}
                </p>
              )}
              <NavLink
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-gradient-to-r from-[#FCF5DC] to-[#FAF0CA] text-[#8E6109] border border-[#EAD492]/80 shadow-xs'
                      : 'text-slate-600 hover:bg-[#FCF8EC] hover:text-slate-900',
                  )
                }
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {showPendingBadge && (
                  <span
                    aria-label={`${pendingApprovals} pending approval requests`}
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-600 px-1.5 text-[11px] font-bold text-white shadow-sm"
                  >
                    {pendingApprovals > 99 ? '99+' : pendingApprovals}
                  </span>
                )}
              </NavLink>
            </div>
          );
        })}

        <div className="pt-3 mt-3 border-t border-[#EFE8D5] space-y-1">
          {INFO_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-gradient-to-r from-[#FCF5DC] to-[#FAF0CA] text-[#8E6109] border border-[#EAD492]/80'
                      : 'text-slate-600 hover:bg-[#FCF8EC] hover:text-slate-900',
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-[#EFE8D5] p-4">
        <div className="mb-3 rounded-lg border border-[#EFE7D1] bg-[#FCF9F0] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-slate-900 truncate">{profile?.full_name}</p>
            <Badge variant={profile?.role === 'ADMIN' ? 'default' : 'secondary'} className="text-[10px]">
              {roleLabel}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 truncate">{profile?.email}</p>
        </div>
        <Button
          variant="outline"
          disabled={loggingOut}
          className="w-full justify-start text-slate-600 hover:text-rose-700 hover:border-rose-200 hover:bg-rose-50"
          onClick={handleLogout}
        >
          <LogOut className="h-4 w-4" />
          {loggingOut ? 'Signing Out...' : 'Sign Out'}
        </Button>
        <p className="mt-3 text-center text-[11px] font-medium text-slate-600">
          <Link to="/about" onClick={() => setMobileOpen(false)} className="hover:text-slate-900">
            {COMPANY_INFO.poweredByText}
          </Link>
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-[#FCF9F2] flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-lg focus:bg-white focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-slate-900 focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>

      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-64 lg:flex-col">
        <SidebarContent />
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div
          id="mobile-nav-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation menu"
          className="fixed inset-0 z-50 lg:hidden"
        >
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative flex h-full w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-2.5 top-2.5 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-[#FCF8EC] hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="Close navigation"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent />
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col lg:pl-64 min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 sm:gap-4 border-b border-[#E8DFC8] bg-white/95 backdrop-blur px-3 sm:px-6">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 hover:bg-[#FCF8EC] hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:hidden shrink-0"
              aria-label="Open menu"
              aria-expanded={mobileOpen}
              aria-controls="mobile-nav-drawer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <LovelySalonLogo size="sm" className="hidden sm:inline-flex lg:hidden shrink-0" />
            <div className="min-w-0 flex-1">
              <h1 className="text-base sm:text-lg font-semibold text-slate-900 truncate">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {isAdmin && pendingApprovals > 0 && (
              <Link
                to="/admin/approvals"
                title={`${pendingApprovals} pending approval request(s)`}
                aria-label={`Open ${pendingApprovals} pending approvals`}
                className="relative inline-flex h-10 min-w-[40px] items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 lg:hidden"
              >
                <Bell className="h-4 w-4" />
                <span>{pendingApprovals > 99 ? '99+' : pendingApprovals}</span>
              </Link>
            )}
            <div className="hidden sm:flex items-center gap-2 rounded-lg border border-[#E8DFC8] bg-[#FCF9F0] px-3 py-1.5 text-xs font-medium text-slate-700">
              <span>IST: {formatISTDate(toISTDateString())}</span>
              <span className="text-[#D9CCA6]">|</span>
              <span className="font-semibold text-[#7C5306]">INR (₹)</span>
            </div>
            <Badge variant={profile?.role === 'ADMIN' ? 'default' : 'secondary'} className="hidden md:inline-flex">
              {roleLabel}
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={handleGlobalRefresh}
              disabled={isRefreshing}
              aria-label="Refresh current page data"
              title="Refresh current page data"
              className="h-9 w-9 shrink-0 border-[#E8DFC8] bg-[#FCF9F0] text-slate-700 hover:bg-[#FAF0CA] hover:text-[#8E6109]"
            >
              <RefreshCw className={cn('h-4 w-4', isRefreshing && 'animate-spin')} />
            </Button>
          </div>
        </header>

        <main id="main-content" className="flex-1 p-3.5 sm:p-5 lg:p-7 2xl:p-8 max-w-[1600px] w-full mx-auto">
          {profile?.must_change_password && location.pathname !== accountSettingsRoute && (
            <div className="mb-4 flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  Your password was reset by an administrator. Please update your password now in{' '}
                  <strong>Account &amp; Security</strong>.
                </span>
              </div>
              <Button asChild size="sm" variant="outline" className="shrink-0 border-amber-400 bg-white hover:bg-amber-100">
                <Link to={accountSettingsRoute}>Change Password</Link>
              </Button>
            </div>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
