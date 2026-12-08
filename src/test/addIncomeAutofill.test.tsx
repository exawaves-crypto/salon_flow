import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddIncomePage } from '@/pages/AddIncomePage';

const mockLookup = vi.fn();
const mockCreateIncome = vi.fn();

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    profile: { id: 'rec-1', full_name: 'Receptionist One', role: 'RECEPTIONIST', is_active: true },
    salonSettings: null,
  }),
}));

vi.mock('@/services/categoryService', () => ({
  listCategories: vi.fn().mockResolvedValue([
    { id: '11111111-1111-4111-8111-111111111111', name: 'Haircut', category_type: 'INCOME', is_active: true },
    { id: '22222222-2222-4222-8222-222222222222', name: 'Hair Spa', category_type: 'INCOME', is_active: true },
  ]),
}));

vi.mock('@/services/staffService', () => ({
  listActiveStaffOptions: vi.fn().mockResolvedValue([]),
}));

vi.mock('@/services/customerService', () => ({
  lookupCustomerByPhone: (...args: unknown[]) => mockLookup(...args),
}));

vi.mock('@/services/transactionService', () => ({
  createIncomeTransaction: (...args: unknown[]) => mockCreateIncome(...args),
}));

describe('AddIncomePage returning customer auto-fetch', () => {
  beforeEach(() => {
    mockLookup.mockReset();
  });

  it('auto-fills customer name when a returning phone number is entered', async () => {
    mockLookup.mockResolvedValue({
      id: 'cust-1',
      phone_normalized: '9876543210',
      phone_display: '+91 98765 43210',
      full_name: 'Priya Sharma',
      visit_count: 3,
      last_visit_date: '2026-11-24',
      last_category_id: '22222222-2222-4222-8222-222222222222',
      last_category_name: 'Hair Spa',
      last_service_name: 'Keratin Smooth',
      last_payment_method: 'UPI',
      last_description: 'Deep Conditioning Spa',
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AddIncomePage />
      </MemoryRouter>,
    );

    const phoneInput = screen.getByLabelText(/Phone Number/i);
    await user.type(phoneInput, '+91 98765 43210');

    await waitFor(() => {
      expect(mockLookup).toHaveBeenCalledWith('9876543210');
    });

    const nameInput = screen.getByLabelText(/Customer Name/i) as HTMLInputElement;
    await waitFor(() => {
      expect(nameInput.value).toBe('Priya Sharma');
    });

    expect(screen.getByText(/Returning Customer: Priya Sharma/i)).toBeInTheDocument();
    expect(screen.getByText(/3 prior visits/i)).toBeInTheDocument();

    const applyBtn = screen.getByRole('button', { name: /Apply Last Service/i });
    await user.click(applyBtn);

    expect((screen.getByLabelText(/Specific Service Name/i) as HTMLInputElement).value).toBe(
      'Keratin Smooth',
    );
    expect((screen.getByLabelText(/Service Description/i) as HTMLInputElement).value).toBe(
      'Deep Conditioning Spa',
    );
  });

  it('clears auto-filled name when switching to a new unknown phone, but preserves manual names', async () => {
    mockLookup
      .mockResolvedValueOnce({
        id: 'cust-1',
        phone_normalized: '9876543210',
        phone_display: '9876543210',
        full_name: 'Priya Sharma',
        visit_count: 2,
        last_visit_date: '2026-11-24',
        last_category_id: 'cat-1',
        last_category_name: 'Haircut',
        last_payment_method: 'CASH',
        last_description: 'Trim',
      })
      .mockResolvedValueOnce(null);

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AddIncomePage />
      </MemoryRouter>,
    );

    const phoneInput = screen.getByLabelText(/Phone Number/i);
    const nameInput = screen.getByLabelText(/Customer Name/i) as HTMLInputElement;

    await user.type(phoneInput, '9876543210');
    await waitFor(() => expect(nameInput.value).toBe('Priya Sharma'));

    // Switching to an unknown phone clears the auto-filled name
    await user.clear(phoneInput);
    await user.type(phoneInput, '9123456789');
    await waitFor(() => {
      expect(mockLookup).toHaveBeenCalledWith('9123456789');
      expect(nameInput.value).toBe('');
    });

    // Manually typing a name is preserved if lookup resolves later
    mockLookup.mockResolvedValueOnce({
      id: 'cust-2',
      phone_normalized: '9988776655',
      phone_display: '9988776655',
      full_name: 'Existing Name',
      visit_count: 1,
      last_visit_date: '2026-11-20',
      last_category_id: 'cat-1',
      last_category_name: 'Haircut',
      last_payment_method: 'UPI',
      last_description: 'Cut',
    });

    await user.type(nameInput, 'Manual Override');
    await user.clear(phoneInput);
    await user.type(phoneInput, '9988776655');

    await waitFor(() => expect(mockLookup).toHaveBeenCalledWith('9988776655'));
    expect(nameInput.value).toBe('Manual Override');
  });

  it('clears Service Amount input in the DOM after submitting an income entry', async () => {
    mockLookup.mockResolvedValue(null);
    mockCreateIncome.mockResolvedValue({
      id: 'tx-99',
      transaction_number: 'INC-20261207-0099',
      transaction_type: 'INCOME',
      category_id: '11111111-1111-4111-8111-111111111111',
      customer_name: 'Siva',
      customer_phone: '9876543210',
      service_name: null,
      description: 'Bridal Hairdo',
      gross_amount: 2500,
      discount_amount: 0,
      amount: 2500,
      payment_method: 'CASH',
      transaction_date: '2026-12-07',
      notes: null,
      receipt_path: null,
      idempotency_key: 'idem-99',
      created_by: 'rec-1',
      created_at: '2026-12-07T05:00:00Z',
      updated_at: '2026-12-07T05:00:00Z',
      updated_by: null,
      is_deleted: false,
      deleted_by: null,
      deleted_at: null,
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <AddIncomePage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/Phone Number/i), '9876543210');
    await user.type(screen.getByLabelText(/Customer Name/i), 'Siva');
    await user.type(screen.getByLabelText(/Service Description/i), 'Bridal Hairdo');
    const amountInput = screen.getByLabelText(/Service Amount/i) as HTMLInputElement;
    await user.type(amountInput, '2500');
    expect(amountInput.value).toBe('2500');

    await user.click(screen.getByRole('button', { name: /Save Income Entry/i }));

    await waitFor(() => expect(mockCreateIncome).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(amountInput.value).toBe(''));

    // Bill Generated dialog opens with share buttons and does NOT close on Escape
    expect(await screen.findByText('Bill Generated')).toBeInTheDocument();
    expect(screen.getByText('INC-20261207-0099')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Send on WhatsApp/i })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByText('Bill Generated')).toBeInTheDocument();

    // Closes only when explicit Close button is clicked
    await user.click(screen.getByRole('button', { name: /^Close$/i }));
    await waitFor(() => {
      expect(screen.queryByText('Bill Generated')).not.toBeInTheDocument();
    });
  });
});
