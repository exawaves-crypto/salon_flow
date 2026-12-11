# SalonFlow ERP — Strict-Scope Change & Verification Report

Generated: 2026-12-09  
Scope: **ONLY** the 10 authorized requirements in *SalonFlow ERP – Strict Scope Bug Fixes & Enhancements*.

---

## Summary of Verification & Deployment Status

| Check / Verification Step | Result | Scope & Notes |
| --- | --- | --- |
| TypeScript check (`npm run lint` / `tsc --noEmit`) | **PASS** (0 errors) | Verified after final edit across full frontend codebase |
| Unit & Component Tests (`npm test` / `vitest run`) | **PASS** (17 files, 64 tests passed, 0 failed, 0 skipped) | Includes mocked Supabase service/component tests + 9 new tests in `src/test/strictScopeEnhancements.test.tsx` |
| Production Build (`npm run build` / `tsc -b && vite build`) | **PASS** (built in 17.80s) | Strict project references (`tsc -b`) + Vite production bundle |
| Live Supabase Migration & Edge Function Deployment | **PENDING DEPLOYMENT** | SQL migration `202612090001_strict_scope_fixes_and_enhancements.sql` and Edge Functions (`manage-own-account`, `manage-staff-account`, `manage-receptionist`, `session-watchdog`) must be pushed to the remote Supabase project before live E2E execution |
| Live Browser Viewport / Physical Thermal Printer Run | **NOT RUN (Code/CSS & jsdom Verified)** | Live Chrome Print Preview on 58mm/80mm thermal rolls and live mobile/tablet breakpoints were inspected in code/tests only; physical thermal print verification required after deployment |

---

## Requirement-by-Requirement Report

### 1. Staff Clock-In Validation
- **Root Cause**:
  - `public.get_active_staff_options()` returned all active non-receptionist staff profiles without verifying whether they were clocked in today (`staff_daily_attendance`).
  - `public._apply_transaction_staff_assignments(..., false)` only enforced active status when `p_require_active_staff = true` and never checked active clock-in status, allowing unclocked or clocked-out staff assignments via API.
- **Database Objects & Files Changed**:
  - `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql`
  - `src/components/staff/StaffAssignmentSection.tsx`
  - `src/components/transactions/TransactionActionModals.tsx`
  - `src/pages/AddIncomePage.tsx`
- **Exact Modifications**:
  - Added `public.is_staff_currently_clocked_in(p_staff_id UUID)` checking `employment_status = 'ACTIVE'`, non-receptionist designation, `clock_in_at IS NOT NULL`, `clock_out_at IS NULL`, and `COALESCE(session_status, 'CLOCKED_IN') = 'CLOCKED_IN'` for Asia/Kolkata today/overnight shift.
  - Updated `public.get_active_staff_options()` to filter using `is_staff_currently_clocked_in(sp.id)`.
  - Updated `public._apply_transaction_staff_assignments(...)` (dropped old 5-arg signature cleanly) with `p_require_clocked_in BOOLEAN DEFAULT true`, raising an exception if any newly assigned/changed staff member is not currently clocked in, while preserving existing unchanged historical assignments during transaction edits.
  - Updated `StaffAssignmentSection.tsx` to inform users when zero stylists are clocked in (`"No Stylists Currently Clocked In"`) and clarify that only clocked-in active stylists appear.
  - Updated `mergeAssignedStaffOptions` in `TransactionActionModals.tsx` to preserve historical staff labels cleanly as `(Historical Assignment)` during edits.
  - Updated `AddIncomePage.tsx` to clear stale unclocked selections if options refresh.

### 2. Global Refresh Button
- **Root Cause**:
  - No top-right global header refresh trigger or shared refresh coordination hook existed across application pages.
