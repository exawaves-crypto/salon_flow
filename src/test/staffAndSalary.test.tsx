import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';
import { StaffAssignmentSection } from '@/components/staff/StaffAssignmentSection';
import { AddIncomePage } from '@/pages/AddIncomePage';
import { DailyStaffSalaryPage } from '@/pages/admin/DailyStaffSalaryPage';
import { StaffManagementPage } from '@/pages/admin/StaffManagementPage';
import {
  incomeSchema,
  salaryAdjustmentSchema,
  staffProfileSchema,
  validateStaffAllocationTotal,
} from '@/schemas';
import { formatSalaryRateSummary } from '@/services/staffService';
import type { StaffAssignmentInput, StaffOption } from '@/types/database';

const mockUseAuth = vi.fn();
const mockCreateIncome = vi.fn();
const mockListActiveStaffOptions = vi.fn();
const mockListStaffProfiles = vi.fn();
const mockListAttendance = vi.fn();
const mockListDailySalaries = vi.fn();
const mockCalculateSalaries = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: vi.fn(),
  },
}));

vi.mock('@/services/approvalService', () => ({
  APPROVALS_UPDATED_EVENT: 'salonflow:approvals-updated',
  getPendingApprovalCount: vi.fn().mockResolvedValue(0),
}));

vi.mock('@/services/categoryService', () => ({
  listCategories: vi.fn().mockResolvedValue([
    { id: '11111111-1111-4111-8111-111111111111', name: 'Haircut', category_type: 'INCOME', is_active: true },
  ]),
}));

vi.mock('@/services/customerService', () => ({
  lookupCustomerByPhone: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/services/transactionService', () => ({
  createIncomeTransaction: (...args: unknown[]) => mockCreateIncome(...args),
}));

vi.mock('@/services/staffService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/staffService')>();
  return {
    ...actual,
    listActiveStaffOptions: (...args: unknown[]) => mockListActiveStaffOptions(...args),
    listStaffProfiles: (...args: unknown[]) => mockListStaffProfiles(...args),
  };
});

vi.mock('@/services/salaryService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/salaryService')>();
  return {
    ...actual,
    listAttendanceForDate: (...args: unknown[]) => mockListAttendance(...args),
    listDailySalaries: (...args: unknown[]) => mockListDailySalaries(...args),
    calculateDailySalaries: (...args: unknown[]) => mockCalculateSalaries(...args),
  };
});

const STAFF_OPTS: StaffOption[] = [
  {
    id: '22222222-2222-4222-8222-222222222222',
    employee_code: 'EMP-001',
    full_name: 'Ananya Verma',
    designation: 'Senior Stylist',
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    employee_code: 'EMP-002',
    full_name: 'Rohan Mehta',
    designation: 'Assistant Stylist',
  },
];

