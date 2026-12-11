export type UserRole = 'ADMIN' | 'RECEPTIONIST' | 'STAFF';
export type TransactionType = 'INCOME' | 'EXPENSE';
export type PaymentMethod = 'CASH' | 'UPI' | 'CARD' | 'BANK_TRANSFER' | 'OTHER';
export type ApprovalRequestType = 'EDIT' | 'DELETE';
export type ApprovalStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type CashClosingStatus = 'SUBMITTED' | 'APPROVED' | 'FLAGGED';
export type StaffEmploymentStatus = 'ACTIVE' | 'INACTIVE' | 'ON_LEAVE';
export type SalaryMethod =
  | 'FIXED_DAILY'
  | 'PER_CUSTOMER'
  | 'PERCENTAGE_COMMISSION'
  | 'FIXED_PLUS_COMMISSION'
  | 'CUSTOM_DAILY';
export type StaffAssignmentRole = 'PRIMARY' | 'ASSISTING';
export type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'ABSENT' | 'LEAVE';
export type DailySalaryStatus = 'PENDING' | 'APPROVED' | 'PAID';

export type AccountStatus = 'ACTIVE' | 'DEACTIVATED' | 'REQUIRES_ADMIN_REACTIVATION';

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  account_status?: AccountStatus;
  requires_admin_reactivation?: boolean;
  must_change_password?: boolean;
  abandoned_at?: string | null;
  deactivated_at?: string | null;
  deactivated_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  name: string;
  category_type: TransactionType;
  is_active: boolean;
  created_at: string;
  created_by: string | null;
}

export interface Transaction {
  id: string;
  transaction_number: string;
  transaction_type: TransactionType;
  category_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  service_name: string | null;
  description: string;
  gross_amount: number | null;
  discount_amount: number;
  amount: number;
  coupon_id?: string | null;
  coupon_code?: string | null;
  payment_method: PaymentMethod;
  transaction_date: string;
  notes: string | null;
  receipt_path: string | null;
  idempotency_key: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  is_deleted: boolean;
  deleted_by: string | null;
  deleted_at: string | null;
  // Joined relations
  category?: { id: string; name: string; category_type: TransactionType } | null;
  creator?: { id: string; full_name: string; email: string } | null;
  staff_assignments?: TransactionStaffAssignment[] | null;
}

export interface TransactionSnapshot {
  transaction_number?: string;
  transaction_type?: TransactionType;
  category_id?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  service_name?: string | null;
  description?: string;
  gross_amount?: number | null;
  discount_amount?: number | null;
  amount?: number;
  payment_method?: PaymentMethod;
  transaction_date?: string;
  notes?: string | null;
  staff_assignments?: Array<{
    staff_id: string;
    assignment_role: StaffAssignmentRole;
    allocation_percentage: number;
    attributed_amount?: number;
  }> | null;
}

export interface ApprovalRequest {
  id: string;
  transaction_id: string;
  request_type: ApprovalRequestType;
  requested_by: string;
  original_data: TransactionSnapshot;
  requested_data: TransactionSnapshot | null;
  reason: string;
  status: ApprovalStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  created_at: string;
  // Joined relations
  transaction?: Transaction | null;
  requester?: { id: string; full_name: string; email: string } | null;
  reviewer?: { id: string; full_name: string; email: string } | null;
}

export interface CashClosing {
  id: string;
  receptionist_id: string;
  closing_date: string;
  opening_cash_balance: number;
  opening_balance_adjusted: boolean;
  opening_adjustment_reason: string | null;
  total_cash_income: number;
  total_cash_expenses: number;
  expected_closing_cash: number;
  actual_cash_available: number;
  cash_difference: number;
  closing_notes: string | null;
  status: CashClosingStatus;
  is_superseded: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  admin_notes: string | null;
  created_at: string;
  // Joined
  receptionist?: { id: string; full_name: string; email: string } | null;
  reviewer?: { id: string; full_name: string; email: string } | null;
}

export interface CashClosingPreview {
  receptionist_id: string;
  closing_date: string;
  suggested_opening_balance: number;
  carry_forward_from_date: string | null;
  total_cash_income: number;
  total_cash_expenses: number;
  already_submitted: boolean;
  existing_closing_id: string | null;
  existing_closing_status: CashClosingStatus | null;
  correction_authorized: boolean;
  carry_forward_is_approved?: boolean;
}