- **Files Created / Changed**:
  - Created `src/hooks/useRefreshSignal.ts` (`dispatchGlobalRefresh`, `useRefreshSignal`)
  - Updated `src/components/layout/AppLayout.tsx`
  - Subscribed operational/admin/staff pages: `AdminDashboardPage.tsx`, `ReceptionistDashboardPage.tsx`, `AddIncomePage.tsx`, `AddExpensePage.tsx`, `TransactionsPage.tsx`, `CustomersPage.tsx`, `DiscountCouponsPage.tsx`, `StaffManagementPage.tsx`, `StaffProfilePage.tsx`, `StaffPerformancePage.tsx`, `DailyStaffSalaryPage.tsx`, `FinancialReportsPage.tsx`, `ApprovalsPage.tsx`, `AdminCashClosingsPage.tsx`, `CashClosingPage.tsx`, `MyRequestsPage.tsx`, `AuditLogsPage.tsx`, `SettingsPage.tsx`, `StaffPortalDashboardPage.tsx`, `AccountSettingsPage.tsx`.
- **Exact Modifications**:
  - Added compact `RefreshCw` icon button at the top-right of `AppLayout` header (`aria-label="Refresh current page data"`).
  - Deduplicates concurrent clicks (`refreshingRef` + `disabled={isRefreshing}` + spinning icon) while awaiting registered page fetch promises, preserving all active filters, date presets, search terms, and pagination without full-page reloads.

### 3. Fix 80mm / 58mm Bill Printing
- **Root Cause**:
  - `BillShareButtons` only exported a jsPDF file (`PDF Bill`) and lacked direct thermal browser printing (`@page { size: 58mm auto; }` vs `80mm auto`) as well as cross-instance paper-size state synchronization. Printing from browser windows defaulted to wider page geometry.
- **Files Changed**:
  - `src/utils/whatsappBill.ts`
  - `src/components/transactions/BillShareButtons.tsx`
- **Exact Modifications**:
  - Extended `THERMAL_BILL_PAPER_SPECS` with physical print metrics (`widthMm`, `contentWidthMm`, `paddingCss`, print font sizes for both `'80mm'` and `'58mm'`).
  - Added `buildThermalReceiptPrintHtml()` and `printCustomerBillThermal()` rendering a dedicated isolated `<iframe>` receipt with `@page { size: ${spec.widthMm}mm auto; margin: 0; }` (`58mm` vs `80mm`), explicit `width`/`max-width`, calibrated padding/wrapping, Salon Name header, centered Salon Icon watermark, and unchanged totals/discount calculations.
  - Added `Print (58mm)` / `Print (80mm)` button alongside `PDF Bill (58mm)` / `PDF Bill (80mm)` and synced paper-size selection across mounted `BillShareButtons` instances via `salonflow:bill-paper-size-change`.

### 4. In-App Password Reset & Email Change (No Supabase Emails)
- **Root Cause**:
  - `authService.ts` called client-side `supabase.auth.updateUser({ email })` and `supabase.auth.resetPasswordForEmail(...)`, triggering Supabase confirmation/recovery emails and skipping current-password verification and audit logging.
  - Receptionists had no dedicated Account Settings page, and Staff Management password reset lacked confirmation and optional next-login forced password change.
- **Files Created / Changed**:
  - Created `supabase/functions/manage-own-account/index.ts`
  - Updated `supabase/functions/manage-staff-account/index.ts`
  - Updated `supabase/functions/manage-receptionist/index.ts`
  - Updated `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql` (`must_change_password` column + `protect_profile_updates` trigger)
  - Created `src/pages/AccountSettingsPage.tsx`
  - Updated `src/App.tsx`, `src/components/layout/AppLayout.tsx`, `src/schemas/index.ts`, `src/services/authService.ts`, `src/services/staffService.ts`, `src/services/receptionistService.ts`, `src/pages/LoginPage.tsx`, `src/pages/ResetPasswordPage.tsx`, `src/pages/admin/SettingsPage.tsx`, `src/pages/admin/StaffManagementPage.tsx`, `src/pages/staff/StaffPortalDashboardPage.tsx`.