describe('Staff Management, Service Assignment & Daily Salary', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockCreateIncome.mockReset();
    mockListActiveStaffOptions.mockReset();
    mockListStaffProfiles.mockReset();
    mockListAttendance.mockReset();
    mockListDailySalaries.mockReset();
    mockCalculateSalaries.mockReset();

    mockUseAuth.mockReturnValue({
      profile: {
        id: 'admin-1',
        full_name: 'Salon Owner',
        email: 'owner@salon.in',
        role: 'ADMIN',
        is_active: true,
      },
      salonSettings: { salon_name: 'Luxe Salon' },
      logout: vi.fn(),
    });

    mockListActiveStaffOptions.mockResolvedValue(STAFF_OPTS);
    mockListStaffProfiles.mockResolvedValue([]);
    mockListAttendance.mockResolvedValue([]);
    mockListDailySalaries.mockResolvedValue([]);
  });

  it('validates staff profile schema, discount rule, salary adjustment reason, and 100% revenue split', () => {
    expect(
      staffProfileSchema.safeParse({
        employee_code: 'EMP-001',
        full_name: 'Ananya Verma',
        phone: '+91 9876543210',
        designation: 'Stylist',
        joining_date: '2026-12-01',
        employment_status: 'ACTIVE',
        salary_method: 'FIXED_PLUS_COMMISSION',
        fixed_daily_amount: 500,
        per_customer_amount: 0,
        commission_percentage: 15,
        effective_from: '2026-12-01',
      }).success,
    ).toBe(true);

    expect(
      staffProfileSchema.safeParse({
        employee_code: 'REC-001',
        full_name: 'Divya Nair',
        phone: '+91 9876543211',
        designation: 'Receptionist',
        joining_date: '2026-12-01',
        employment_status: 'ACTIVE',
        salary_method: 'FIXED_DAILY',
        fixed_daily_amount: 500,
        per_customer_amount: 0,
        commission_percentage: 0,
        effective_from: '2026-12-01',
      }).success,
    ).toBe(true);

    // Restricts designation dropdown strictly to Stylist or Receptionist
    expect(
      staffProfileSchema.safeParse({
        employee_code: 'EMP-009',
        full_name: 'Other Role',
        phone: '+91 9876543212',
        designation: 'Manager',
        joining_date: '2026-12-01',
        employment_status: 'ACTIVE',
        salary_method: 'FIXED_DAILY',
        fixed_daily_amount: 500,
        per_customer_amount: 0,
        commission_percentage: 0,
        effective_from: '2026-12-01',
      }).success,
    ).toBe(false);

    // Discount cannot equal or exceed amount
    expect(
      incomeSchema.safeParse({
        customer_name: 'Kavya',
        customer_phone: '9876543210',
        category_id: '11111111-1111-4111-8111-111111111111',
        description: 'Haircut',
        amount: 500,
        discount_amount: 500,
        payment_method: 'CASH',
        transaction_date: '2026-12-04',
      }).success,
    ).toBe(false);

    // Mandatory adjustment reason check
    expect(
      salaryAdjustmentSchema.safeParse({
        adjustment_amount: 200,
        reason: 'ok',
      }).success,
    ).toBe(false);

    // Multi-staff allocation validation
    expect(
      validateStaffAllocationTotal([
        { staff_id: STAFF_OPTS[0].id, allocation_percentage: 60 },
        { staff_id: STAFF_OPTS[1].id, allocation_percentage: 30 },
      ]),
    ).toMatch(/100%/);

    expect(
      validateStaffAllocationTotal([
        { staff_id: STAFF_OPTS[0].id, allocation_percentage: 70 },
        { staff_id: STAFF_OPTS[1].id, allocation_percentage: 30 },
      ]),
    ).toBeNull();

    // Duplicate staff check
    expect(
      validateStaffAllocationTotal([
        { staff_id: STAFF_OPTS[0].id, allocation_percentage: 50 },
        { staff_id: STAFF_OPTS[0].id, allocation_percentage: 50 },
      ]),
    ).toMatch(/Duplicate staff/i);
  });

  it('formats salary rate summaries accurately across configured methods', () => {
    expect(
      formatSalaryRateSummary({
        id: 's1',
        staff_id: 'st1',
        salary_method: 'FIXED_PLUS_COMMISSION',
        fixed_daily_amount: 600,
        per_customer_amount: 0,
        commission_percentage: 12,
        effective_from: '2026-12-01',
        notes: null,
        created_by: null,
        created_at: '',
      }),
    ).toBe('₹600.00/day + 12%');
  });

  it('allows splitting service attribution 50/50 and validates non-100% splits in StaffAssignmentSection', async () => {
    function Harness() {
      const [assignments, setAssignments] = useState<StaffAssignmentInput[]>([
        { staff_id: STAFF_OPTS[0].id, assignment_role: 'PRIMARY', allocation_percentage: 100 },
      ]);
      return (
        <StaffAssignmentSection
          staffOptions={STAFF_OPTS}
          assignments={assignments}
          onChange={setAssignments}
          netAmount={1000}
          isAdmin
          required
        />
      );
    }

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Harness />
      </MemoryRouter>,
    );

    expect(screen.getByText('100% Allocated')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Add Assisting Staff/i }));
    expect(screen.getByText('100% Allocated')).toBeInTheDocument();

    const pctInputs = screen.getAllByRole('spinbutton');
    expect(pctInputs).toHaveLength(2);
    expect(pctInputs[0]).toHaveValue(50);
    expect(pctInputs[1]).toHaveValue(50);

    fireEvent.change(pctInputs[0], { target: { value: '40' } });
    expect(screen.getByText(/must total 100%/i)).toBeInTheDocument();
  });

  it('renders Staff Directory and formats active staff summary on StaffManagementPage', async () => {
    mockListStaffProfiles.mockResolvedValue([
      {
        id: STAFF_OPTS[0].id,
        employee_code: 'EMP-001',
        full_name: 'Ananya Verma',
        phone: '9876543210',
        email: 'ananya@salon.in',
        designation: 'Senior Stylist',
        joining_date: '2026-11-01',
        employment_status: 'ACTIVE',
        notes: null,
        created_by: null,
        created_at: '',
        updated_at: '',
        current_salary_setting: {
          id: 'set-1',
          staff_id: STAFF_OPTS[0].id,
          salary_method: 'PERCENTAGE_COMMISSION',
          fixed_daily_amount: 0,
          per_customer_amount: 0,
          commission_percentage: 20,
          effective_from: '2026-11-01',
          notes: null,
          created_by: null,
          created_at: '',
        },
      },
    ]);

    render(
      <MemoryRouter>
        <StaffManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByText('Ananya Verma').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText(/20% of net service/i).length).toBeGreaterThan(0);
  });

  it('triggers salary calculation on DailyStaffSalaryPage', async () => {
    mockCalculateSalaries.mockResolvedValue([]);
    render(
      <MemoryRouter>
        <DailyStaffSalaryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /Calculate Salaries/i }).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getAllByRole('button', { name: /Calculate Salaries/i })[0]);

    await waitFor(() => {
      expect(mockCalculateSalaries).toHaveBeenCalledTimes(1);
    });
  });

  it('isolates Staff Management, Performance, and Salary nav links from Receptionists', () => {
    mockUseAuth.mockReturnValue({
      profile: {
        id: 'rec-1',
        full_name: 'Receptionist',
        email: 'rec@salon.in',
        role: 'RECEPTIONIST',
        is_active: true,
      },
      salonSettings: { salon_name: 'Luxe Salon' },
      logout: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/receptionist/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/receptionist/dashboard" element={<div>Home</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('Attendance & Pay').length).toBeGreaterThan(0);
    expect(screen.queryByText('Staff Directory')).not.toBeInTheDocument();
    expect(screen.queryByText('Staff Performance')).not.toBeInTheDocument();
    expect(screen.queryByText('Daily Staff Salary')).not.toBeInTheDocument();
  });

  it('requires staff assignment on AddIncomePage when active staff exist', async () => {
    render(
      <MemoryRouter>
        <AddIncomePage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Service Staff Assignment/i)).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText(/Phone Number/i), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText(/Customer Name/i), { target: { value: 'Meera' } });
    fireEvent.change(screen.getByLabelText(/Service Description/i), {
      target: { value: 'Hair Spa' },
    });
    fireEvent.change(screen.getByLabelText(/Service Amount/i), { target: { value: '1200' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Income Entry/i }));

    await waitFor(() => {
      expect(mockCreateIncome).not.toHaveBeenCalled();
    });
  });
});
