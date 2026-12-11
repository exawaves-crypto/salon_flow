import { useState } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';
import { StaffAssignmentSection } from '@/components/staff/StaffAssignmentSection';
import { BillShareButtons } from '@/components/transactions/BillShareButtons';
import { useRefreshSignal } from '@/hooks/useRefreshSignal';
import { AccountSettingsPage } from '@/pages/AccountSettingsPage';
import { LoginPage } from '@/pages/LoginPage';
import { ResetPasswordPage } from '@/pages/ResetPasswordPage';
import { AdminDashboardPage } from '@/pages/admin/AdminDashboardPage';
import { DailyStaffSalaryPage } from '@/pages/admin/DailyStaffSalaryPage';
import { DiscountCouponsPage } from '@/pages/admin/DiscountCouponsPage';
import { evaluateClockInShopHours } from '@/pages/staff/StaffPortalDashboardPage';
import { StaffAttendancePage } from '@/pages/admin/StaffAttendancePage';
import { StaffManagementPage } from '@/pages/admin/StaffManagementPage';
import {
  adminResetPasswordSchema,
  attendanceSettingsSchema,
  changeOwnEmailSchema,
  changeOwnPasswordSchema,
} from '@/schemas';
import { buildAuditSummary } from '@/utils/auditFormatter';
import { buildThermalReceiptPrintHtml } from '@/utils/whatsappBill';
import type {
  AdminDashboardSummary,
  AdminStaffDashboardSummary,
  AuditLog,
  DiscountCoupon,
  StaffDailySalary,
  StaffProfile,
} from '@/types/database';

const mockUseAuth = vi.fn();
const mockGetAdminDashboardSummary = vi.fn();
const mockGetAdminStaffDashboardSummary = vi.fn();
const mockListDiscountCoupons = vi.fn();
const mockListStaffProfiles = vi.fn();
const mockListAttendanceForDate = vi.fn();
const mockListAttendanceRange = vi.fn();
const mockListDailySalaries = vi.fn();
const mockCalculateDailySalaries = vi.fn();
const mockRecalculateDailySalaryRow = vi.fn();
const mockToggleStaffLoginStatus = vi.fn();
const mockChangeOwnPassword = vi.fn();
const mockChangeOwnEmail = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      refreshSession: vi.fn().mockResolvedValue({}),
      signOut: vi.fn().mockResolvedValue({}),
    },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: vi.fn(),
  },
}));

vi.mock('@/services/approvalService', () => ({
  APPROVALS_UPDATED_EVENT: 'salonflow:approvals-updated',
  getPendingApprovalCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/services/dashboardService', () => ({
  getAdminDashboardSummary: (...args: unknown[]) => mockGetAdminDashboardSummary(...args),
}));

vi.mock('@/services/staffService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/staffService')>();
  return {
    ...actual,
    getAdminStaffDashboardSummary: (...args: unknown[]) => mockGetAdminStaffDashboardSummary(...args),
    listStaffProfiles: (...args: unknown[]) => mockListStaffProfiles(...args),
    toggleStaffLoginStatus: (...args: unknown[]) => mockToggleStaffLoginStatus(...args),
  };
});

vi.mock('@/services/couponService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/couponService')>();
  return {
    ...actual,
    listDiscountCoupons: (...args: unknown[]) => mockListDiscountCoupons(...args),
  };
});

vi.mock('@/services/salaryService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/salaryService')>();
  return {
    ...actual,
    listAttendanceForDate: (...args: unknown[]) => mockListAttendanceForDate(...args),
    listAttendanceRange: (...args: unknown[]) => mockListAttendanceRange(...args),
    listDailySalaries: (...args: unknown[]) => mockListDailySalaries(...args),
    calculateDailySalaries: (...args: unknown[]) => mockCalculateDailySalaries(...args),
    recalculateDailySalaryRow: (...args: unknown[]) => mockRecalculateDailySalaryRow(...args),
  };
});

vi.mock('@/services/authService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/authService')>();
  return {
    ...actual,
    changeOwnPassword: (...args: unknown[]) => mockChangeOwnPassword(...args),
    changeOwnEmail: (...args: unknown[]) => mockChangeOwnEmail(...args),
    triggerSessionWatchdog: vi.fn().mockResolvedValue({}),
  };
});

