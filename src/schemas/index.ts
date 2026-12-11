import { z } from 'zod';
import { normalizePhone } from '@/utils/format';

export const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
});

export const incomeSchema = z
  .object({
    customer_name: z
      .string()
      .trim()
      .min(2, 'Customer name is required (min 2 characters)')
      .max(100, 'Max 100 characters'),
    customer_phone: z
      .string()
      .trim()
      .min(10, 'Phone number is required (at least 10 digits)')
      .regex(/^[0-9+\-\s()]{10,18}$/, 'Enter a valid phone number')
      .refine((v) => Boolean(normalizePhone(v)), 'Enter a valid 10-digit phone number'),
    category_id: z.string().uuid('Please select a service category'),
    service_name: z.string().trim().max(120, 'Max 120 characters').optional().or(z.literal('')),
    description: z.string().trim().min(2, 'Description is required (min 2 characters)').max(300),
    amount: z.coerce
      .number({ invalid_type_error: 'Enter a valid amount' })
      .positive('Amount must be greater than ₹0')
      .max(10000000, 'Amount exceeds maximum limit'),
    discount_amount: z.coerce
      .number({ invalid_type_error: 'Enter a valid discount' })
      .min(0, 'Discount cannot be negative')
      .max(10000000, 'Discount exceeds maximum limit')
      .optional()
      .default(0),
    coupon_code: z.string().trim().max(30, 'Max 30 characters').optional().or(z.literal('')),
    payment_method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
    transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid date is required'),
    notes: z.string().trim().max(500, 'Max 500 characters').optional().or(z.literal('')),
  })
  .refine((data) => (data.discount_amount ?? 0) < data.amount, {
    message: 'Discount must be less than service amount',
    path: ['discount_amount'],
  });

export const expenseSchema = z.object({
  category_id: z.string().uuid('Please select an expense category'),
  amount: z.coerce
    .number({ invalid_type_error: 'Enter a valid amount' })
    .positive('Amount must be greater than ₹0')
    .max(10000000, 'Amount exceeds maximum limit'),
  description: z.string().trim().min(2, 'Description is required (min 2 characters)').max(300),
  payment_method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid date is required'),
  notes: z.string().trim().max(500, 'Max 500 characters').optional().or(z.literal('')),
});

export const editRequestSchema = z.object({
  category_id: z.string().uuid('Please select a category'),
  customer_name: z.string().trim().max(100).optional().or(z.literal('')),
  customer_phone: z
    .string()
    .trim()
    .max(20)
    .refine((v) => !v || Boolean(normalizePhone(v)), 'Enter a valid 10-digit phone number')
    .optional()
    .or(z.literal('')),
  description: z.string().trim().min(2, 'Description is required').max(300),
  amount: z.coerce.number().positive('Amount must be greater than ₹0'),
  payment_method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  transaction_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid date is required'),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
  reason: z.string().trim().min(3, 'Reason is required (min 3 characters)').max(500),
});

export const deleteRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Reason for deletion is required (min 3 characters)').max(500),
});

export const cashClosingSchema = z.object({
  closing_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid closing date is required'),
  opening_cash_balance: z.coerce.number().min(0, 'Opening cash cannot be negative'),
  actual_cash_available: z.coerce.number().min(0, 'Actual cash cannot be negative'),
  opening_adjustment_reason: z.string().trim().max(300).optional().or(z.literal('')),
  closing_notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const createReceptionistSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name is required').max(100),
  email: z.string().trim().email('Valid email address is required'),
  phone: z
    .string()
    .trim()
    .regex(/^([0-9+\-\s]{7,15})?$/, 'Enter a valid phone number')
    .optional()
    .or(z.literal('')),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
});

export const categorySchema = z.object({
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(80),
  category_type: z.enum(['INCOME', 'EXPENSE']),
});

export const salonSettingsSchema = z
  .object({
    salon_name: z.string().trim().min(2, 'Salon name is required').max(120),
    address: z.string().trim().max(300),
    phone: z.string().trim().max(30),
    email: z.string().trim().email('Valid email required').or(z.literal('')),
    currency: z.string().trim().min(3).max(10),
    timezone: z.string().trim().min(3).max(60),
    opening_time: z.string().min(4),
    closing_time: z.string().min(4),
  })
  .refine((data) => data.closing_time > data.opening_time, {
    message: 'Closing time must be after opening time',
    path: ['closing_time'],
  });

