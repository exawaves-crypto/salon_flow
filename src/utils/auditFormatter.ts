import type { AuditLog } from '@/types/database';
import { formatINR, formatISTDate, formatPaymentMethod } from '@/utils/format';

export type AuditBadgeTone = 'success' | 'destructive' | 'warning' | 'default' | 'secondary';

export interface AuditActionMeta {
  label: string;
  tone: AuditBadgeTone;
  isSensitive: boolean;
}

export const SENSITIVE_AUDIT_ACTIONS = [
  'TRANSACTION_SOFT_DELETED',
  'TRANSACTION_DELETED_BY_APPROVAL',
  'APPROVAL_REQUEST_REJECTED',
  'CASH_CLOSING_FLAGGED',
  'CASH_CLOSING_CORRECTION_AUTHORIZED',
  'USER_DEACTIVATED',
  'USER_PASSWORD_RESET',
  'STAFF_DEACTIVATED',
  'STAFF_DELETED',
  'STAFF_SALARY_ADJUSTED',
  'STAFF_PAID_SALARY_CORRECTION',
] as const;

export const EDIT_AND_APPROVAL_ACTIONS = [
  'TRANSACTION_UPDATED',
  'TRANSACTION_EDITED_BY_APPROVAL',
  'APPROVAL_REQUEST_CREATED',
  'APPROVAL_REQUEST_APPROVED',
  'APPROVAL_REQUEST_REJECTED',
  'CUSTOMER_UPDATED',
  'CUSTOMER_MERGED',
  'SETTINGS_UPDATED',
  'STAFF_UPDATED',
  'STAFF_SALARY_SETTING_SAVED',
  'STAFF_SALARY_ADJUSTED',
  'STAFF_PAID_SALARY_CORRECTION',
] as const;

const ACTION_META_MAP: Record<string, AuditActionMeta> = {
  LOGIN: { label: 'Login', tone: 'secondary', isSensitive: false },
  LOGOUT: { label: 'Logout', tone: 'secondary', isSensitive: false },
  INCOME_CREATED: { label: 'Income Added', tone: 'success', isSensitive: false },
  EXPENSE_CREATED: { label: 'Expense Added', tone: 'default', isSensitive: false },
  TRANSACTION_UPDATED: { label: 'Transaction Edited', tone: 'warning', isSensitive: false },
  TRANSACTION_SOFT_DELETED: { label: 'Soft Deleted', tone: 'destructive', isSensitive: true },
  TRANSACTION_EDITED_BY_APPROVAL: {
    label: 'Edited via Approval',
    tone: 'default',
    isSensitive: false,
  },
  TRANSACTION_DELETED_BY_APPROVAL: {
    label: 'Deleted via Approval',
    tone: 'destructive',
    isSensitive: true,
  },
  APPROVAL_REQUEST_CREATED: { label: 'Request Submitted', tone: 'warning', isSensitive: false },
  APPROVAL_REQUEST_APPROVED: { label: 'Request Approved', tone: 'success', isSensitive: false },
  APPROVAL_REQUEST_REJECTED: { label: 'Request Rejected', tone: 'destructive', isSensitive: true },
  CASH_CLOSING_SUBMITTED: { label: 'Closing Submitted', tone: 'default', isSensitive: false },
  CASH_CLOSING_APPROVED: { label: 'Closing Approved', tone: 'success', isSensitive: false },
  CASH_CLOSING_FLAGGED: { label: 'Closing Flagged', tone: 'destructive', isSensitive: true },
  CASH_CLOSING_CORRECTION_AUTHORIZED: {
    label: 'Correction Unlocked',
    tone: 'warning',
    isSensitive: true,
  },
  USER_CREATED: { label: 'Staff Created', tone: 'success', isSensitive: false },
  USER_ACTIVATED: { label: 'Staff Activated', tone: 'success', isSensitive: false },
  USER_DEACTIVATED: { label: 'Staff Deactivated', tone: 'destructive', isSensitive: true },
  USER_UPDATED: { label: 'Staff Updated', tone: 'secondary', isSensitive: false },
  USER_PASSWORD_RESET: { label: 'Password Reset', tone: 'warning', isSensitive: true },
  INITIAL_ADMIN_CREATED: { label: 'Initial Admin Setup', tone: 'default', isSensitive: false },
  CATEGORY_CREATED: { label: 'Category Added', tone: 'success', isSensitive: false },
  CATEGORY_UPDATED: { label: 'Category Updated', tone: 'secondary', isSensitive: false },
  CUSTOMER_UPDATED: { label: 'Customer Updated', tone: 'secondary', isSensitive: false },
  CUSTOMER_MERGED: { label: 'Customer Merged', tone: 'warning', isSensitive: false },
  SETTINGS_UPDATED: { label: 'Settings Updated', tone: 'warning', isSensitive: false },
  STAFF_CREATED: { label: 'Staff Added', tone: 'success', isSensitive: false },
  STAFF_UPDATED: { label: 'Staff Edited', tone: 'secondary', isSensitive: false },
  STAFF_ACTIVATED: { label: 'Staff Activated', tone: 'success', isSensitive: false },
  STAFF_DEACTIVATED: { label: 'Staff Deactivated', tone: 'destructive', isSensitive: true },
  STAFF_DELETED: { label: 'Staff Deleted', tone: 'destructive', isSensitive: true },
  STAFF_LOGIN_CREATED: { label: 'Staff Login Created', tone: 'default', isSensitive: false },
  STAFF_CLOCK_IN: { label: 'Staff Clock In', tone: 'success', isSensitive: false },
  STAFF_CLOCK_OUT: { label: 'Staff Clock Out', tone: 'secondary', isSensitive: false },
  STAFF_SALARY_SETTING_SAVED: { label: 'Salary Rule Saved', tone: 'warning', isSensitive: false },
  STAFF_SALARY_ADJUSTED: { label: 'Salary Adjusted', tone: 'warning', isSensitive: true },
  STAFF_SALARY_APPROVED: { label: 'Salary Approved', tone: 'success', isSensitive: false },
  STAFF_SALARY_PAID: { label: 'Salary Paid', tone: 'success', isSensitive: false },
  STAFF_PAID_SALARY_CORRECTION: {
    label: 'Paid Salary Correction',
    tone: 'destructive',
    isSensitive: true,
  },
};

