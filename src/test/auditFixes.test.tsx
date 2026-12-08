import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BillShareButtons } from '@/components/transactions/BillShareButtons';
import {
  AdminEditTransactionDialog,
  ReceptionistEditRequestDialog,
} from '@/components/transactions/TransactionActionModals';
import { AdminDashboardPage } from '@/pages/admin/AdminDashboardPage';
import type { AdminDashboardSummary, Category, Transaction } from '@/types/database';

vi.mock('@/services/staffService', () => ({
  listActiveStaffOptions: vi.fn().mockResolvedValue([]),
  mergeAssignedStaffOptions: vi.fn((opts) => opts),
  getAdminStaffDashboardSummary: vi.fn().mockResolvedValue(null),
}));

vi.mock('@/services/dashboardService', () => ({
  getAdminDashboardSummary: vi.fn().mockResolvedValue({
    today_date: '2026-12-07',
    range_start: '2026-12-01',
    range_end: '2026-12-07',
    today_income: 5000,
    today_expenses: 1000,
    today_profit: 4000,
    month_income: 20000,
    month_expenses: 4000,
    month_profit: 16000,
    total_transactions: 12,
    pending_requests: 0,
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
  } satisfies AdminDashboardSummary),
}));

const mockAdminUpdate = vi.fn().mockResolvedValue(undefined);

vi.mock('@/services/transactionService', () => ({
  adminUpdateTransaction: (...args: unknown[]) => mockAdminUpdate(...args),
  createApprovalRequest: vi.fn().mockResolvedValue(undefined),
}));

const sampleCategories: Category[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Haircut',
    category_type: 'INCOME',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
    created_by: null,
  },
];

const sampleIncomeTx: Transaction = {
  id: 'tx-1',
  transaction_number: 'INC-20261207-0001',
  transaction_type: 'INCOME',
  category_id: '11111111-1111-4111-8111-111111111111',
  customer_name: 'Priya',
  customer_phone: '9876543210',
  service_name: 'Keratin Spa',
  description: 'Hair service',
  amount: 800,
  gross_amount: 1000,
  discount_amount: 200,
  coupon_code: 'LOCKED20',
  payment_method: 'UPI',
  transaction_date: '2026-12-07',
  notes: '',
  receipt_path: null,
  idempotency_key: null,
  created_by: 'rec-1',
  updated_by: null,
  is_deleted: false,
  deleted_by: null,
  deleted_at: null,
  created_at: '2026-12-07T10:00:00Z',
  updated_at: '2026-12-07T10:00:00Z',
};

describe('Audit fixes regression checks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('locks discount as read-only for ReceptionistEditRequestDialog', async () => {
    render(
      <MemoryRouter>
        <ReceptionistEditRequestDialog
          transaction={sampleIncomeTx}
          categories={sampleCategories}
          open={true}
          onOpenChange={vi.fn()}
          onSuccess={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Coupon Discount \(Admin Locked\)/i)).toBeInTheDocument();
    expect(screen.getByText(/LOCKED20/)).toBeInTheDocument();
    expect(screen.queryByText('Discount (₹)')).not.toBeInTheDocument();
  });

  it('keeps Discount (₹) editable for AdminEditTransactionDialog and submits updated discount', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AdminEditTransactionDialog
          transaction={sampleIncomeTx}
          categories={sampleCategories}
          adminId="admin-1"
          open={true}
          onOpenChange={vi.fn()}
          onSuccess={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Discount (₹)')).toBeInTheDocument();
    const discountInput = screen.getByDisplayValue('200');
    await user.clear(discountInput);
    await user.type(discountInput, '100');
    expect(discountInput).toHaveValue(100);

    await user.click(screen.getByRole('button', { name: /Save Changes/i }));
    await waitFor(() => {
      expect(mockAdminUpdate).toHaveBeenCalledTimes(1);
    });
    expect(JSON.stringify(mockAdminUpdate.mock.calls[0])).toContain('100');
  });

  it('shows combined Active Staff count across both roles and This FY preset on AdminDashboardPage', async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Active Staff')).toBeInTheDocument();
    expect(screen.getByText('1 Receptionist · 2 Stylists')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'This FY' })).toBeInTheDocument();
  });

  it('lets users switch 80mm and 58mm thermal paper width in BillShareButtons', async () => {
    const user = userEvent.setup();
    window.localStorage.clear();

    render(
      <BillShareButtons
        bill={{
          transactionNumber: 'INC-20261207-0003',
          transactionDate: '2026-12-07',
          description: 'Haircut',
          amount: 500,
          paymentMethod: 'CASH',
        }}
        salon={null}
      />,
    );

    expect(screen.getByRole('button', { name: /PDF Bill \(80mm\)/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '58mm' }));
    expect(screen.getByRole('button', { name: /PDF Bill \(58mm\)/i })).toBeInTheDocument();
    expect(window.localStorage.getItem('salonflow_thermal_bill_size')).toBe('58mm');
  });
});