export const changeOwnPasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Current password is required'),
    new_password: z.string().min(8, 'New password must be at least 8 characters'),
    confirm_password: z.string().min(8, 'Confirm your new password'),
  })
  .refine((data) => data.new_password === data.confirm_password, {
    message: 'New passwords do not match',
    path: ['confirm_password'],
  })
  .refine((data) => data.new_password !== data.current_password, {
    message: 'New password must be different from current password',
    path: ['new_password'],
  });

export const changeOwnEmailSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  current_password: z.string().min(1, 'Current password is required to change email'),
});

export const adminResetPasswordSchema = z
  .object({
    password: z.string().min(8, 'Temporary password must be at least 8 characters').max(72),
    confirm_password: z.string().min(8, 'Please confirm the temporary password').max(72),
    require_password_change: z.boolean().default(true),
  })
  .refine((data) => data.password === data.confirm_password, {
    message: 'Passwords do not match',
    path: ['confirm_password'],
  });

export const adminUpdateEmailSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
});

export const changePasswordSchema = z
  .object({
    new_password: z.string().min(8, 'Password must be at least 8 characters'),
    confirm_password: z.string().min(8, 'Confirm your password'),
  })
  .refine((data) => data.new_password === data.confirm_password, {
    message: 'Passwords do not match',
    path: ['confirm_password'],
  });

export const adminAccountSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  phone: z
    .string()
    .trim()
    .regex(/^([0-9+\-\s()]{7,18})?$/, 'Enter a valid contact number')
    .optional()
    .or(z.literal('')),
});

export const STAFF_DESIGNATIONS = ['Stylist', 'Receptionist'] as const;

export const staffProfileSchema = z.object({
  employee_code: z
    .string()
    .trim()
    .min(2, 'Employee ID is required (min 2 characters)')
    .max(30, 'Max 30 characters'),
  full_name: z.string().trim().min(2, 'Full name is required').max(100),
  phone: z
    .string()
    .trim()
    .min(7, 'Phone number is required')
    .regex(/^[0-9+\-\s()]{7,18}$/, 'Enter a valid phone number'),
  email: z.string().trim().email('Enter a valid email').optional().or(z.literal('')),
  designation: z.enum(STAFF_DESIGNATIONS, {
    required_error: 'Role is required',
  }),
  joining_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid joining date is required'),
  employment_status: z.enum(['ACTIVE', 'INACTIVE', 'ON_LEAVE']),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
  salary_method: z.enum([
    'FIXED_DAILY',
    'PER_CUSTOMER',
    'PERCENTAGE_COMMISSION',
    'FIXED_PLUS_COMMISSION',
    'CUSTOM_DAILY',
  ]),
  fixed_daily_amount: z.coerce.number().min(0, 'Cannot be negative').default(0),
  per_customer_amount: z.coerce.number().min(0, 'Cannot be negative').default(0),
  commission_percentage: z.coerce
    .number()
    .min(0, 'Cannot be negative')
    .max(100, 'Cannot exceed 100%')
    .default(0),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Effective date is required'),
  salary_notes: z.string().trim().max(300).optional().or(z.literal('')),
});

export const staffAssignmentSchema = z.object({
  staff_id: z.string().uuid('Select a staff member'),
  assignment_role: z.enum(['PRIMARY', 'ASSISTING']),
  allocation_percentage: z.coerce
    .number()
    .positive('Percentage must be greater than 0')
    .max(100, 'Cannot exceed 100%'),
});

export function validateStaffAllocationTotal(
  assignments: Array<{ staff_id: string; allocation_percentage: number }>,
): string | null {
  if (assignments.length === 0) return null;
  const seen = new Set<string>();
  let total = 0;
  for (const item of assignments) {
    if (!item.staff_id) return 'Every assigned staff row must have an employee selected.';
    if (seen.has(item.staff_id)) return 'Duplicate staff member selected on the same transaction.';
    seen.add(item.staff_id);
    if (!Number.isFinite(item.allocation_percentage) || item.allocation_percentage <= 0) {
      return 'Each staff allocation percentage must be greater than 0%.';
    }
    total += Number(item.allocation_percentage);
  }
  if (Math.round(total * 100) !== 10000) {
    return `Staff revenue allocation percentages must total 100% (currently ${total.toFixed(2)}%).`;
  }
  return null;
}

export const salaryAdjustmentSchema = z.object({
  adjustment_amount: z.coerce.number({ invalid_type_error: 'Enter a valid amount' }),
  reason: z.string().trim().min(3, 'Reason is required (min 3 characters)').max(500),
  admin_notes: z.string().trim().max(500).optional().or(z.literal('')),
});