export function getAuditActionMeta(action: string): AuditActionMeta {
  return (
    ACTION_META_MAP[action] ?? {
      label: action.replace(/_/g, ' '),
      tone: 'secondary',
      isSensitive: false,
    }
  );
}

const FIELD_LABELS: Record<string, string> = {
  transaction_number: 'Transaction ID',
  transaction_type: 'Type',
  category_id: 'Category',
  customer_name: 'Customer Name',
  customer_phone: 'Phone Number',
  description: 'Description',
  amount: 'Amount',
  payment_method: 'Payment Method',
  transaction_date: 'Date',
  notes: 'Notes',
  is_deleted: 'Deleted',
  status: 'Status',
  rejection_reason: 'Rejection Reason',
  closing_date: 'Closing Date',
  opening_cash_balance: 'Opening Cash',
  total_cash_income: 'Cash Income',
  total_cash_expenses: 'Cash Expenses',
  expected_closing_cash: 'Expected Cash',
  actual_cash_available: 'Actual Cash',
  cash_difference: 'Cash Difference',
  closing_notes: 'Closing Notes',
  admin_notes: 'Admin Notes',
  full_name: 'Full Name',
  email: 'Email',
  phone: 'Phone',
  phone_display: 'Phone Number',
  role: 'Role',
  is_active: 'Active Status',
  name: 'Category Name',
  category_type: 'Category Type',
  salon_name: 'Salon Name',
  address: 'Address',
  currency: 'Currency',
  timezone: 'Timezone',
  opening_time: 'Opening Time',
  closing_time: 'Closing Time',
  reason: 'Reason',
  service_name: 'Specific Service',
  gross_amount: 'Service Amount',
  discount_amount: 'Discount Amount',
  employee_code: 'Employee ID',
  designation: 'Designation',
  joining_date: 'Joining Date',
  employment_status: 'Employment Status',
  salary_method: 'Salary Method',
  fixed_daily_amount: 'Fixed Daily Salary',
  per_customer_amount: 'Per Customer Rate',
  commission_percentage: 'Commission %',
  effective_from: 'Effective From',
  attendance_status: 'Attendance Status',
  eligible_customer_count: 'Eligible Customers',
  completed_service_count: 'Completed Services',
  eligible_service_value: 'Service Value',
  fixed_salary: 'Fixed Pay Earned',
  customer_earnings: 'Customer Earnings',
  commission_amount: 'Commission Earned',
  adjustment_amount: 'Adjustment',
  adjustment_reason: 'Adjustment Reason',
  final_payable_amount: 'Final Payable',
  work_date: 'Work Date',
  paid_amount: 'Paid Amount',
  payment_date: 'Payment Date',
  branch_latitude: 'Branch Latitude',
  branch_longitude: 'Branch Longitude',
  attendance_radius_meters: 'Branch Radius (m)',
  geofence_enabled: 'Location Check',
  full_day_min_hours: 'Full Day Min Hours',
  half_day_min_hours: 'Half Day Min Hours',
  clock_in_at: 'Clock In',
  clock_out_at: 'Clock Out',
  worked_minutes: 'Worked Minutes',
  clock_in_distance_m: 'Clock-In Distance (m)',
  clock_out_distance_m: 'Clock-Out Distance (m)',
  needs_review: 'Needs Review',
};

