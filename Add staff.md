# SalonFlow ERP – Staff Management, Service Assignment & Daily Salary Module

Implement a complete **Staff Management & Performance Tracking Module** in the existing SalonFlow ERP application.

## CRITICAL: Protect Existing Application

Before making changes:

1. Inspect the complete existing codebase, database schema, migrations, authentication, role permissions, RLS policies, dashboards, income/expense modules, approval workflow, cash closing, reports and deployment configuration.
2. Understand how existing transactions and financial calculations work.
3. Create a clear implementation plan.
4. Do not rebuild, replace, redesign or remove existing modules.
5. Do not modify existing functionality unless integration is absolutely necessary.
6. Use additive database migrations and backward-compatible changes.
7. Preserve existing records and relationships.
8. Never reset, drop or overwrite existing production data.
9. Maintain all existing Admin and Receptionist permissions.
10. Test existing features after every major change.

If an existing component or database structure can be extended safely, extend it instead of creating conflicting duplicates.

## 1. Staff Management

Add a new Admin-only Staff Management module.

Admin can:

- Create staff profiles.
- Edit staff details.
- Activate/deactivate staff.
- View individual staff profiles.
- View staff service history.
- View daily, weekly and monthly performance.
- Configure salary calculation methods.
- View salary history and payment status.

Staff profile fields:

- Employee ID (unique).
- Full name.
- Phone number.
- Email (optional).
- Designation.
- Joining date.
- Profile photo (optional).
- Employment status.
- Salary calculation method.
- Salary configuration.
- Notes.

Do not give staff access to Admin functionality. Staff profiles and Receptionist login accounts must remain separate concepts unless explicitly linked.

## 2. Service Assignment During Income Entry

Extend the existing Income Entry form without breaking its current fields or validation.

Add these fields:

- Customer name.
- Customer phone.
- Service category.
- Specific service name.
- Assigned staff member (required).
- Additional/assisting staff (optional).
- Service amount.
- Discount (optional).
- Final service value.
- Payment method.
- Service date.
- Notes.

Allow Receptionist to select an active staff member when entering income.

Display staff names clearly in a searchable dropdown.

Only active staff should be selectable for new transactions.

Store the staff assignment against the income transaction.

IMPORTANT:
- Preserve the existing income transaction structure and transaction IDs.
- Support historical transactions where staff assignment is unavailable.
- Never assign an old transaction to a random staff member.
- Keep staff attribution separate from the user who created the transaction.
- The Receptionist who entered the income and the employee who performed the service may be different people.

If multiple staff members perform a service, support multiple assignments with configurable revenue allocation percentages. Validate that allocation totals equal 100% whenever percentage allocation is used.

## 3. Staff Performance Tracking

Create a dedicated Staff Performance page for Admin.

Display:

- Total customers handled by each employee.
- Total completed services.
- Total service revenue generated.
- Total discounts.
- Net service value.
- Average service value per customer.
- Average customers per day.
- Daily performance.
- Weekly performance.
- Monthly performance.
- Staff-wise service category breakdown.
- Staff-wise payment method breakdown.
- Individual service history.

Provide filters:

- Today.
- Yesterday.
- This week.
- This month.
- Custom date range.
- Employee.
- Service category.

Prevent duplicate customer counting when one customer has multiple services. Show both unique customer count and completed service count separately.

Only count valid, non-deleted and completed service transactions. Clearly distinguish cancelled, refunded and pending transactions if those statuses exist.

## 4. Individual Staff Performance Page

When Admin opens a staff profile, show:

- Employee information.
- Daily customers handled.
- Daily services completed.
- Daily service value.
- Weekly revenue.
- Monthly revenue.
- Total revenue generated.
- Average customer value.
- Service-wise breakdown.
- Customer-wise transaction history.
- Daily earnings.
- Salary payment history.

Include a date-wise performance table.

Example columns:

Date | Customers | Services | Service Value | Earnings | Salary Status

Allow Admin to open any date and inspect the transactions contributing to that day's totals.

## 5. Configurable Salary Calculation Engine

Implement configurable salary methods for each employee.

Supported methods:

A. Fixed Daily Salary:
Admin configures a fixed amount per working day.

B. Per Customer:
Admin configures an amount payable for each eligible customer handled.

C. Percentage Commission:
Calculate earnings based on the employee's eligible net service value multiplied by the configured percentage.

D. Fixed Daily Salary + Commission:
Combine fixed daily pay and commission.

E. Custom Daily Salary:
Admin manually enters or adjusts the day's salary with a mandatory reason.

Salary settings must support effective dates so historical salary calculations are not changed when Admin updates a future salary configuration.

Create a daily salary calculation summary with:

- Employee.
- Working date.
- Eligible customer count.
- Completed service count.
- Eligible service value.
- Fixed salary.
- Customer-based earnings.
- Commission percentage.
- Commission amount.
- Adjustments.
- Final payable amount.
- Payment status.
- Admin notes.

Do not assume all staff work every calendar day. Support attendance/working-day information or an Admin-confirmed working-day status before calculating fixed daily salary.

Do not automatically mark salary as paid when it is calculated.

Admin must review and approve the payable amount, then mark it as Paid with payment date and payment method.

Prevent duplicate salary payments for the same employee and working date.

Store salary calculation snapshots so later changes to staff salary settings do not alter previously approved or paid salary records.

## 6. Daily Salary Management

Create a separate Admin page named Daily Staff Salary.

Features:

