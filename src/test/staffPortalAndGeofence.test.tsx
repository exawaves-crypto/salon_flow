import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';
import { DailyStaffSalaryPage } from '@/pages/admin/DailyStaffSalaryPage';
import { StaffPortalDashboardPage } from '@/pages/staff/StaffPortalDashboardPage';
import { getDashboardPathForRole, ProtectedRoute } from '@/routes/ProtectedRoute';
import { attendanceSettingsSchema } from '@/schemas';
import { computeAuditDiff } from '@/utils/auditFormatter';
import { calculateDistanceMeters, formatWorkedMinutes } from '@/utils/format';

const mockUseAuth = vi.fn();
const mockGetMyStaffPortalSummary = vi.fn();
const mockStaffClockIn = vi.fn();
const mockStaffClockOut = vi.fn();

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

vi.mock('@/services/staffService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/staffService')>();
  return {
    ...actual,
    listStaffProfiles: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('@/services/salaryService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/salaryService')>();
  return {
    ...actual,
    listAttendanceForDate: vi.fn().mockResolvedValue([]),
    listDailySalaries: vi.fn().mockResolvedValue([]),
    getMyStaffPortalSummary: (...args: unknown[]) => mockGetMyStaffPortalSummary(...args),
    staffClockIn: (...args: unknown[]) => mockStaffClockIn(...args),
    staffClockOut: (...args: unknown[]) => mockStaffClockOut(...args),
  };
});

const SAMPLE_PORTAL_SUMMARY = {
  today_date: '2026-12-04',
  staff: {
    id: 'staff-1',
    employee_code: 'EMP-001',
    full_name: 'Ananya Verma',
    designation: 'Senior Stylist',
    employment_status: 'ACTIVE',
    joining_date: '2026-10-01',
  },
  branch: {
    salon_name: 'Luxe Salon',
    branch_latitude: 13.0827,
    branch_longitude: 80.2707,
    attendance_radius_meters: 100,
    geofence_enabled: true,
    full_day_min_hours: 8,
    half_day_min_hours: 4,
  },
  today_attendance: null,
  settled_total: 6500,
  settled_days_count: 10,
  last_payment: {
    paid_amount: 650,
    payment_method: 'UPI',
    payment_date: '2026-12-03',
    work_date: '2026-12-03',
  },
  salary_history: [
    {
      work_date: '2026-12-03',
      salary_status: 'PAID',
      amount: 650,
      payment_method: 'UPI',
      payment_date: '2026-12-03',
      attendance_status: 'PRESENT',
      clock_in_at: '2026-12-03T03:45:00Z',
      clock_out_at: '2026-12-03T12:15:00Z',
      worked_minutes: 510,
    },
  ],
};

function stubGeolocation(lat: number, lng: number, accuracy = 15) {
  Object.defineProperty(globalThis.navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        success({
          coords: {
            latitude: lat,
            longitude: lng,
            accuracy,
            altitude: null,
            altitudeAccuracy: null,
            heading: null,
            speed: null,
          },
          timestamp: Date.now(),
        } as GeolocationPosition);
      },
    },
  });
}

