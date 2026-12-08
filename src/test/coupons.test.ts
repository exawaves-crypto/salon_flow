import { describe, expect, it } from 'vitest';
import { discountCouponSchema } from '@/schemas';
import {
  computeCouponDiscountAmount,
  generateRandomCouponCode,
  roundCurrency,
} from '@/services/couponService';

describe('Admin Discount Coupons & Currency Rounding', () => {
  it('computes fixed and percentage coupon discounts cleanly without floating-point drift', () => {
    expect(roundCurrency(150 - 20)).toBe(130);
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);

    const fixed = computeCouponDiscountAmount(
      {
        discount_type: 'FIXED',
        discount_value: 20,
        max_discount_amount: null,
        min_bill_amount: 100,
      },
      150,
    );
    expect(fixed).toEqual({ discount: 20, valid: true });

    const pct = computeCouponDiscountAmount(
      {
        discount_type: 'PERCENTAGE',
        discount_value: 15,
        max_discount_amount: 100,
        min_bill_amount: 500,
      },
      1000,
    );
    expect(pct).toEqual({ discount: 100, valid: true });

    const belowMin = computeCouponDiscountAmount(
      {
        discount_type: 'FIXED',
        discount_value: 50,
        max_discount_amount: null,
        min_bill_amount: 300,
      },
      150,
    );
    expect(belowMin.valid).toBe(false);
    expect(belowMin.discount).toBe(0);
  });

  it('validates coupon schema rules and generates uppercase coupon codes', () => {
    const code = generateRandomCouponCode('VIP');
    expect(code).toMatch(/^VIP-[A-Z0-9]{4}$/);

    const parsed = discountCouponSchema.parse({
      code: '  festive20 ',
      discount_type: 'PERCENTAGE',
      discount_value: '20',
      max_discount_amount: '250',
      min_bill_amount: '500',
      max_uses: '10',
      valid_until: '2026-12-31',
      description: 'Festive offer',
    });

    expect(parsed.code).toBe('FESTIVE20');
    expect(parsed.discount_value).toBe(20);
    expect(parsed.max_uses).toBe(10);

    expect(() =>
      discountCouponSchema.parse({
        code: 'BAD150',
        discount_type: 'PERCENTAGE',
        discount_value: '120',
      }),
    ).toThrow();
  });
});
