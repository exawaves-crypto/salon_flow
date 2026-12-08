import { describe, expect, it } from 'vitest';
import {
  buildFinancialYearQuarters,
  calculateCashClosing,
  formatFinancialYearShortLabel,
  formatINR,
  formatINRPlain,
  getFinancialYearStartYear,
  getPresetDateRange,
  normalizePhone,
  toISTDateString,
} from '@/utils/format';

describe('formatINR & Asia/Kolkata date utilities', () => {
  it('formats INR amounts using Indian numbering system', () => {
    expect(formatINR(123456.5)).toBe('₹1,23,456.50');
    expect(formatINR(0)).toBe('₹0.00');
    expect(formatINRPlain(9000)).toBe('INR 9,000.00');
  });

  it('computes IST date boundaries accurately across UTC midnight', () => {
    // 2026-11-29 20:00:00 UTC = 2026-11-30 01:30:00 IST
    const utcEvening = new Date('2026-11-29T20:00:00Z');
    expect(toISTDateString(utcEvening)).toBe('2026-11-30');

    const todayRange = getPresetDateRange('today', utcEvening);
    expect(todayRange).toEqual({ startDate: '2026-11-30', endDate: '2026-11-30' });

    const yestRange = getPresetDateRange('yesterday', utcEvening);
    expect(yestRange).toEqual({ startDate: '2026-11-29', endDate: '2026-11-29' });

    const lastMonthRange = getPresetDateRange('lastMonth', utcEvening);
    expect(lastMonthRange).toEqual({ startDate: '2026-10-01', endDate: '2026-10-31' });
  });

  it('calculates daily cash closing shortage, excess, and matched states accurately', () => {
    // Prompt example: Opening 2000 + Income 8000 - Expenses 1000 = Expected 9000; Actual 8800 = Shortage 200
    const shortage = calculateCashClosing(2000, 8000, 1000, 8800);
    expect(shortage.expectedClosingCash).toBe(9000);
    expect(shortage.cashDifference).toBe(-200);
    expect(shortage.varianceStatus).toBe('SHORTAGE');

    const excess = calculateCashClosing(2000, 5000, 500, 6750);
    expect(excess.expectedClosingCash).toBe(6500);
    expect(excess.cashDifference).toBe(250);
    expect(excess.varianceStatus).toBe('EXCESS');

    const matched = calculateCashClosing(1500, 4000, 500, 5000);
    expect(matched.expectedClosingCash).toBe(5000);
    expect(matched.cashDifference).toBe(0);
    expect(matched.varianceStatus).toBe('MATCHED');
  });

  it('normalizes phone numbers consistently across formats', () => {
    expect(normalizePhone('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhone('098765-43210')).toBe('9876543210');
    expect(normalizePhone('9876543210')).toBe('9876543210');
    expect(normalizePhone('98765')).toBeNull();
    expect(normalizePhone('')).toBeNull();
  });

  it('computes Indian Financial Year (Apr–Mar) ranges and Q1–Q4 totals accurately', () => {
    const decDate = new Date('2026-12-07T06:00:00Z');
    expect(getFinancialYearStartYear(decDate)).toBe(2026);
    expect(formatFinancialYearShortLabel(2026)).toBe('FY 2026-27');
    expect(getPresetDateRange('thisFinancialYear', decDate)).toEqual({
      startDate: '2026-04-01',
      endDate: '2026-12-07',
    });
    expect(getPresetDateRange('lastFinancialYear', decDate)).toEqual({
      startDate: '2025-04-01',
      endDate: '2026-03-31',
    });

    // Jan–Mar belongs to the Financial Year that started in the prior calendar year
    const febDate = new Date('2027-02-15T06:00:00Z');
    expect(getFinancialYearStartYear(febDate)).toBe(2026);
    expect(getPresetDateRange('thisFinancialYear', febDate)).toEqual({
      startDate: '2026-04-01',
      endDate: '2027-02-15',
    });

    const quarters = buildFinancialYearQuarters(2026, [
      { month: '2026-05', income: 10000, expenses: 2000, profit: 8000, count: 5 },
      { month: '2026-08', income: 15000, expenses: 3000, profit: 12000, count: 6 },
      { month: '2026-12', income: 20000, expenses: 5000, profit: 15000, count: 8 },
      { month: '2027-02', income: 12000, expenses: 4000, profit: 8000, count: 4 },
    ]);

    expect(quarters.map((q) => ({ q: q.quarter, income: q.income, profit: q.profit }))).toEqual([
      { q: 'Q1', income: 10000, profit: 8000 },
      { q: 'Q2', income: 15000, profit: 12000 },
      { q: 'Q3', income: 20000, profit: 15000 },
      { q: 'Q4', income: 12000, profit: 8000 },
    ]);
  });
});