- **Exact Modifications**:
  - `manage-own-account` Edge Function verifies caller JWT + active account status, verifies `current_password` via isolated non-persisted `signInWithPassword`, enforces password strength/match and case-insensitive email uniqueness across `profiles` and `staff_profiles`, updates Supabase Auth directly with `email_confirm: true` (suppressing Supabase email links), synchronizes `profiles` and `staff_profiles`, clears `must_change_password`, and writes audit entries (`OWN_PASSWORD_CHANGED`, `OWN_EMAIL_CHANGED`) with zero plain-text passwords.
  - `manage-staff-account` & `manage-receptionist` now support direct `update_email` (`email_confirm: true` + uniqueness checks + `USER_EMAIL_CHANGED` audit log) and `reset_password` with `confirm_password` and `require_password_change` (`must_change_password = true`).
  - Added `/receptionist/account` and `/staff/account` (`AccountSettingsPage.tsx`), upgraded `SettingsPage.tsx` and `StaffPortalDashboardPage.tsx` to require current password and removed `"Send Reset Email Link"` / forgot-password email recovery UI from `SettingsPage.tsx` and `LoginPage.tsx`.
  - Added forced password change banner in `AppLayout.tsx` when `profile.must_change_password` is true, requiring re-login after replacing a temporary password.

### 5. Fix Admin Dashboard Date Filters
- **Root Cause**:
  - `public.admin_dashboard_summary` only returned `today_*` and `month_*` totals without returning range-filtered KPIs (`range_income`, `range_expenses`, `range_profit`), `public.admin_staff_dashboard_summary` returned hardcoded `today_*` values regardless of selected dates, `DatePreset` lacked `'thisWeek'`, and `AdminDashboardPage.tsx` rendered `Today's Income/Expenses/Profit` and `Customers Today / Attributed Value Today / Today Salary Payable`.
- **Files / Database Objects Changed**:
  - `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql` (`admin_dashboard_summary`, `admin_staff_dashboard_summary`)
  - `src/types/database.ts`
  - `src/utils/format.ts` (`thisWeek` preset)
  - `src/pages/admin/AdminDashboardPage.tsx`
- **Exact Modifications**:
  - Extended `admin_dashboard_summary` to return `range_income`, `range_expenses`, `range_profit`, `range_income_count`, `range_expense_count` computed over `p_start_date..p_end_date` (excluding soft-deleted rows) and anchored month cards cleanly to `p_end_date`.
  - Extended `admin_staff_dashboard_summary` to compute `range_customers`, `range_services`, `range_service_value`, `range_salary_payable`, and `range_pending_salary_total` across `p_start_date..p_end_date`.
  - Added `This Week` preset in `format.ts` and `AdminDashboardPage.tsx`, and bound financial & staff KPI cards cleanly to the selected period (`Period Income`, `Period Expenses`, `Period Profit`, `Customers Served`, `Attributed Value`, `Salary Payable`, `Pending Salary Total`).

### 6. Audit Log — Investigate and Fix
- **Root Cause**:
  - `create_income_with_assignments` and `admin_update_transaction_with_staff` inserted/updated `transactions` *before* updating `staff_service_assignments`, so audit logs missed assigned stylists; `staff_salary_settings`, `adjust_staff_daily_salary`, `approve_staff_daily_salaries`, `cash_closings`, and `review_approval_request` lacked `staff_name`/`customer_name` metadata; and `auditService.ts` / `auditFormatter.ts` did not resolve `staff_id` or linked transaction/staff context for existing historical records.
- **Files / Database Objects Changed**:
  - `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql` (`_get_tx_staff_assignments_json`, updated `create_income_with_assignments`, `admin_update_transaction_with_staff`, `admin_soft_delete_transaction`, `create_approval_request`, `review_approval_request`, salary & cash-closing triggers/functions)
  - `src/types/database.ts`, `src/services/auditService.ts`, `src/utils/auditFormatter.ts`, `src/pages/admin/AuditLogsPage.tsx`