const IGNORED_DIFF_FIELDS = new Set([
  'id',
  'created_at',
  'updated_at',
  'created_by',
  'updated_by',
  'deleted_at',
  'deleted_by',
  'reviewed_at',
  'reviewed_by',
  'idempotency_key',
  'receipt_path',
  'is_superseded',
  'receptionist_id',
  'phone_normalized',
  'last_category_id',
  'last_payment_method',
  'last_description',
  'last_visit_date',
  'visit_count',
  'total_spent',
  'staff_id',
  'daily_salary_id',
  'salary_setting_id',
  'expense_transaction_id',
  'profile_id',
  'confirmed_by',
  'paid_by',
  'adjusted_by',
  'approved_by',
  'approved_at',
  'clock_in_lat',
  'clock_in_lng',
  'clock_out_lat',
  'clock_out_lng',
]);

const MONEY_FIELDS = new Set([
  'amount',
  'gross_amount',
  'discount_amount',
  'opening_cash_balance',
  'total_cash_income',
  'total_cash_expenses',
  'expected_closing_cash',
  'actual_cash_available',
  'cash_difference',
  'fixed_daily_amount',
  'per_customer_amount',
  'eligible_service_value',
  'fixed_salary',
  'customer_earnings',
  'commission_amount',
  'adjustment_amount',
  'final_payable_amount',
  'paid_amount',
]);

const DATE_FIELDS = new Set([
  'transaction_date',
  'closing_date',
  'joining_date',
  'effective_from',
  'work_date',
  'payment_date',
]);

export function formatAuditFieldValue(
  field: string,
  value: unknown,
  categoryMap: Map<string, string>,
): string {
  if (value === null || value === undefined || value === '') return '—';
  if (field === 'category_id') {
    return categoryMap.get(String(value)) ?? String(value);
  }
  if (field === 'payment_method') {
    return formatPaymentMethod(String(value));
  }
  if (MONEY_FIELDS.has(field)) {
    return formatINR(Number(value));
  }
  if (DATE_FIELDS.has(field)) {
    return formatISTDate(String(value));
  }
  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value);
}

export interface AuditDiffRow {
  field: string;
  label: string;
  before: string;
  after: string;
  changed: boolean;
}