export interface AuditLog {
  id: string;
  user_id: string | null;
  user_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  actor?: { id: string; full_name: string; email: string } | null;
  audit_context?: {
    transaction_number?: string | null;
    customer_name?: string | null;
    customer_phone?: string | null;
    service_name?: string | null;
    category_id?: string | null;
    staff_names?: string[];
  } | null;
}

export interface SalonSettings {
  id: string;
  salon_name: string;
  address: string;
  phone: string;
  email: string;
  currency: string;
  timezone: string;
  opening_time: string;
  closing_time: string;
  branch_latitude?: number | null;
  branch_longitude?: number | null;
  attendance_radius_meters?: number;
  geofence_enabled?: boolean;
  full_day_min_hours?: number;
  half_day_min_hours?: number;
  inactivity_timeout_minutes?: number;
  auto_deactivate_abandoned_sessions?: boolean;
  clockout_grace_minutes?: number;
  auto_deactivate_missed_clockout?: boolean;
  updated_at: string;
  updated_by: string | null;
}

export interface TrendPoint {
  date: string;
  income: number;
  expenses: number;
  profit: number;
  count?: number;
}

export interface CategoryBreakdownItem {
  name: string;
  total: number;
  count: number;
}

export interface PaymentBreakdownItem {
  method: PaymentMethod;
  income: number;
  expenses: number;
  total: number;
  count: number;
}

export interface ReceptionistBreakdownItem {
  id: string;
  name: string;
  income: number;
  expenses: number;
  count: number;
}

export interface AdminDashboardSummary {
  today_date: string;
  range_start: string;
  range_end: string;
  today_income: number;
  today_expenses: number;
  today_profit: number;
  month_income: number;
  month_expenses: number;
  month_profit: number;
  range_income?: number;
  range_expenses?: number;
  range_profit?: number;
  range_income_count?: number;
  range_expense_count?: number;
  total_transactions: number;
  pending_requests: number;
  cash_difference: number;
  active_receptionists: number;
  active_staff?: number;
  active_receptionist_count?: number;
  active_stylist_count?: number;
  trend: TrendPoint[];
  income_by_service: CategoryBreakdownItem[];
  expenses_by_category: CategoryBreakdownItem[];
  payment_breakdown: PaymentBreakdownItem[];
  receptionist_income: ReceptionistBreakdownItem[];
}

export interface ReceptionistDashboardSummary {
  today_date: string;
  today_income: number;
  today_expenses: number;
  entry_count: number;
  pending_requests: number;
  approved_requests: number;
  rejected_requests: number;
  today_closing: {
    id: string;
    status: CashClosingStatus;
    expected_closing_cash: number;
    actual_cash_available: number;
    cash_difference: number;
    created_at: string;
  } | null;
  recent_transactions: Array<{
    id: string;
    transaction_number: string;
    transaction_type: TransactionType;
    category_name: string;
    customer_name: string | null;
    description: string;
    amount: number;
    payment_method: PaymentMethod;
    transaction_date: string;
    created_at: string;
  }>;
}

export interface FinancialReportSummary {
  start_date: string;
  end_date: string;
  total_income: number;
  total_expenses: number;
  net_profit: number;
  transaction_count: number;
  daily: TrendPoint[];
  monthly: Array<{
    month: string;
    income: number;
    expenses: number;
    profit: number;
    count: number;
  }>;
  service_income: CategoryBreakdownItem[];
  category_expenses: CategoryBreakdownItem[];
  payment_breakdown: PaymentBreakdownItem[];
  receptionist_breakdown: ReceptionistBreakdownItem[];
}

export interface Customer {
  id: string;
  phone_normalized: string;
  phone_display: string;
  full_name: string | null;
  last_category_id: string | null;
  last_service_name?: string | null;
  last_payment_method: PaymentMethod | null;
  last_description: string | null;
  last_visit_date: string | null;
  visit_count: number;
  total_spent: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  last_category?: { id: string; name: string } | null;
}

export interface CustomerLookupResult {
  id: string;
  phone_normalized: string;
  phone_display: string;
  full_name: string | null;
  visit_count: number;
  last_visit_date: string | null;
  last_category_id: string | null;
  last_category_name: string | null;
  last_service_name?: string | null;
  last_payment_method: PaymentMethod | null;
  last_description: string | null;
}

export interface CustomerTransactionItem {
  id: string;
  transaction_number: string;
  transaction_date: string;
  amount: number;
  payment_method: PaymentMethod;
  description: string;
  customer_name: string | null;
  created_at: string;
  category_name: string | null;
  staff_name: string | null;
}

