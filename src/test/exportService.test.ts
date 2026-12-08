import { jsPDF } from 'jspdf';
import { describe, expect, it, vi } from 'vitest';
import { buildCsvContent, exportFinancialReport, exportTransactions } from '@/services/exportService';
import type { FinancialReportSummary, Transaction } from '@/types/database';
import { buildFinancialYearQuarters } from '@/utils/format';
import { PDF_THEME, renderPdfBrandHeader } from '@/utils/pdfBranding';

describe('CSV export formatter', () => {
  it('escapes commas and quotes and includes salon header and totals', () => {
    const csv = buildCsvContent(
      ['Transaction ID', 'Description', 'Amount'],
      [['INC-20261129-0001', 'Haircut, "Deluxe"', '1200.00']],
      ['SalonFlow Studio', 'Transactions Report'],
      [['Total Income', '₹1,200.00']],
    );

    expect(csv).toContain('SalonFlow Studio');
    expect(csv).toContain('"Haircut, ""Deluxe"""');
    expect(csv).toContain('Total Income,"₹1,200.00"');
  });

  it('excludes soft-deleted transactions from exported active totals', async () => {
    let capturedText = '';
    const OrigBlob = globalThis.Blob;
    vi.spyOn(globalThis, 'Blob').mockImplementation((parts?: BlobPart[], opts?: BlobPropertyBag) => {
      capturedText = (parts ?? []).map(String).join('');
      return new OrigBlob(parts, opts);
    });
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();

    const txs = [
      {
        id: '1',
        transaction_number: 'INC-1',
        transaction_type: 'INCOME',
        category_id: 'c1',
        amount: 1000,
        payment_method: 'CASH',
        transaction_date: '2026-12-01',
        description: 'Haircut',
        is_deleted: false,
        customer_name: 'Riya',
      },
      {
        id: '2',
        transaction_number: 'INC-2',
        transaction_type: 'INCOME',
        category_id: 'c1',
        amount: 5000,
        payment_method: 'CASH',
        transaction_date: '2026-12-01',
        description: 'Voided entry',
        is_deleted: true,
        customer_name: 'Test',
      },
    ] as unknown as Transaction[];

    await exportTransactions('csv', txs, {
      salon: null,
      title: 'Transactions',
      dateRangeLabel: 'Dec',
      fileNameBase: 'test-tx',
    });

    expect(capturedText).toContain('Active');
    expect(capturedText).toContain('Deleted');
    expect(capturedText).toContain('Total Income (Active),"₹1,000.00"');
    expect(capturedText).not.toContain('₹6,000.00');

    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    vi.restoreAllMocks();
  });

  it('renders Lovely Salon Gold & White PDF header cleanly without errors', async () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const setFillSpy = vi.spyOn(doc, 'setFillColor');
    const roundedRectSpy = vi.spyOn(doc, 'roundedRect');

    const startY = await renderPdfBrandHeader(doc, {
      title: 'Financial Report (MONTHLY)',
      subtitle: 'Period: 01 Dec 2026 to 07 Dec 2026 | Currency: INR',
    });

    expect(startY).toBeGreaterThan(80);
    expect(setFillSpy).toHaveBeenCalledWith(...PDF_THEME.goldBar);
    expect(setFillSpy).toHaveBeenCalledWith(...PDF_THEME.ivoryBg);
    expect(roundedRectSpy).toHaveBeenCalled();
  });

  it('includes Financial Year Q1-Q4 quarters in CSV summary when provided', async () => {
    let capturedText = '';
    const OrigBlob = globalThis.Blob;
    vi.spyOn(globalThis, 'Blob').mockImplementation((parts?: BlobPart[], opts?: BlobPropertyBag) => {
      capturedText = (parts ?? []).map(String).join('');
      return new OrigBlob(parts, opts);
    });
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock');
    URL.revokeObjectURL = vi.fn();

    const monthly = [
      { month: '2026-04', income: 10000, expenses: 2000, profit: 8000, count: 4 },
      { month: '2026-10', income: 15000, expenses: 3000, profit: 12000, count: 6 },
    ];
    const quarters = buildFinancialYearQuarters(2026, monthly);
    const report = {
      start_date: '2026-04-01',
      end_date: '2027-03-31',
      total_income: 25000,
      total_expenses: 5000,
      net_profit: 20000,
      transaction_count: 10,
      daily: [],
      monthly,
      service_income: [],
      category_expenses: [],
      payment_breakdown: [],
      receptionist_breakdown: [],
    } as unknown as FinancialReportSummary;

    await exportFinancialReport('csv', report, {
      salon: null,
      title: 'Financial Report (FY 2026-27)',
      dateRangeLabel: '01 Apr 2026 to 31 Mar 2027',
      fileNameBase: 'fy-test',
      quarters,
    });

    expect(capturedText).toContain('Quarter (Q1 (Apr–Jun 2026))');
    expect(capturedText).toContain('Quarter (Q3 (Oct–Dec 2026))');
    expect(capturedText).toContain('In 10000.00 / Out 2000.00 / Net 8000.00 (4)');

    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    vi.restoreAllMocks();
  });
});
