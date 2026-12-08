import { describe, expect, it } from 'vitest';
import type { AuditLog } from '@/types/database';
import {
  buildAuditSummary,
  computeAuditDiff,
  getAuditActionMeta,
} from '@/utils/auditFormatter';

const catMap = new Map([
  ['cat-1', 'Haircut'],
  ['cat-2', 'Bridal Makeup'],
]);

describe('auditFormatter', () => {
  it('resolves semantic metadata and sensitive flags for actions', () => {
    expect(getAuditActionMeta('INCOME_CREATED')).toEqual({
      label: 'Income Added',
      tone: 'success',
      isSensitive: false,
    });
    expect(getAuditActionMeta('TRANSACTION_SOFT_DELETED')).toEqual({
      label: 'Soft Deleted',
      tone: 'destructive',
      isSensitive: true,
    });
  });

  it('computes field-level diffs ignoring internal columns and formatting INR/categories', () => {
    const diffs = computeAuditDiff(
      {
        id: 'tx-1',
        amount: 1000,
        category_id: 'cat-1',
        payment_method: 'CASH',
        description: 'Basic Cut',
        updated_at: '2026-11-30T10:00:00Z',
      },
      {
        id: 'tx-1',
        amount: 2500,
        category_id: 'cat-2',
        payment_method: 'CASH',
        description: 'Basic Cut',
        updated_at: '2026-11-30T11:00:00Z',
      },
      catMap,
    );

    expect(diffs).toHaveLength(2);
    expect(diffs[0]).toMatchObject({
      field: 'amount',
      label: 'Amount',
      before: '₹1,000.00',
      after: '₹2,500.00',
      changed: true,
    });
    expect(diffs[1]).toMatchObject({
      field: 'category_id',
      label: 'Category',
      before: 'Haircut',
      after: 'Bridal Makeup',
      changed: true,
    });
  });

  it('builds readable summaries for transactions and cash closings', () => {
    const incomeLog: AuditLog = {
      id: 'log-1',
      user_id: 'u-1',
      user_role: 'RECEPTIONIST',
      action: 'INCOME_CREATED',
      entity_type: 'TRANSACTION',
      entity_id: 'tx-1',
      old_values: null,
      new_values: {
        transaction_number: 'INC-20261130-0001',
        category_id: 'cat-2',
        payment_method: 'UPI',
        customer_name: 'Siva',
        amount: 5000,
        description: 'Bridal Trial',
      },
      metadata: { transaction_number: 'INC-20261130-0001' },
      created_at: '2026-11-30T12:00:00Z',
    };

    const summary = buildAuditSummary(incomeLog, catMap);
    expect(summary.targetLabel).toBe('INC-20261130-0001');
    expect(summary.summary).toContain('₹5,000.00');
    expect(summary.summary).toContain('Bridal Makeup');
    expect(summary.summary).toContain('Siva');

    const cashLog: AuditLog = {
      id: 'log-2',
      user_id: 'u-1',
      user_role: 'RECEPTIONIST',
      action: 'CASH_CLOSING_SUBMITTED',
      entity_type: 'CASH_CLOSING',
      entity_id: 'cc-1',
      old_values: null,
      new_values: {
        closing_date: '2026-11-30',
        actual_cash_available: 8800,
        cash_difference: -200,
      },
      metadata: null,
      created_at: '2026-11-30T16:00:00Z',
    };

    const cashSummary = buildAuditSummary(cashLog, catMap);
    expect(cashSummary.summary).toContain('Shortage ₹200.00');

    const salaryCorrLog: AuditLog = {
      id: 'log-3',
      user_id: 'admin-1',
      user_role: 'ADMIN',
      action: 'STAFF_PAID_SALARY_CORRECTION',
      entity_type: 'STAFF_SALARY_ADJUSTMENT',
      entity_id: 'adj-1',
      old_values: null,
      new_values: {
        work_date: '2026-12-03',
        adjustment_amount: 250,
        reason: 'Bonus payout',
      },
      metadata: { staff_name: 'Ananya Verma' },
      created_at: '2026-12-04T10:00:00Z',
    };
    const corrSummary = buildAuditSummary(salaryCorrLog, catMap);
    expect(corrSummary.targetLabel).toContain('Ananya Verma');
    expect(corrSummary.summary).toContain('₹250.00');
    expect(corrSummary.reason).toBe('Bonus payout');
  });
});