export function computeAuditDiff(
  oldValues: Record<string, unknown> | null,
  newValues: Record<string, unknown> | null,
  categoryMap: Map<string, string>,
): AuditDiffRow[] {
  const keys = new Set([
    ...Object.keys(oldValues ?? {}),
    ...Object.keys(newValues ?? {}),
  ]);

  const rows: AuditDiffRow[] = [];
  for (const key of keys) {
    if (IGNORED_DIFF_FIELDS.has(key)) continue;
    const rawOld = oldValues?.[key];
    const rawNew = newValues?.[key];
    const before = formatAuditFieldValue(key, rawOld, categoryMap);
    const after = formatAuditFieldValue(key, rawNew, categoryMap);
    const changed = JSON.stringify(rawOld ?? null) !== JSON.stringify(rawNew ?? null);

    // If both old & new exist, surface changed fields first; omit unchanged noise
    if (oldValues && newValues && !changed) continue;
    if (!oldValues && (rawNew === null || rawNew === undefined || rawNew === '')) continue;
    if (!newValues && (rawOld === null || rawOld === undefined || rawOld === '')) continue;

    rows.push({
      field: key,
      label: FIELD_LABELS[key] ?? key.replace(/_/g, ' '),
      before,
      after,
      changed,
    });
  }

  return rows;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

export function buildAuditSummary(
  log: AuditLog,
  categoryMap: Map<string, string>,
): { targetLabel: string; summary: string; reason: string | null } {
  const oldV = asRecord(log.old_values);
  const newV = asRecord(log.new_values);
  const meta = asRecord(log.metadata);

  const txNum =
    (meta?.transaction_number as string | undefined) ||
    (newV?.transaction_number as string | undefined) ||
    (oldV?.transaction_number as string | undefined);

  const reason =
    (meta?.reason as string | undefined) ||
    (newV?.rejection_reason as string | undefined) ||
    (newV?.admin_notes as string | undefined) ||
    null;

  switch (log.action) {
    case 'LOGIN':
      return { targetLabel: 'Session', summary: 'User signed in to SalonFlow ERP', reason: null };
    case 'LOGOUT':
      return { targetLabel: 'Session', summary: 'User signed out', reason: null };

    case 'INCOME_CREATED':
    case 'EXPENSE_CREATED': {
      const cat = newV?.category_id ? categoryMap.get(String(newV.category_id)) : undefined;
      const pm = newV?.payment_method ? formatPaymentMethod(String(newV.payment_method)) : '';
      const cust = newV?.customer_name ? ` — ${String(newV.customer_name)}` : '';
      const amt = newV?.amount !== undefined ? formatINR(Number(newV.amount)) : '';
      const desc = newV?.description ? ` (${String(newV.description)})` : '';
      return {
        targetLabel: txNum || log.entity_type,
        summary: `${amt}${cat ? ` · ${cat}` : ''}${pm ? ` · ${pm}` : ''}${cust}${desc}`,
        reason: null,
      };
    }

    case 'TRANSACTION_UPDATED':
    case 'TRANSACTION_EDITED_BY_APPROVAL': {
      const diffs = computeAuditDiff(oldV, newV, categoryMap);
      const changedText =
        diffs.length > 0
          ? diffs
              .slice(0, 3)
              .map((d) => `${d.label}: ${d.before} → ${d.after}`)
              .join(' | ')
          : 'Transaction updated';
      return {
        targetLabel: txNum || 'Transaction',
        summary: changedText,
        reason,
      };
    }

    case 'TRANSACTION_SOFT_DELETED':
    case 'TRANSACTION_DELETED_BY_APPROVAL': {
      const amt = oldV?.amount !== undefined ? formatINR(Number(oldV.amount)) : '';
      const desc = oldV?.description ? ` (${String(oldV.description)})` : '';
      return {
        targetLabel: txNum || 'Transaction',
        summary: `Soft-deleted ${amt}${desc}`.trim(),
        reason,
      };
    }

    case 'APPROVAL_REQUEST_CREATED': {
      const reqType = (meta?.request_type as string | undefined) || 'EDIT';
      const origNum = (oldV?.transaction_number as string | undefined) || txNum || 'Transaction';
      return {
        targetLabel: origNum,
        summary: `Submitted ${reqType} request${
          newV?.amount !== undefined ? ` (Proposed: ${formatINR(Number(newV.amount))})` : ''
        }`,
        reason,
      };
    }

    case 'APPROVAL_REQUEST_APPROVED':
    case 'APPROVAL_REQUEST_REJECTED': {
      const reqType = (newV?.request_type as string | undefined) || '';
      return {
        targetLabel: txNum || 'Approval Request',
        summary:
          log.action === 'APPROVAL_REQUEST_APPROVED'
            ? `Approved ${reqType} request`.trim()
            : 'Rejected modification request',
        reason,
      };
    }

    case 'CASH_CLOSING_SUBMITTED':
    case 'CASH_CLOSING_APPROVED':
    case 'CASH_CLOSING_FLAGGED': {
      const cDate =
        (newV?.closing_date as string | undefined) ||
        (meta?.closing_date as string | undefined);
      const diff = Number(newV?.cash_difference ?? meta?.cash_difference ?? 0);
      const actual = newV?.actual_cash_available !== undefined
        ? formatINR(Number(newV.actual_cash_available))
        : '';
      const diffLabel =
        Math.abs(diff) < 0.01
          ? 'Balanced'
          : diff < 0
            ? `Shortage ${formatINR(Math.abs(diff))}`
            : `Excess ${formatINR(diff)}`;
      return {
        targetLabel: cDate ? formatISTDate(cDate) : 'Cash Closing',
        summary: `${actual ? `Actual ${actual} · ` : ''}${diffLabel}`,
        reason,
      };
    }

    case 'CASH_CLOSING_CORRECTION_AUTHORIZED': {
      const cDate = newV?.closing_date ? formatISTDate(String(newV.closing_date)) : 'Cash Closing';
      return {
        targetLabel: cDate,
        summary: 'Unlocked duplicate cash closing correction',
        reason: (newV?.reason as string | undefined) || reason,
      };
    }

    case 'USER_CREATED':
      return {
        targetLabel: String(newV?.full_name || newV?.email || 'Receptionist'),
        summary: `Created receptionist account (${String(newV?.email || '')})`,
        reason: null,
      };

    case 'USER_ACTIVATED':
    case 'USER_DEACTIVATED': {
      const empCode = meta?.employee_code ? ` (${String(meta.employee_code)})` : '';
      return {
        targetLabel: meta?.employee_code ? `Staff ${String(meta.employee_code)}` : 'User Login',
        summary:
          log.action === 'USER_ACTIVATED'
            ? `Re-activated login access${empCode}`
            : `Deactivated login access${empCode}`,
        reason: null,
      };
    }

    case 'USER_UPDATED':
    case 'USER_PASSWORD_RESET': {
      const empCode = meta?.employee_code ? ` (${String(meta.employee_code)})` : '';
      return {
        targetLabel: String(newV?.full_name || meta?.employee_code || 'User Profile'),
        summary:
          log.action === 'USER_PASSWORD_RESET'
            ? `Admin reset account password${empCode}`
            : `Updated profile (${String(newV?.full_name || '')})`,
        reason: null,
      };
    }

    case 'STAFF_CREATED':
    case 'STAFF_UPDATED':
    case 'STAFF_ACTIVATED':
    case 'STAFF_DEACTIVATED':
    case 'STAFF_DELETED': {
      const code = String(newV?.employee_code || oldV?.employee_code || meta?.employee_code || '');
      const name = String(newV?.full_name || oldV?.full_name || meta?.full_name || 'Staff Member');
      const label = code ? `${name} (${code})` : name;
      const diffs = computeAuditDiff(oldV, newV, categoryMap);
      return {
        targetLabel: label,
        summary:
          log.action === 'STAFF_CREATED'
            ? `Added ${String(newV?.designation || 'staff')} profile`
            : log.action === 'STAFF_ACTIVATED'
              ? 'Activated employee profile'
              : log.action === 'STAFF_DEACTIVATED'
                ? 'Marked employee inactive'
                : log.action === 'STAFF_DELETED'
                  ? `Permanently deleted ${String(oldV?.designation || 'staff')} profile${
                      meta?.deleted_login ? ' & linked login' : ''
                    }`
                  : diffs.length > 0
                  ? diffs
                      .slice(0, 3)
                      .map((d) => `${d.label}: ${d.before} → ${d.after}`)
                      .join(' | ')
                  : 'Updated staff profile',
        reason,
      };
    }

    case 'STAFF_LOGIN_CREATED': {
      const code = meta?.employee_code ? ` (${String(meta.employee_code)})` : '';
      const name = String(meta?.full_name || 'Employee');
      return {
        targetLabel: `${name}${code}`,
        summary: `Provisioned Employee Portal login (${String(newV?.email || '')})`,
        reason: null,
      };
    }

    case 'STAFF_CLOCK_IN':
    case 'STAFF_CLOCK_OUT': {
      const code = meta?.employee_code ? `EMP ${String(meta.employee_code)}` : 'Attendance';
      const dist = meta?.distance_m !== null && meta?.distance_m !== undefined
        ? `${Math.round(Number(meta.distance_m))}m from branch`
        : 'no GPS lock';
      const workDate = newV?.work_date ? formatISTDate(String(newV.work_date)) : '';
      const workedMins = meta?.worked_minutes !== undefined ? ` · ${meta.worked_minutes}m worked` : '';
      const derivedStatus = meta?.derived_status ? ` · ${String(meta.derived_status)}` : '';
      return {
        targetLabel: workDate ? `${code} · ${workDate}` : code,
        summary:
          log.action === 'STAFF_CLOCK_IN'
            ? `Clocked in (${dist})`
            : `Clocked out (${dist}${workedMins}${derivedStatus})`,
        reason: null,
      };
    }

    case 'STAFF_SALARY_SETTING_SAVED': {
      const eff = newV?.effective_from ? formatISTDate(String(newV.effective_from)) : 'Salary Rule';
      const method = newV?.salary_method ? String(newV.salary_method).replace(/_/g, ' ') : 'Salary rule';
      return {
        targetLabel: eff,
        summary: `Saved ${method} rule`,
        reason: null,
      };
    }

    case 'STAFF_SALARY_ADJUSTED':
    case 'STAFF_SALARY_APPROVED':
    case 'STAFF_SALARY_PAID':
    case 'STAFF_PAID_SALARY_CORRECTION': {
      const workDate =
        (newV?.work_date as string | undefined) ||
        (meta?.work_date as string | undefined) ||
        (oldV?.work_date as string | undefined);
      const staffLabel = meta?.staff_name ? String(meta.staff_name) : '';
      const target =
        [staffLabel, workDate ? formatISTDate(workDate) : ''].filter(Boolean).join(' · ') ||
        'Daily Salary';
      const payable =
        newV?.final_payable_amount ?? newV?.paid_amount ?? newV?.adjustment_amount;
      const amtText = payable !== undefined ? formatINR(Number(payable)) : '';
      const summaryMap: Record<string, string> = {
        STAFF_SALARY_ADJUSTED: `Adjusted daily salary (${amtText || 'updated'})`,
        STAFF_SALARY_APPROVED: `Approved daily salary (${amtText || 'approved'})`,
        STAFF_SALARY_PAID: `Paid salary ${amtText}${newV?.payment_method ? ` via ${formatPaymentMethod(String(newV.payment_method))}` : ''}`,
        STAFF_PAID_SALARY_CORRECTION: `Recorded paid salary correction (${Number(newV?.adjustment_amount ?? 0) >= 0 ? '+' : ''}${amtText})`,
      };
      return {
        targetLabel: target,
        summary: summaryMap[log.action] || log.action.replace(/_/g, ' '),
        reason: (newV?.reason as string | undefined) || reason,
      };
    }

    case 'CATEGORY_CREATED':
    case 'CATEGORY_UPDATED': {
      const name = String(newV?.name || oldV?.name || 'Category');
      const diffs = computeAuditDiff(oldV, newV, categoryMap);
      return {
        targetLabel: name,
        summary:
          log.action === 'CATEGORY_CREATED'
            ? `Added ${String(newV?.category_type || '').toLowerCase()} category "${name}"`
            : diffs.map((d) => `${d.label}: ${d.before} → ${d.after}`).join(' | ') ||
              `Updated category "${name}"`,
        reason: null,
      };
    }

    case 'CUSTOMER_UPDATED':
    case 'CUSTOMER_MERGED': {
      const label = String(newV?.full_name || newV?.phone_display || 'Customer');
      return {
        targetLabel: label,
        summary:
          log.action === 'CUSTOMER_MERGED'
            ? `Merged customer records into ${label} (${String(newV?.phone_display || '')})`
            : `Updated customer details (${String(newV?.phone_display || '')})`,
        reason: null,
      };
    }

    case 'SETTINGS_UPDATED': {
      const diffs = computeAuditDiff(oldV, newV, categoryMap);
      return {
        targetLabel: String(newV?.salon_name || 'Salon Settings'),
        summary:
          diffs.length > 0
            ? diffs.map((d) => `${d.label}: ${d.before} → ${d.after}`).join(' | ')
            : 'Updated salon settings',
        reason: null,
      };
    }

    default:
      return {
        targetLabel: log.entity_type,
        summary: log.action.replace(/_/g, ' '),
        reason,
      };
  }
}