- **Exact Modifications**:
  - Updated RPCs/triggers so new income, edits, approvals, deletions, cash closings, salary rules, recalculations, adjustments, approvals, payouts, and session events write complete customer, staff, service, category, reason, and old/new diffs cleanly without mutating historical `audit_logs`.
  - Added `enrichAuditLogsReadOnly()` in `auditService.ts` to populate transient `audit_context` from linked `transactions` + `staff_service_assignments` on read, and updated `auditFormatter.ts` + `AuditLogsPage.tsx` (with `staffMap`) to render Customer, Assigned Staff, Service, and new filter actions cleanly across mobile, desktop, modal, and exports.

### 7. Remove Label / Campaign
- **Root Cause**:
  - `DiscountCouponsPage.tsx` exposed `"Label / Campaign Note"` input (`coupon_description`), searched descriptions with `"Search code or label..."`, and rendered `coupon.description` in mobile cards and desktop tables.
- **Files Changed**:
  - `src/pages/admin/DiscountCouponsPage.tsx`
- **Exact Modifications**:
  - Removed `"Label / Campaign Note"` input from the coupon creation form, updated search placeholder and predicate to code-only (`"Search coupon code..."`), and removed `coupon.description` rendering from both mobile cards and desktop table rows while preserving the `discount_coupons` table schema and unrelated data.

### 8. Browser Tab Title
- **Root Cause**:
  - `index.html` contained `<title>Lovely Salon — SalonFlow ERP by Exawaves</title>` and `AppLayout.tsx` dynamically set ``document.title = `${pageTitle} · ${COMPANY_INFO.appName}` ``.
- **Files Changed**:
  - `index.html`, `src/components/layout/AppLayout.tsx`, `src/pages/LoginPage.tsx`, `src/pages/ResetPasswordPage.tsx`
- **Exact Modifications**:
  - Set `<title>SalonFlow ERP</title>` in `index.html` and `document.title = 'SalonFlow ERP'` across authenticated and unauthenticated views while keeping favicon assets and in-app salon business names unchanged.

### 9. Fix Salary Recalculation & Approval Bugs
- **Root Cause**:
  - In `DailyStaffSalaryPage.tsx`, `<AlertDialog open={confirmRecalculateOpen}>` was nested inside `<Dialog open={Boolean(correctionTarget)}>`, preventing the recalculation confirmation modal from opening when adjusting/recalculating daily rows.
  - `recompute_single_staff_daily_salary` returned early for all `APPROVED` rows with no controlled recalculation mode, and `pay_staff_daily_salaries` did not guard against `needs_review = true`.
- **Files / Database Objects Changed**:
  - `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql` (`staff_daily_salary` history columns, `recompute_single_staff_daily_salary`, `calculate_staff_daily_salaries`, `recalculate_staff_daily_salary_row`, `adjust_staff_daily_salary`, `approve_staff_daily_salaries`, `pay_staff_daily_salaries`)
  - `src/types/database.ts`, `src/services/salaryService.ts`, `src/pages/admin/DailyStaffSalaryPage.tsx`
- **Exact Modifications**:
  - Preserves `PAID` salaries strictly untouched (flags `needs_review` if underlying data changed later).
  - Supports controlled recalculation of unpaid `APPROVED` rows into `PENDING`, storing `previous_approved_amount`, `recalculation_reason`, `last_recalculated_at`, and writing `STAFF_SALARY_RECALCULATED` audit logs so Admin must explicitly review and re-approve.
  - Blocks adjustment/payout on `needs_review = true` rows in both backend RPCs and frontend UI until recalculated and re-approved.
  - Moved Recalculate confirmation `AlertDialog` out of Correction `Dialog`, added opt-in checkbox to recalculate approved unpaid rows into Pending, added single-row `Recalculate & Review` dialog, and displayed `"Recalculation Required"` badge and `Previous Approved` amount on both desktop table and mobile cards.