export interface StaffOption {
  id: string;
  employee_code: string;
  full_name: string;
  designation: string;
}

export interface StaffSalarySetting {
  id: string;
  staff_id: string;
  salary_method: SalaryMethod;
  fixed_daily_amount: number;
  per_customer_amount: number;
  commission_percentage: number;
  effective_from: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface StaffProfile {
  id: string;
  profile_id: string | null;
  employee_code: string;
  full_name: string;
  phone: string;
  email: string | null;
  designation: string;
  joining_date: string;
  employment_status: StaffEmploymentStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  current_salary_setting?: StaffSalarySetting | null;
  login_account?: {
    id: string;
    email: string;
    is_active: boolean;
    role?: UserRole;
    account_status?: AccountStatus;
    requires_admin_reactivation?: boolean;
    must_change_password?: boolean;
    abandoned_at?: string | null;
    deactivated_at?: string | null;
    deactivated_reason?: string | null;
  } | null;
}

export interface StaffAssignmentInput {
  staff_id: string;
  assignment_role: StaffAssignmentRole;
  allocation_percentage: number;
}

export interface TransactionStaffAssignment {
  transaction_id: string;
  staff_id: string;
  employee_code: string;
  full_name: string;
  designation: string;
  assignment_role: StaffAssignmentRole;
  allocation_percentage: number;
  attributed_amount: number;
}

export interface StaffDailyAttendance {
  id: string;
  staff_id: string;
  work_date: string;
  status: AttendanceStatus;
  session_status?: 'CLOCKED_IN' | 'CLOCKED_OUT' | 'ABANDONED' | null;
  logout_at?: string | null;
  clock_in_at: string | null;
  clock_out_at: string | null;
  clock_in_lat: number | null;
  clock_in_lng: number | null;
  clock_in_distance_m: number | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  clock_out_distance_m: number | null;
  worked_minutes: number | null;
  notes: string | null;
  confirmed_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaffPortalSummary {
  today_date: string;
  staff: {
    id: string;
    employee_code: string;
    full_name: string;
    designation: string;
    employment_status: StaffEmploymentStatus;
    joining_date: string;
  };
  branch: {
    salon_name: string;
    branch_latitude: number | null;
    branch_longitude: number | null;
    attendance_radius_meters: number;
    geofence_enabled: boolean;
    full_day_min_hours: number;
    half_day_min_hours: number;
    opening_time?: string;
    closing_time?: string;
  };
  today_attendance: {
    id: string;
    work_date: string;
    status: AttendanceStatus;
    clock_in_at: string | null;
    clock_out_at: string | null;
    worked_minutes: number | null;
    clock_in_distance_m: number | null;
    clock_out_distance_m: number | null;
  } | null;
  settled_total: number;
  settled_days_count: number;
  last_payment: {
    paid_amount: number;
    payment_method: PaymentMethod;
    payment_date: string;
    work_date: string;
  } | null;
  salary_history: Array<{
    work_date: string;
    salary_status: DailySalaryStatus | 'NOT_CALCULATED';
    amount: number;
    payment_method: PaymentMethod | null;
    payment_date: string | null;
    attendance_status: AttendanceStatus | null;
    clock_in_at: string | null;
    clock_out_at: string | null;
    worked_minutes: number | null;
  }>;
}

export interface StaffDailySalary {
  id: string;
  staff_id: string;
  work_date: string;
  salary_setting_id: string | null;
  salary_method: SalaryMethod;
  attendance_status: AttendanceStatus | 'UNMARKED';
  eligible_customer_count: number;
  completed_service_count: number;
  eligible_service_value: number;
  fixed_salary: number;
  customer_earnings: number;
  commission_percentage: number;
  commission_amount: number;
  adjustment_amount: number;
  adjustment_reason: string | null;
  final_payable_amount: number;
  previous_approved_amount?: number | null;
  recalculation_reason?: string | null;
  last_recalculated_at?: string | null;
  status: DailySalaryStatus;
  needs_review: boolean;
  approved_by: string | null;
  approved_at: string | null;
  admin_notes: string | null;
  created_at: string;
  updated_at: string;
  staff?: Pick<StaffProfile, 'id' | 'employee_code' | 'full_name' | 'designation' | 'employment_status'> | null;
  payment?: StaffSalaryPayment | null;
  paid_correction_total?: number;
  effective_settled_amount?: number;
}

export interface StaffSalaryPayment {
  id: string;
  daily_salary_id: string;
  staff_id: string;
  work_date: string;
  paid_amount: number;
  payment_method: PaymentMethod;
  payment_date: string;
  expense_transaction_id: string | null;
  paid_by: string;
  notes: string | null;
  created_at: string;
  staff?: Pick<StaffProfile, 'id' | 'employee_code' | 'full_name' | 'designation'> | null;
}

export interface StaffSalaryAdjustment {
  id: string;
  daily_salary_id: string;
  staff_id: string;
  work_date: string;
  adjustment_amount: number;
  payment_method: PaymentMethod | null;
  payment_date: string | null;
  expense_transaction_id: string | null;
  reason: string;
  adjusted_by: string;
  created_at: string;
}

export interface StaffPerformanceRow {
  staff_id: string;
  employee_code: string;
  full_name: string;
  designation: string;
  employment_status: StaffEmploymentStatus;
  unique_customers: number;
  completed_services: number;
  gross_revenue: number;
  total_discounts: number;
  net_revenue: number;
  daily_revenue: number;
  weekly_revenue: number;
  monthly_revenue: number;
  avg_service_per_customer: number;
  avg_customers_per_day: number;
}

export interface StaffPerformanceSummary {
  start_date: string;
  end_date: string;
  totals: {
    unique_customers: number;
    completed_services: number;
    gross_revenue: number;
    total_discounts: number;
    net_revenue: number;
    active_staff_count: number;
  };
  staff: StaffPerformanceRow[];
  daily_trend: Array<{
    date: string;
    customers: number;
    services: number;
    revenue: number;
  }>;
  category_breakdown: Array<{
    staff_name: string;
    category_name: string;
    services: number;
    revenue: number;
  }>;
  payment_breakdown: Array<{
    staff_name: string;
    method: PaymentMethod;
    services: number;
    revenue: number;
  }>;
}

export interface StaffProfileAnalytics {
  staff: StaffProfile;
  range_start: string;
  range_end: string;
  kpis: {
    daily_customers: number;
    daily_services: number;
    daily_revenue: number;
    weekly_revenue: number;
    monthly_revenue: number;
    total_revenue: number;
    range_customers: number;
    range_services: number;
    range_revenue: number;
    avg_customer_value: number;
  };
  service_breakdown: Array<{
    category_name: string;
    services: number;
    revenue: number;
  }>;
  date_rows: Array<{
    work_date: string;
    customers: number;
    services: number;
    service_value: number;
    earnings: number;
    salary_status: DailySalaryStatus | 'NOT_CALCULATED';
  }>;
  customer_history: Array<{
    id: string;
    transaction_number: string;
    transaction_date: string;
    created_at: string;
    customer_name: string | null;
    customer_phone: string | null;
    category_name: string;
    service_name: string | null;
    description: string;
    transaction_amount: number;
    assignment_role: StaffAssignmentRole;
    allocation_percentage: number;
    attributed_amount: number;
    payment_method: PaymentMethod;
  }>;
  salary_history: Array<
    StaffDailySalary & {
      payment_method: PaymentMethod | null;
      payment_date: string | null;
      paid_amount: number | null;
      expense_transaction_id: string | null;
      paid_correction_total?: number;
      effective_settled_amount?: number;
    }
  >;
}

export interface AdminStaffDashboardSummary {
  active_employees: number;
  today_customers: number;
  today_services: number;
  today_service_value: number;
  today_salary_payable: number;
  pending_salary_total: number;
  range_customers?: number;
  range_services?: number;
  range_service_value?: number;
  range_salary_payable?: number;
  range_pending_salary_total?: number;
  top_staff: Array<{
    staff_id: string;
    employee_code: string;
    full_name: string;
    designation: string;
    customers: number;
    services: number;
    revenue: number;
  }>;
  daily_contribution: Array<{
    date: string;
    attributed_revenue: number;
    services: number;
  }>;
}

export type CouponDiscountType = 'FIXED' | 'PERCENTAGE';

export interface DiscountCoupon {
  id: string;
  code: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  min_bill_amount: number;
  max_uses: number | null;
  used_count: number;
  valid_until: string | null;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ValidatedCoupon {
  coupon_id: string;
  code: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: number;
  max_discount_amount: number | null;
  min_bill_amount: number;
  discount_amount: number;
  net_amount: number;
}