describe('Employee Portal, Branch Geofence & Working Hours', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockGetMyStaffPortalSummary.mockReset();
    mockStaffClockIn.mockReset();
    mockStaffClockOut.mockReset();

    mockUseAuth.mockReturnValue({
      session: { access_token: 'tok' },
      profile: {
        id: 'staff-login-1',
        full_name: 'Ananya Verma',
        email: 'ananya@salon.in',
        role: 'STAFF',
        is_active: true,
      },
      salonSettings: { salon_name: 'Luxe Salon' },
      loading: false,
      logout: vi.fn(),
    });
    mockGetMyStaffPortalSummary.mockResolvedValue(SAMPLE_PORTAL_SUMMARY);
  });

  it('validates attendance location & customizable full/half day hours schema', () => {
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: 13.0827,
        branch_longitude: 80.2707,
        attendance_radius_meters: 100,
        geofence_enabled: true,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
      }).success,
    ).toBe(true);

    // Rejects full_day_min_hours < half_day_min_hours
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: 13.0827,
        branch_longitude: 80.2707,
        attendance_radius_meters: 100,
        geofence_enabled: true,
        full_day_min_hours: 3,
        half_day_min_hours: 4,
      }).success,
    ).toBe(false);

    // Rejects (0, 0) or null coordinates when geofence is enabled
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: '',
        branch_longitude: '',
        attendance_radius_meters: 100,
        geofence_enabled: true,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
      }).success,
    ).toBe(false);

    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: 0,
        branch_longitude: 0,
        attendance_radius_meters: 100,
        geofence_enabled: true,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
      }).success,
    ).toBe(false);

    // Allows null coordinates when geofence is disabled
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: '',
        branch_longitude: '',
        attendance_radius_meters: 100,
        geofence_enabled: false,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
      }).success,
    ).toBe(true);

    // Rejects half-null coordinate pairs
    expect(
      attendanceSettingsSchema.safeParse({
        branch_latitude: 13.0827,
        branch_longitude: '',
        attendance_radius_meters: 100,
        geofence_enabled: false,
        full_day_min_hours: 8,
        half_day_min_hours: 4,
      }).success,
    ).toBe(false);

    expect(calculateDistanceMeters(13.0827, 80.2707, 13.0827, 80.2707)).toBe(0);
    expect(calculateDistanceMeters(13.0827, 80.2707, 13.09, 80.2707)).toBeGreaterThan(500);
    expect(formatWorkedMinutes(510)).toBe('8h 30m');

    const diff = computeAuditDiff(
      { staff_id: 'uuid-1', fixed_daily_amount: 500 },
      { staff_id: 'uuid-1', fixed_daily_amount: 650 },
      new Map(),
    );
    expect(diff).toHaveLength(1);
    expect(diff[0].label).toBe('Fixed Daily Salary');
    expect(diff[0].after).toBe('₹650.00');
  });

  it('routes STAFF role exclusively to /staff/dashboard and blocks Admin routes', () => {
    expect(getDashboardPathForRole('STAFF')).toBe('/staff/dashboard');

    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <Routes>
          <Route path="/staff/dashboard" element={<div>Employee Portal</div>} />
          <Route element={<ProtectedRoute allowedRoles={['ADMIN']} />}>
            <Route path="/admin/dashboard" element={<div>Admin Home</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Employee Portal')).toBeInTheDocument();
    expect(screen.queryByText('Admin Home')).not.toBeInTheDocument();
  });

  it('blocks Clock In outside salon branch radius and allows Clock In inside branch radius', async () => {
    // 1. Outside branch (~811m away)
    stubGeolocation(13.09, 80.2707, 12);

    const { rerender } = render(
      <MemoryRouter>
        <StaffPortalDashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Total Pay Settled So Far/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText('₹6,500.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/Outside branch area/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Clock In Now/i })).toBeDisabled();

    // 2. Inside branch (~0m away)
    stubGeolocation(13.0827, 80.2707, 10);
    mockStaffClockIn.mockResolvedValue({ id: 'att-1', status: 'PRESENT' });

    rerender(
      <MemoryRouter>
        <StaffPortalDashboardPage />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Refresh GPS/i }));

    await waitFor(() => {
      expect(screen.getByText(/Inside branch area/i)).toBeInTheDocument();
    });

    const clockInBtn = screen.getByRole('button', { name: /Clock In Now/i });
    expect(clockInBtn).toBeEnabled();
    fireEvent.click(clockInBtn);

    await waitFor(() => {
      expect(mockStaffClockIn).toHaveBeenCalledWith(13.0827, 80.2707, 10);
    });
  });

  it('shows only My Portal, Salary & History & About in AppLayout sidebar for STAFF accounts', () => {
    render(
      <MemoryRouter initialEntries={['/staff/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/staff/dashboard" element={<div>My Employee Portal</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByText('My Portal').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Salary & History').length).toBeGreaterThan(0);
    expect(screen.queryByText('Add Income')).not.toBeInTheDocument();
    expect(screen.queryByText('Daily Staff Salary')).not.toBeInTheDocument();
    expect(screen.queryByText('Customers')).not.toBeInTheDocument();
  });

  it('switches to the separate My Salary & Attendance History tab inside StaffPortalDashboardPage', async () => {
    const user = userEvent.setup();
    stubGeolocation(13.0827, 80.2707, 10);

    render(
      <MemoryRouter>
        <StaffPortalDashboardPage />
      </MemoryRouter>,
    );

    const historyTab = await screen.findByRole('tab', {
      name: /My Salary & Attendance History/i,
    });
    expect(screen.getByText(/Today's Attendance \(/i)).toBeInTheDocument();

    await user.click(historyTab);

    expect(
      await screen.findByText(/Your personal daily clock-in records and settled salary payouts\./i),
    ).toBeInTheDocument();
    expect(screen.getByText('Settled: ₹6,500.00 (10 day(s))')).toBeInTheDocument();
  });

  it('replaces manual attendance controls on DailyStaffSalaryPage', async () => {
    mockUseAuth.mockReturnValue({
      session: { access_token: 'tok' },
      profile: {
        id: 'admin-1',
        full_name: 'Owner',
        email: 'owner@salon.in',
        role: 'ADMIN',
        is_active: true,
      },
      salonSettings: { salon_name: 'Luxe Salon' },
      loading: false,
      logout: vi.fn(),
    });

    render(
      <MemoryRouter>
        <DailyStaffSalaryPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Daily Staff Salary')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /Mark All Present/i })).not.toBeInTheDocument();
  });

  it('sends null coordinates instead of (0, 0) when geofence is disabled and GPS fails', async () => {
    mockGetMyStaffPortalSummary.mockResolvedValue({
      ...SAMPLE_PORTAL_SUMMARY,
      branch: {
        ...SAMPLE_PORTAL_SUMMARY.branch,
        geofence_enabled: false,
      },
    });

    Object.defineProperty(globalThis.navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_success: PositionCallback, error?: PositionErrorCallback) => {
          error?.({ code: 1, message: 'Permission denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
        },
      },
    });
    mockStaffClockIn.mockResolvedValue({ id: 'att-2', status: 'PRESENT' });

    render(
      <MemoryRouter>
        <StaffPortalDashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/Location check disabled by Admin/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Clock In Now/i }));

    await waitFor(() => {
      expect(mockStaffClockIn).toHaveBeenCalledWith(null, null, undefined);
    });
  });
});