### 10. Staff Logout Confirmation & Automatic Account Deactivation
- **Root Cause**:
  - No logout confirmation dialog, no server-side session heartbeat/watchdog table, and no separation between attendance status, session status, and account activation status existed.
- **Files / Database Objects Changed**:
  - `supabase/migrations/202612090001_strict_scope_fixes_and_enhancements.sql` (`user_sessions`, `profiles` status columns, `salon_settings.inactivity_timeout_minutes` default `120` & `auto_deactivate_abandoned_sessions`, `staff_daily_attendance.session_status`/`logout_at`, `heartbeat_user_session`, `record_normal_logout`, `sweep_abandoned_sessions`, updated `is_active_user()`)
  - Created `supabase/functions/session-watchdog/index.ts`
  - Updated `supabase/functions/manage-staff-account/index.ts`, `supabase/functions/manage-receptionist/index.ts`
  - Updated `src/hooks/useAuth.tsx`, `src/services/authService.ts`, `src/services/settingsService.ts`, `src/components/layout/AppLayout.tsx`, `src/pages/admin/SettingsPage.tsx`, `src/pages/admin/StaffManagementPage.tsx`, `src/pages/LoginPage.tsx`
- **Exact Modifications**:
  - `AppLayout.tsx` shows `Confirm Sign Out` `AlertDialog`; confirmation calls `record_normal_logout()` (`LOGGED_OUT` + `logout_at`) before `signOut()` without deactivating the account.
  - `useAuth.tsx` maintains a tracked session ID and sends 60-second/visibility heartbeats (`heartbeat_user_session`). Temporary network hiccups or page refreshes keep sessions alive; leaving a `RECEPTIONIST` or `STAFF` session open without logout past the Admin-configured `inactivity_timeout_minutes` (default 120 minutes) triggers abandoned deactivation (`account_status = 'REQUIRES_ADMIN_REACTIVATION'`, `requires_admin_reactivation = true`, `is_active = false`, `SESSION_ABANDONED_DEACTIVATED` audit log, plus Supabase Auth `ban_duration: '876000h'` via `session-watchdog`).
  - `StaffManagementPage.tsx` displays `Requires Reactivation` badges cleanly separated from Employment Status and allows Admin to manually reactivate accounts (`USER_REACTIVATED` audit log + unban).

---

## Responsive Design Inspection (Modified Screens)

| Screen / Component | Desktop (`1280px–1920px`) | Tablet (`600px–1024px`) | Mobile (`320px–430px`) | Notes |
| --- | --- | --- | --- | --- |
| `AppLayout` Header & Logout Dialog | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | Compact `h-9 w-9` refresh button, `Confirm Sign Out` AlertDialog, responsive forced-password banner |
| `BillShareButtons` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | 58mm/80mm Print & PDF buttons use `min-h-[40px]` touch targets on mobile and `grid-cols-2 sm:flex` wrapping |
| `AdminDashboardPage` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | Responsive preset pill wrapping (`flex-wrap`), 1/2/5-col stat cards, period-synced charts |
| `DailyStaffSalaryPage` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | `"Recalculation Required"` badge & `Recalculate` button present in desktop table (`xl:block`) and mobile/tablet cards (`xl:hidden`) |
| `StaffManagementPage` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | `"Requires Reactivation"` badge & `Reactivate` action present in both table and cards; Login modal wraps actions cleanly |
| `AccountSettingsPage` & `SettingsPage` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | `grid-cols-1 lg:grid-cols-2`, full-width responsive inputs & eye toggles |
| `AuditLogsPage` & `DiscountCouponsPage` | Code/CSS Verified | Code/CSS Verified | Code/CSS Verified | Customer/Staff metadata tags formatted in both mobile card and desktop table views |

---

## Non-Regression Confirmation
- Unrelated modules (`CustomersPage` business logic, `CashClosingPage` carry-forward math, `AboutPage` branding/links, financial & tax calculations, favicon assets, and database coupon/customer historical tables) were preserved without unintended changes.
- Only additive database migrations and backward-compatible RPC updates were introduced.
