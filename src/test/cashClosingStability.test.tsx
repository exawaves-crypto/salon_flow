import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CashClosingPage } from '@/pages/receptionist/CashClosingPage';

const mockGetPreview = vi.fn();
const mockListClosings = vi.fn();

vi.mock('@/services/cashClosingService', () => ({
  getCashClosingPreview: (...args: unknown[]) => mockGetPreview(...args),
  listCashClosings: (...args: unknown[]) => mockListClosings(...args),
  submitCashClosing: vi.fn(),
}));

describe('CashClosingPage form stability', () => {
  beforeEach(() => {
    mockGetPreview.mockReset();
    mockListClosings.mockReset();
    mockGetPreview.mockResolvedValue({
      receptionist_id: 'rec-1',
      closing_date: '2026-11-30',
      suggested_opening_balance: 2000,
      carry_forward_from_date: '2026-11-29',
      total_cash_income: 8000,
      total_cash_expenses: 1000,
      already_submitted: false,
      existing_closing_id: null,
      existing_closing_status: null,
      correction_authorized: false,
    });
    mockListClosings.mockResolvedValue([]);
  });

  it('does not re-fetch preview or reset opening balance while typing actual cash', async () => {
    const user = userEvent.setup();
    render(<CashClosingPage />);

    await waitFor(() => {
      expect(mockGetPreview).toHaveBeenCalledTimes(1);
    });

    const openingInput = screen.getByLabelText(/Opening Cash Balance/i) as HTMLInputElement;
    expect(openingInput.value).toBe('2000');

    const actualInput = screen.getByLabelText(/Actual Cash Available/i);
    await user.clear(actualInput);
    await user.type(actualInput, '8800');

    // Editing opening balance manually must not trigger a preview reload that overwrites it
    await user.clear(openingInput);
    await user.type(openingInput, '2500');

    expect(mockGetPreview).toHaveBeenCalledTimes(1);
    expect(openingInput.value).toBe('2500');
  });
});