describe('Strict Scope 10 Requirements Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  // Req 1: Staff Clock-In Validation
  it('Req 1: clarifies clocked-in eligibility in StaffAssignmentSection when no stylists are clocked in', () => {
    render(
      <MemoryRouter>
        <StaffAssignmentSection
          staffOptions={[]}
          loadingStaff={false}
          assignments={[]}
          onChange={vi.fn()}
          isAdmin={true}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('No Stylists Currently Clocked In')).toBeInTheDocument();
    expect(screen.getByText(/currently clocked in today/i)).toBeInTheDocument();
  });

  // Req 2 + Req 8 + Req 10A: Global Refresh Button, Browser Tab Title & Logout Confirmation
  it('Req 2, 8, 10A: sets exact SalonFlow ERP document title, deduplicates global refresh, and confirms logout', async () => {
    const user = userEvent.setup();
    const logoutMock = vi.fn().mockResolvedValue(undefined);
    let resolvePendingRefresh: (() => void) | undefined;
    const refreshSpy = vi.fn(
      () =>
        new Promise<void>((res) => {
          resolvePendingRefresh = () => res();
        }),
    );

    function TestPage() {
      const [filterText] = useState('kept-filter');
      useRefreshSignal(refreshSpy);
      return <div data-testid="filter-state">{filterText}</div>;
    }

    mockUseAuth.mockReturnValue({
      profile: {
        id: 'rec-1',
        full_name: 'Neha Frontdesk',
        email: 'neha@salon.in',
        phone: null,
        role: 'RECEPTIONIST',
        is_active: true,
        must_change_password: false,
        created_at: '',
        updated_at: '',
      },
      salonSettings: { salon_name: 'Lovely Salon' },
      logout: logoutMock,
    });

    render(
      <MemoryRouter initialEntries={['/receptionist/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/receptionist/dashboard" element={<TestPage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    // Req 8: exact document.title
    expect(document.title).toBe('SalonFlow ERP');
    const htmlSource = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');
    expect(htmlSource).toContain('<title>SalonFlow ERP</title>');

    // Req 2: Global Refresh triggers without resetting filter state and blocks duplicate triggers while in flight
    const refreshBtn = screen.getByRole('button', { name: /Refresh current page data/i });
    await user.click(refreshBtn);
    await user.click(refreshBtn);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('filter-state')).toHaveTextContent('kept-filter');
    resolvePendingRefresh?.();
    await waitFor(() => expect(refreshBtn).not.toBeDisabled());

    // Req 2 + direct Sign Out (Sign Out does not trigger any lock or interruption)
    await user.click(screen.getByRole('button', { name: /Sign Out/i }));
    await waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
  });

  // Req 3: Fix 80mm / 58mm Bill Printing
  it('Req 3: produces distinct 58mm vs 80mm @page CSS widths and syncs BillShareButtons across instances', async () => {
    const user = userEvent.setup();
    const bill = {
      transactionNumber: 'INC-20261209-0010',
      transactionDate: '2026-12-09',
      customerName: 'Asha',
      description: 'Hair Spa & Trim',
      amount: 1200,
      paymentMethod: 'UPI' as const,
    };

    const html58 = buildThermalReceiptPrintHtml(bill, null, '58mm');
    const html80 = buildThermalReceiptPrintHtml(bill, null, '80mm');

    expect(html58).toContain('size: 58mm auto;');
    expect(html58).toContain('width: 58mm;');
    expect(html58).toContain('data-paper-size="58mm"');

    expect(html80).toContain('size: 80mm auto;');
    expect(html80).toContain('width: 80mm;');
    expect(html80).toContain('data-paper-size="80mm"');

    render(
      <div>
        <BillShareButtons bill={bill} salon={null} />
        <BillShareButtons bill={bill} salon={null} />
      </div>,
    );

    expect(screen.getAllByRole('button', { name: /Print \(80mm\)/i })).toHaveLength(2);
    const fiftyEightButtons = screen.getAllByRole('button', { name: '58mm' });
    await user.click(fiftyEightButtons[0]);

    // Both instances synchronize to 58mm print and 58mm PDF
    expect(screen.getAllByRole('button', { name: /Print \(58mm\)/i })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /PDF Bill \(58mm\)/i })).toHaveLength(2);
  });

  // Req 4 + Req 8: In-App Password Reset & Email Change (No Emails) + Title
  it('Req 4 & 8: validates in-app password/email schemas, disables email reset links on Login, and submits self-service changes', async () => {
    const user = userEvent.setup();

    expect(
      changeOwnPasswordSchema.safeParse({
        current_password: 'oldpass1',
        new_password: 'oldpass1',
        confirm_password: 'oldpass1',
      }).success,
    ).toBe(false);

    expect(
      changeOwnEmailSchema.safeParse({
        email: 'newmail@salon.in',
        current_password: '',
      }).success,
    ).toBe(false);

    expect(
      adminResetPasswordSchema.safeParse({
        password: 'tempPass123',
        confirm_password: 'mismatch',
        require_password_change: true,
      }).success,
    ).toBe(false);

    mockUseAuth.mockReturnValue({
      session: null,
      profile: null,
      loading: false,
      authNotice: null,
      clearAuthNotice: vi.fn(),
    });

    const { unmount } = render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    );
    expect(document.title).toBe('SalonFlow ERP');
    await user.click(screen.getByRole('button', { name: /Forgot Password\?/i }));
    expect(screen.getByText(/Contact Your Administrator/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send Reset Link/i })).not.toBeInTheDocument();
    unmount();

    const { unmount: unmountReset } = render(
      <MemoryRouter>
        <ResetPasswordPage />
      </MemoryRouter>,
    );
    expect(document.title).toBe('SalonFlow ERP');
    expect(screen.getByText(/Email recovery links are disabled/i)).toBeInTheDocument();
    unmountReset();

    mockUseAuth.mockReturnValue({
      profile: {
        id: 'rec-1',
        full_name: 'Neha',
        email: 'neha@salon.in',
        phone: '9876543210',
        role: 'RECEPTIONIST',
        is_active: true,
        must_change_password: false,
        created_at: '',
        updated_at: '',
      },
      refreshProfile: vi.fn().mockResolvedValue(undefined),
    });
    mockChangeOwnPassword.mockResolvedValue(undefined);
    mockChangeOwnEmail.mockResolvedValue({ email: 'neha.new@salon.in' });

    render(
      <MemoryRouter>
        <AccountSettingsPage />
      </MemoryRouter>,
    );

    await user.clear(screen.getByLabelText(/Registered Login Email/i));
    await user.type(screen.getByLabelText(/Registered Login Email/i), 'neha.new@salon.in');
    await user.type(screen.getByLabelText(/Current Password \(to verify change\)/i), 'Current123');
    await user.click(screen.getByRole('button', { name: /Update Email Directly/i }));

    await waitFor(() =>
      expect(mockChangeOwnEmail).toHaveBeenCalledWith({
        currentPassword: 'Current123',
        newEmail: 'neha.new@salon.in',
      }),
    );

    await user.type(screen.getByLabelText(/^Current Password \*$/i), 'Current123');
    await user.type(screen.getByLabelText(/^New Password \*$/i), 'NewStrong123');
    await user.type(screen.getByLabelText(/^Confirm New Password \*$/i), 'NewStrong123');
    await user.click(screen.getByRole('button', { name: /^Change Password$/i }));

    await waitFor(() =>
      expect(mockChangeOwnPassword).toHaveBeenCalledWith({
        currentPassword: 'Current123',
        newPassword: 'NewStrong123',
        confirmPassword: 'NewStrong123',
      }),
    );
  });

  // Req 5: Admin Dashboard Date Filters
  it('Req 5: renders selected-period KPIs (not hardcoded today) and includes Yesterday / This Week / Custom filters', async () => {
    const user = userEvent.setup();
    const summaryMock: AdminDashboardSummary = {
      today_date: '2026-12-09',
      range_start: '2026-12-01',
      range_end: '2026-12-09',
      today_income: 500,
      today_expenses: 100,
      today_profit: 400,
      range_income: 42500,
      range_expenses: 8500,
      range_profit: 34000,
      range_income_count: 15,
      range_expense_count: 4,
      month_income: 42500,
      month_expenses: 8500,
      month_profit: 34000,
      total_transactions: 19,
      pending_requests: 1,
      cash_difference: 0,
      active_receptionists: 3,
      active_staff: 3,
      active_receptionist_count: 1,
      active_stylist_count: 2,
      trend: [],
      income_by_service: [],
      expenses_by_category: [],
      payment_breakdown: [],
      receptionist_income: [],
    };
    const staffMock: AdminStaffDashboardSummary = {
      active_employees: 2,
      today_customers: 1,
      today_services: 1,
      today_service_value: 500,
      today_salary_payable: 250,
      pending_salary_total: 250,
      range_customers: 14,
      range_services: 18,
      range_service_value: 42500,
      range_salary_payable: 11200,
      range_pending_salary_total: 4000,
      top_staff: [],
      daily_contribution: [],
    };
    mockGetAdminDashboardSummary.mockResolvedValue(summaryMock);
    mockGetAdminStaffDashboardSummary.mockResolvedValue(staffMock);

    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Period Income')).toBeInTheDocument();
    expect(screen.getAllByText('₹42,500.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('₹11,200.00')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yesterday' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'This Week' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Yesterday' }));
    await waitFor(() => expect(mockGetAdminDashboardSummary).toHaveBeenCalledTimes(2));
  });

  // Req 6: Audit Log Formatting & Read-Only Historical Linking
  it('Req 6: displays customer, staff, service, recalculation, and abandoned session details accurately', () => {
    const categoryMap = new Map([['cat-1', 'Bridal Makeup']]);
    const staffMap = new Map([['staff-1', 'Karthik (EMP-001)']]);

    const historicalTxLog: AuditLog = {
      id: 'log-1',
      user_id: 'rec-1',
      user_role: 'RECEPTIONIST',
      action: 'INCOME_CREATED',
      entity_type: 'TRANSACTION',
      entity_id: 'tx-1',
      old_values: null,
      new_values: { amount: 4000, category_id: 'cat-1', payment_method: 'CASH' },
      metadata: { transaction_number: 'INC-20261209-0001' },
      created_at: '2026-12-09T10:00:00Z',
      audit_context: {
        transaction_number: 'INC-20261209-0001',
        customer_name: 'Siva',
        customer_phone: '8189989150',
        service_name: 'Bridal Trial',
        staff_names: ['Karthik'],
      },
    };

    const txSummary = buildAuditSummary(historicalTxLog, categoryMap, staffMap);
    expect(txSummary.customerLabel).toBe('Siva (8189989150)');
    expect(txSummary.staffLabel).toBe('Karthik');
    expect(txSummary.serviceLabel).toBe('Bridal Makeup · Bridal Trial');
    expect(txSummary.summary).toContain('Staff: Karthik');

    const recalcLog: AuditLog = {
      id: 'log-2',
      user_id: 'admin-1',
      user_role: 'ADMIN',
      action: 'STAFF_SALARY_RECALCULATED',
      entity_type: 'STAFF_DAILY_SALARY',
      entity_id: 'sal-1',
      old_values: { final_payable_amount: 1000 },
      new_values: { final_payable_amount: 1400, work_date: '2026-12-09' },
      metadata: { staff_id: 'staff-1', recalculation_reason: 'Updated bill amount' },
      created_at: '2026-12-09T11:00:00Z',
    };
    const recalcSummary = buildAuditSummary(recalcLog, categoryMap, staffMap);
    expect(recalcSummary.staffLabel).toBe('Karthik (EMP-001)');
    expect(recalcSummary.summary).toContain('₹1,000.00 → ₹1,400.00');
    expect(recalcSummary.reason).toBe('Updated bill amount');

    const missedClockoutLog: AuditLog = {
      id: 'log-3',
      user_id: 'rec-1',
      user_role: 'RECEPTIONIST',
      action: 'MISSED_CLOCKOUT_DEACTIVATED',
      entity_type: 'PROFILE',
      entity_id: 'prof-1',
      old_values: { is_active: true },
      new_values: { is_active: false },
      metadata: {
        staff_name: 'Meera Frontdesk',
        role: 'RECEPTIONIST',
        work_date: '2026-12-09',
      },
      created_at: '2026-12-09T21:35:00Z',
    };
    const missedSummary = buildAuditSummary(missedClockoutLog, categoryMap, staffMap);
    expect(missedSummary.summary).toContain('missing Clock-Out');
  });

  // Req 7: Remove Label / Campaign
  it('Req 7: removes Label / Campaign Note input, search wording, and description display from DiscountCouponsPage', async () => {
    const sampleCoupon: DiscountCoupon = {
      id: 'c-1',
      code: 'FESTIVE15',
      description: 'Legacy campaign note should stay hidden',
      discount_type: 'PERCENTAGE',
      discount_value: 15,
      max_discount_amount: 300,
      min_bill_amount: 500,
      max_uses: 50,
      used_count: 2,
      valid_until: null,
      is_active: true,
      created_by: 'admin-1',
      created_at: '2026-12-09T00:00:00Z',
      updated_at: '2026-12-09T00:00:00Z',
    };
    mockUseAuth.mockReturnValue({ profile: { id: 'admin-1', role: 'ADMIN' } });
    mockListDiscountCoupons.mockResolvedValue([sampleCoupon]);

    render(
      <MemoryRouter>
        <DiscountCouponsPage />
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('FESTIVE15')).not.toHaveLength(0);
    expect(screen.queryByLabelText(/Label \/ Campaign Note/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/Search code or label/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Legacy campaign note should stay hidden')).not.toBeInTheDocument();
  });

  // Req 9: Salary Recalculation & Approval Bugs
  it('Req 9: opens Calculate confirmation dialog properly and handles Recalculation Required rows', async () => {
    const user = userEvent.setup();
    const flaggedRow: StaffDailySalary = {
      id: 'sal-flagged',
      staff_id: 'staff-1',
      work_date: '2026-12-09',
      salary_setting_id: 'rule-1',
      salary_method: 'FIXED_PLUS_COMMISSION',
      attendance_status: 'PRESENT',
      eligible_customer_count: 2,
      completed_service_count: 2,
      eligible_service_value: 2000,
      fixed_salary: 400,
      customer_earnings: 0,
      commission_percentage: 10,
      commission_amount: 200,
      adjustment_amount: 0,
      adjustment_reason: null,
      final_payable_amount: 500,
      previous_approved_amount: 500,
      recalculation_reason: 'Attributed bill modified after approval',
      status: 'APPROVED',
      needs_review: true,
      approved_by: 'admin-1',
      approved_at: '2026-12-09T09:00:00Z',
      admin_notes: null,
      created_at: '2026-12-09T08:00:00Z',
      updated_at: '2026-12-09T10:00:00Z',
      staff: {
        id: 'staff-1',
        employee_code: 'EMP-001',
        full_name: 'Karthik',
        designation: 'Stylist',
        employment_status: 'ACTIVE',
      },
    };

    mockListStaffProfiles.mockResolvedValue([]);
    mockListAttendanceForDate.mockResolvedValue([]);
    mockListDailySalaries.mockResolvedValue([flaggedRow]);
    mockRecalculateDailySalaryRow.mockResolvedValue({ ...flaggedRow, status: 'PENDING', needs_review: false });

    render(
      <MemoryRouter>
        <DailyStaffSalaryPage />
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('Recalculation Required')).not.toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Mark Paid' })).not.toBeInTheDocument();

    // Calculate Salaries dialog must open independently of Paid Correction Dialog
    await user.click(screen.getByRole('button', { name: /Calculate Salaries/i }));
    expect(await screen.findByText(/Recalculate Salaries for/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    // Row recalculate button opens single-row review dialog and triggers recalculateDailySalaryRow
    const recalcButtons = screen.getAllByRole('button', { name: /^Recalculate$/i });
    await user.click(recalcButtons[0]);
    expect(await screen.findByText(/Recalculate & Review Salary/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Recalculate & Move to Pending/i }));
    await waitFor(() =>
      expect(mockRecalculateDailySalaryRow).toHaveBeenCalledWith(
        'sal-flagged',
        'Attributed bill modified after approval',
      ),
    );
  });

  // Req 10B/10C: Missed Clock-Out Auto-Deactivation Badges & Admin Reactivation + Grace Period Validation
  it('Req 10B & 10C: shows Requires Reactivation state in StaffManagementPage, reactivates account, and validates missed clockout grace setting', async () => {
    const user = userEvent.setup();
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: null,
        branch_longitude: null,
        attendance_radius_meters: 100,
        geofence_enabled: false,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
        clockout_grace_minutes: 30,
        auto_deactivate_missed_clockout: true,
      }).success,
    ).toBe(true);

    const abandonedStaff: StaffProfile = {
      id: 'st-rec-1',
      profile_id: 'prof-rec-1',
      employee_code: 'EMP-009',
      full_name: 'Meera Frontdesk',
      phone: '9988776655',
      email: 'meera@salon.in',
      designation: 'Receptionist',
      joining_date: '2026-12-01',
      employment_status: 'ACTIVE',
      notes: null,
      created_by: 'admin-1',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-09T00:00:00Z',
      login_account: {
        id: 'prof-rec-1',
        email: 'meera@salon.in',
        is_active: false,
        role: 'RECEPTIONIST',
        account_status: 'REQUIRES_ADMIN_REACTIVATION',
        requires_admin_reactivation: true,
        deactivated_reason: 'Missed Clock-Out on 09 Dec 2026 after shop closing time (09:00 PM + 30m grace)',
      },
    };

    mockListStaffProfiles.mockResolvedValue([abandonedStaff]);
    mockToggleStaffLoginStatus.mockResolvedValue({
      id: 'prof-rec-1',
      email: 'meera@salon.in',
      is_active: true,
    });

    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('Requires Reactivation')).not.toHaveLength(0);
    await user.click(screen.getByRole('button', { name: /^Reactivate$/i }));
    await waitFor(() => expect(mockToggleStaffLoginStatus).toHaveBeenCalledWith('st-rec-1', true));

    // Clock-In opening/closing hours enforcement (IST = UTC+05:30)
    // 08:30 IST = 03:00 UTC -> before 09:00 opening
    expect(
      evaluateClockInShopHours('09:00:00', '21:00:00', new Date('2026-12-09T03:00:00Z')).allowed,
    ).toBe(false);
    // 14:00 IST = 08:30 UTC -> within 09:00..21:00
    expect(
      evaluateClockInShopHours('09:00:00', '21:00:00', new Date('2026-12-09T08:30:00Z')).allowed,
    ).toBe(true);
    // 21:15 IST = 15:45 UTC -> after 21:00 closing
    expect(
      evaluateClockInShopHours('09:00:00', '21:00:00', new Date('2026-12-09T15:45:00Z')).allowed,
    ).toBe(false);
  });

  it('Admin Staff Attendance tab renders responsive attendance roster and sidebar link', async () => {
    const stylist: StaffProfile = {
      id: 'st-1',
      profile_id: 'prof-1',
      employee_code: 'EMP-001',
      full_name: 'Karthik',
      phone: '9876543210',
      email: 'karthik@salon.in',
      designation: 'Stylist',
      joining_date: '2026-12-01',
      employment_status: 'ACTIVE',
      notes: null,
      created_by: 'admin-1',
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-09T00:00:00Z',
      login_account: {
        id: 'prof-1',
        email: 'karthik@salon.in',
        is_active: true,
        role: 'STAFF',
      },
    };

    mockUseAuth.mockReturnValue({
      profile: {
        id: 'admin-1',
        full_name: 'Salon Owner',
        email: 'admin@salon.in',
        phone: null,
        role: 'ADMIN',
        is_active: true,
        created_at: '',
        updated_at: '',
      },
      salonSettings: { salon_name: 'Lovely Salon' },
      logout: vi.fn(),
    });
    mockListStaffProfiles.mockResolvedValue([stylist]);
    mockListAttendanceRange.mockResolvedValue([]);

    render(
      <MemoryRouter initialEntries={['/admin/staff-attendance']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/admin/staff-attendance" element={<StaffAttendancePage />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: 'Staff Attendance' })).toBeInTheDocument();
    expect(await screen.findByText('Attendance Records (1)')).toBeInTheDocument();
    expect(screen.getAllByText('Not Clocked In').length).toBeGreaterThanOrEqual(1);
  });
});
