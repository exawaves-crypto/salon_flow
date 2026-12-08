import { describe, expect, it } from 'vitest';
import {
  cashClosingSchema,
  createReceptionistSchema,
  deleteRequestSchema,
  editRequestSchema,
  expenseSchema,
  incomeSchema,
  salonSettingsSchema,
} from '@/schemas';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('Zod validation schemas', () => {
  it('rejects non-positive income amounts and accepts valid income', () => {
    const invalid = incomeSchema.safeParse({
      category_id: VALID_UUID,
      description: 'Haircut',
      amount: 0,
      payment_method: 'CASH',
      transaction_date: '2026-11-29',
    });
    expect(invalid.success).toBe(false);

    const valid = incomeSchema.safeParse({
      customer_name: 'Riya',
      customer_phone: '+91 9876543210',
      category_id: VALID_UUID,
      description: 'Bridal Makeup',
      amount: 15000,
      payment_method: 'UPI',
      transaction_date: '2026-11-29',
    });
    expect(valid.success).toBe(true);

    const missingCustomer = incomeSchema.safeParse({
      customer_name: '',
      customer_phone: '',
      category_id: VALID_UUID,
      description: 'Haircut',
      amount: 500,
      payment_method: 'CASH',
      transaction_date: '2026-11-29',
    });
    expect(missingCustomer.success).toBe(false);
  });

  it('validates expense schema and edit/delete approval reasons', () => {
    expect(
      expenseSchema.safeParse({
        category_id: VALID_UUID,
        amount: -100,
        description: 'Supplies',
        payment_method: 'CASH',
        transaction_date: '2026-11-29',
      }).success,
    ).toBe(false);

    expect(deleteRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(deleteRequestSchema.safeParse({ reason: 'Duplicate entry' }).success).toBe(true);

    expect(
      editRequestSchema.safeParse({
        category_id: VALID_UUID,
        description: 'Updated Haircut',
        amount: 600,
        payment_method: 'CARD',
        transaction_date: '2026-11-29',
        reason: 'Customer paid via card instead of cash',
      }).success,
    ).toBe(true);
  });

  it('validates cash closing and receptionist creation inputs', () => {
    expect(
      cashClosingSchema.safeParse({
        closing_date: '2026-11-29',
        opening_cash_balance: -10,
        actual_cash_available: 1000,
      }).success,
    ).toBe(false);

    expect(
      createReceptionistSchema.safeParse({
        full_name: 'Neha Kapoor',
        email: 'neha@salonflow.in',
        password: 'short',
      }).success,
    ).toBe(false);

    expect(
      createReceptionistSchema.safeParse({
        full_name: 'Neha Kapoor',
        email: 'neha@salonflow.in',
        password: 'StrongPassword123',
      }).success,
    ).toBe(true);

    expect(
      salonSettingsSchema.safeParse({
        salon_name: 'SalonFlow Studio',
        address: 'Chennai',
        phone: '9876543210',
        email: 'hello@salon.in',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        opening_time: '21:00',
        closing_time: '09:00',
      }).success,
    ).toBe(false);

    expect(
      editRequestSchema.safeParse({
        category_id: VALID_UUID,
        customer_phone: '123',
        description: 'Haircut',
        amount: 500,
        payment_method: 'CASH',
        transaction_date: '2026-11-29',
        reason: 'Fix amount',
      }).success,
    ).toBe(false);
  });
});