export const salaryPaymentSchema = z.object({
  payment_method: z.enum(['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER']),
  payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Payment date is required'),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
});

const nullableCoordinate = (min: number, max: number, label: string) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z
      .number({ invalid_type_error: `Valid ${label.toLowerCase()} is required` })
      .min(min, `${label} must be between ${min} and ${max}`)
      .max(max, `${label} must be between ${min} and ${max}`)
      .nullable(),
  );

export const attendanceSettingsSchema = z
  .object({
    branch_latitude: nullableCoordinate(-90, 90, 'Latitude'),
    branch_longitude: nullableCoordinate(-180, 180, 'Longitude'),
    attendance_radius_meters: z.coerce
      .number({ invalid_type_error: 'Enter radius in meters' })
      .int('Radius must be a whole number')
      .min(20, 'Minimum allowed radius is 20 meters')
      .max(5000, 'Maximum allowed radius is 5000 meters'),
    geofence_enabled: z.boolean(),
    full_day_min_hours: z.coerce
      .number({ invalid_type_error: 'Enter minimum full-day hours' })
      .positive('Must be greater than 0 hours')
      .max(24, 'Cannot exceed 24 hours'),
    half_day_min_hours: z.coerce
      .number({ invalid_type_error: 'Enter minimum half-day hours' })
      .positive('Must be greater than 0 hours')
      .max(24, 'Cannot exceed 24 hours'),
    inactivity_timeout_minutes: z.coerce
      .number({ invalid_type_error: 'Enter session timeout in minutes' })
      .int('Timeout must be a whole number of minutes')
      .min(5, 'Minimum session timeout is 5 minutes')
      .max(1440, 'Maximum session timeout is 1440 minutes (24 hours)')
      .optional(),
    auto_deactivate_abandoned_sessions: z.boolean().optional(),
    clockout_grace_minutes: z.coerce
      .number({ invalid_type_error: 'Enter grace period in minutes' })
      .int('Grace period must be a whole number of minutes')
      .min(0, 'Minimum grace period is 0 minutes')
      .max(240, 'Maximum grace period is 240 minutes (4 hours)')
      .optional(),
    auto_deactivate_missed_clockout: z.boolean().optional(),
  })
  .refine((data) => data.full_day_min_hours >= data.half_day_min_hours, {
    message: 'Full-day hours must be greater than or equal to half-day hours',
    path: ['full_day_min_hours'],
  })
  .refine((data) => (data.branch_latitude === null) === (data.branch_longitude === null), {
    message: 'Enter both latitude and longitude together, or leave both blank',
    path: ['branch_longitude'],
  })
  .refine(
    (data) =>
      !data.geofence_enabled ||
      (data.branch_latitude !== null &&
        data.branch_longitude !== null &&
        !(data.branch_latitude === 0 && data.branch_longitude === 0)),
    {
      message: 'Capture or enter valid branch GPS coordinates when location check is enabled',
      path: ['branch_latitude'],
    },
  );

export const createStaffLoginSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(72),
});

const optionalNullablePositive = (message: string) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number({ invalid_type_error: message }).positive(message).nullable(),
  );

const optionalNullablePositiveInt = (message: string) =>
  z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number({ invalid_type_error: message }).int(message).min(1, message).nullable(),
  );

export const discountCouponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v.length >= 3 && v.length <= 30, 'Coupon code must be 3–30 characters')
      .refine(
        (v) => /^[A-Z0-9_-]+$/.test(v),
        'Use only letters (A-Z), numbers (0-9), hyphen (-), or underscore (_)',
      ),
    description: z.string().trim().max(120, 'Max 120 characters').optional().or(z.literal('')),
    discount_type: z.enum(['FIXED', 'PERCENTAGE']),
    discount_value: z.coerce
      .number({ invalid_type_error: 'Enter a valid discount value' })
      .positive('Discount value must be greater than 0'),
    max_discount_amount: optionalNullablePositive('Max discount cap must be greater than ₹0'),
    min_bill_amount: z.coerce
      .number({ invalid_type_error: 'Enter valid minimum bill amount' })
      .min(0, 'Minimum bill cannot be negative')
      .default(0),
    max_uses: optionalNullablePositiveInt('Max uses must be a whole number of at least 1'),
    valid_until: z
      .string()
      .trim()
      .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Invalid expiry date')
      .optional()
      .or(z.literal('')),
  })
  .refine(
    (data) => data.discount_type !== 'PERCENTAGE' || data.discount_value <= 100,
    {
      message: 'Percentage discount cannot exceed 100%',
      path: ['discount_value'],
    },
  );
