import { supabase } from '@/lib/supabase';
import type { CouponDiscountType, DiscountCoupon, ValidatedCoupon } from '@/types/database';

export interface CreateCouponInput {
  code: string;
  description?: string;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount?: number | null;
  min_bill_amount?: number;
  max_uses?: number | null;
  valid_until?: string | null;
  created_by?: string | null;
}

/**
 * Generates an unambiguous uppercase salon coupon code (e.g. SALON-7K4M).
 */
export function generateRandomCouponCode(prefix = 'SALON'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i += 1) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  const cleanPrefix = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase() || 'SALON';
  return `${cleanPrefix}-${suffix}`;
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Computes discount preview for an already-validated coupon whenever gross amount changes.
 */
export function computeCouponDiscountAmount(
  coupon: Pick<
    ValidatedCoupon,
    'discount_type' | 'discount_value' | 'max_discount_amount' | 'min_bill_amount'
  >,
  grossAmount: number,
): { discount: number; valid: boolean; reason?: string } {
  const gross = roundCurrency(Number(grossAmount || 0));
  if (gross <= 0) {
    return { discount: 0, valid: false, reason: 'Enter service amount first.' };
  }
  if (gross < Number(coupon.min_bill_amount || 0)) {
    return {
      discount: 0,
      valid: false,
      reason: `Minimum service amount is ₹${Number(coupon.min_bill_amount).toFixed(0)}.`,
    };
  }

  let discount =
    coupon.discount_type === 'FIXED'
      ? roundCurrency(Number(coupon.discount_value))
      : roundCurrency((gross * Number(coupon.discount_value)) / 100);

  if (coupon.discount_type === 'PERCENTAGE' && coupon.max_discount_amount) {
    discount = Math.min(discount, roundCurrency(Number(coupon.max_discount_amount)));
  }

  if (discount <= 0 || discount >= gross) {
    return {
      discount: 0,
      valid: false,
      reason: 'Discount must be less than service amount.',
    };
  }

  return { discount, valid: true };
}

export async function listDiscountCoupons(): Promise<DiscountCoupon[]> {
  const { data, error } = await supabase
    .from('discount_coupons')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as DiscountCoupon[];
}

export async function createDiscountCoupon(input: CreateCouponInput): Promise<DiscountCoupon> {
  const code = input.code.trim().toUpperCase();
  const { data, error } = await supabase
    .from('discount_coupons')
    .insert({
      code,
      description: input.description?.trim() || null,
      discount_type: input.discount_type,
      discount_value: roundCurrency(Number(input.discount_value)),
      max_discount_amount:
        input.discount_type === 'PERCENTAGE' && input.max_discount_amount
          ? roundCurrency(Number(input.max_discount_amount))
          : null,
      min_bill_amount: roundCurrency(Number(input.min_bill_amount ?? 0)),
      max_uses: input.max_uses ? Math.trunc(Number(input.max_uses)) : null,
      valid_until: input.valid_until?.trim() || null,
      is_active: true,
      created_by: input.created_by ?? null,
    })
    .select('*')
    .single();

  if (error) {
    if (error.code === '23505') {
      throw new Error(`Coupon code "${code}" already exists.`);
    }
    throw new Error(error.message);
  }
  return data as DiscountCoupon;
}

export async function toggleDiscountCouponStatus(
  id: string,
  isActive: boolean,
): Promise<DiscountCoupon> {
  const { data, error } = await supabase
    .from('discount_coupons')
    .update({ is_active: isActive })
    .eq('id', id)
    .select('*')
    .single();

  if (error) throw new Error(error.message);
  return data as DiscountCoupon;
}

export async function deleteDiscountCoupon(id: string): Promise<void> {
  const { error } = await supabase.from('discount_coupons').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function validateDiscountCoupon(
  code: string,
  grossAmount: number,
  txDate?: string,
): Promise<ValidatedCoupon> {
  const { data, error } = await supabase.rpc('validate_discount_coupon', {
    p_code: code.trim().toUpperCase(),
    p_gross_amount: roundCurrency(grossAmount),
    p_tx_date: txDate || null,
  });

  if (error) throw new Error(error.message);
  return data as ValidatedCoupon;
}