- Select date.
- View all active employees.
- View daily customer count.
- View each employee's service value.
- Calculate daily earnings.
- Review salary calculations.
- Adjust salary with mandatory reason.
- Approve salary.
- Mark salary as Paid.
- Record payment method and payment date.
- View Pending, Approved and Paid salaries.
- View previous salary history.

Provide bulk review functionality, but require explicit confirmation before marking multiple salaries as paid.

## 7. Receptionist Workflow

When Receptionist adds income:

1. Select customer.
2. Select service category.
3. Select specific service.
4. Select assigned staff member.
5. Optionally select assisting staff.
6. Enter service amount and discount.
7. Select payment method.
8. Save income.

After submission, the transaction must follow the existing transaction locking and approval workflow.

Receptionist cannot directly modify or delete submitted transactions.

If a transaction is edited through the existing Admin approval process, update the corresponding staff attribution and recalculate affected unpaid salary summaries safely.

Never silently change already paid salaries. Any adjustment to paid salary must be handled through a separate Admin-authorized correction with a complete audit trail.

## 8. Integration With Existing Financial Modules

Integrate staff attribution with existing modules:

- Income Management.
- Expense Management.
- Transactions.
- Admin Dashboard.
- Reports.
- Approval Requests.
- Cash Closing.
- Audit Logs.

IMPORTANT FINANCIAL RULES:

- Staff service value is an attribution metric, not additional income.
- Never create duplicate income transactions for staff commission.
- Staff salary payments must be recorded as expenses through the existing expense system or a properly linked payroll expense workflow.
- Avoid counting salary twice in expense reports.
- Preserve existing cash closing formulas.
- Reconcile salary payment methods with actual payments.
- Use the correct net service value and allocation rules for commission calculations.
- Exclude soft-deleted and invalid transactions from performance calculations.

## 9. Admin Dashboard Integration

Add a Staff Performance summary section to the existing Admin Dashboard.

Show:

- Total active employees.
- Total customers handled today.
- Total services completed today.
- Total staff-attributed service value today.
- Total staff salary payable today.
- Total pending salary payments.
- Top performing employees.

Add a staff performance comparison chart and daily revenue contribution chart.

Do not expose business-wide staff financial reports to Receptionists.

## 10. Database & Security

Inspect the existing schema before designing migrations.

Create only the required additional tables or safely extend existing ones.

Suggested entities:

- staff_profiles
- staff_service_assignments
- staff_salary_settings
- staff_daily_attendance
- staff_daily_salary
- staff_salary_payments

Use UUIDs, foreign keys, NUMERIC for monetary values, appropriate constraints and indexes.

Security requirements:

- Enable RLS on all new user-accessible tables.
- Admin can manage staff and view all performance/salary data.
- Receptionist can view active staff names required for income entry.
- Receptionist cannot view salary configuration, salary payments or confidential staff reports.
- Receptionist can only create service assignments through valid income transaction workflows.
- Prevent unauthorized modification of historical assignments.
- Protect salary calculations and payment operations using secure database functions.
- Prevent duplicate payments and concurrent approval issues.
- Use audit logs for staff changes, salary setting changes, adjustments, approvals and payments.
- Never expose Supabase service_role credentials in frontend code.

## 11. Responsive Design

The entire new module must work properly on:

- Desktop.
- Laptop.
- Tablet.
- Android phones.
- iPhones.

Requirements:

- Mobile-friendly navigation.
- Responsive tables or mobile card layouts.
- Touch-friendly dropdowns and buttons.
- Readable dashboards.
- No horizontal overflow.
- Responsive charts.
- Proper form validation and loading states.
- Consistent existing SalonFlow ERP design system.

Do not change the existing application's visual identity.

## 12. Testing & Quality Assurance

Test all of the following:

1. Admin creates and edits staff.
2. Receptionist selects staff during income entry.
3. Staff attribution saves correctly.
4. Multiple staff allocation validates correctly.
5. Customer counts and service counts are accurate.
6. Daily, weekly and monthly service values are accurate.
7. Salary formulas are correct for every configured method.
8. Historical salary settings remain unchanged.
9. Duplicate salary calculations/payments are prevented.
10. Salary approval and payment history work correctly.
11. Editing or deleting a transaction follows the existing approval workflow.
12. Already-paid salary is never silently modified.
13. Staff data is isolated from Receptionist access.
14. Existing income, expense, approval, cash closing, dashboard and reports continue to work.
15. All new screens work across mobile, tablet and desktop.
16. Test direct Supabase API calls and RLS, not just frontend restrictions.
17. Verify production build and deployment.

## 13. Implementation Strategy

Implement in phases:

Phase 1: Inspect existing codebase and prepare a safe implementation plan.

Phase 2: Create staff profiles and Admin management screens.

Phase 3: Add staff selection to existing income entry.

Phase 4: Implement staff service attribution and performance reports.

Phase 5: Implement configurable salary calculations.

Phase 6: Implement daily salary review and payment workflow.

Phase 7: Integrate existing dashboard, reports, expenses and audit logs.

Phase 8: Complete security, responsive design and regression testing.

After each phase:
- Verify all existing functionality.
- Run tests.
- Check database migrations.
- Fix errors before proceeding.
- Update the implementation checklist.

Do not claim completion without testing.

**Final Objective:**

Build a reliable Staff Management & Daily Salary Tracking System inside the existing SalonFlow ERP, allowing Admin to know exactly which staff member served each customer, how many customers each employee handled, how much service revenue each employee generated, and how much salary is payable to each employee per day.

Preserve the complete existing application. Implement this as an additive, secure, fully responsive module.