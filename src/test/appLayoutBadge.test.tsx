import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/components/layout/AppLayout';

const mockUseAuth = vi.fn();
const mockGetPendingCount = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel: () => ({
      on: () => ({
        subscribe: () => ({}),
      }),
    }),
    removeChannel: vi.fn(),
  },
}));

vi.mock('@/services/approvalService', () => ({
  APPROVALS_UPDATED_EVENT: 'salonflow:approvals-updated',
  getPendingApprovalCount: () => mockGetPendingCount(),
}));

describe('AppLayout Admin pending approval notification badge', () => {
  beforeEach(() => {
    mockUseAuth.mockReset();
    mockGetPendingCount.mockReset();
  });

  it('shows pending approval count badge on Approval Requests nav item for Admin', async () => {
    mockUseAuth.mockReturnValue({
      profile: { id: 'admin-1', full_name: 'Owner', email: 'owner@salon.in', role: 'ADMIN', is_active: true },
      salonSettings: { salon_name: 'SalonFlow Studio' },
      logout: vi.fn(),
    });
    mockGetPendingCount.mockResolvedValue(4);

    render(
      <MemoryRouter initialEntries={['/admin/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/admin/dashboard" element={<div>Admin Home</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('4 pending approval requests')).toHaveTextContent('4');
    });
  });

  it('does not fetch or render Admin approval badge for Receptionist', async () => {
    mockUseAuth.mockReturnValue({
      profile: { id: 'rec-1', full_name: 'Staff', email: 'staff@salon.in', role: 'RECEPTIONIST', is_active: true },
      salonSettings: { salon_name: 'SalonFlow Studio' },
      logout: vi.fn(),
    });

    render(
      <MemoryRouter initialEntries={['/receptionist/dashboard']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/receptionist/dashboard" element={<div>Rec Home</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(mockGetPendingCount).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/pending approval requests/i)).not.toBeInTheDocument();
  });

  it('uses exact path segments so /admin/staff-performance displays Staff Performance title', async () => {
    mockUseAuth.mockReturnValue({
      profile: { id: 'admin-1', full_name: 'Owner', email: 'owner@salon.in', role: 'ADMIN', is_active: true },
      salonSettings: { salon_name: 'SalonFlow Studio' },
      logout: vi.fn(),
    });
    mockGetPendingCount.mockResolvedValue(0);

    render(
      <MemoryRouter initialEntries={['/admin/staff-performance']}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/admin/staff-performance" element={<div>Perf Body</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Staff Performance');
  });
});
