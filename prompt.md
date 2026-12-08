# SalonFlow ERP – Token-Optimized Master Prompt

Act as a Senior Full-Stack Developer and Supabase Security Architect.

Build a complete, production-ready Salon Management ERP named **SalonFlow ERP**.

## 1. Technology Stack

- React + Vite + TypeScript
- Tailwind CSS + shadcn/ui
- Lucide React
- Supabase PostgreSQL
- Supabase Auth + Storage + Edge Functions
- React Router
- React Hook Form + Zod
- Recharts
- Vercel + GitHub

Currency: INR (₹)
Timezone: Asia/Kolkata.

Build a responsive application for desktop, tablet and mobile.

## 2. Design

Create a premium, minimal, professional SaaS dashboard.

- Light background with elegant accent colors.
- Clean sidebar and header.
- Responsive tables and forms.
- Dashboard cards and charts.
- Simple navigation.
- Clear notifications and confirmation dialogs.

Application name: SalonFlow ERP.

## 3. User Roles and Permissions

Exactly two roles:

### ADMIN

Full access to:
- Dashboard and all transactions.
- Add, edit and soft-delete income/expenses.
- Financial reports and exports.
- Create, activate and deactivate receptionists.
- Approve/reject edit and delete requests.
- Daily cash closing management.
- Audit logs.
- Categories and application settings.

### RECEPTIONIST

Allowed:
- Login.
- View own dashboard.
- Add income and expenses.
- View own transactions.
- Submit edit/delete requests.
- View own request status.
- Submit daily cash closing.
- View own closing history.

Not allowed:
- Directly edit/delete submitted transactions.
- View other receptionists' records.
- Access complete financial reports.
- Access Admin pages or settings.
- Create users.
- Approve/reject requests.
- Modify roles or audit logs.

**Critical:** Enforce all permissions using PostgreSQL RLS and secure database functions, not just frontend restrictions. Disabled accounts must lose access to ERP operations.

No public registration. Admin creates receptionist accounts through a secure Edge Function.

## 4. Authentication

Use Supabase Auth.

Login fields:
- Email
- Password

Features:
- Show/hide password.
- Forgot password.
- Secure session handling.
- Validation and error messages.

Redirect:
- Admin → Admin Dashboard.
- Receptionist → Receptionist Dashboard.

Create protected routes and role-based navigation.

## 5. Admin Dashboard

Summary cards:
- Today's Income.
- Today's Expenses.
- Today's Profit.
- Monthly Income.
- Monthly Expenses.
- Monthly Profit.
- Total Transactions.
- Pending Requests.
- Cash Difference.
- Active Receptionists.

Charts:
- Income vs Expenses.
- Daily and monthly trends.
- Income by service.
- Expenses by category.
- Payment method breakdown.
- Receptionist-wise income.

Filters: Today, Yesterday, Last 7 Days, This Month, Last Month, This Year, Custom Range.

Profit = Income - Expenses.

All values must come from actual database records.

## 6. Receptionist Dashboard

Show only personal information:

- Today's Own Income.
- Today's Own Expenses.
- Entry Count.
- Pending Requests.
- Approved Requests.
- Rejected Requests.
- Recent Transactions.
- Cash Closing Status.

Provide prominent buttons:

+ Add Income
+ Add Expense

Keep the interface extremely simple.

## 7. Income Management

Create an income form:

- Customer Name (optional).
- Phone Number (optional).
- Service Category.
- Description.
- Amount.
- Payment Method.
- Transaction Date.
- Notes.

Default categories:
Haircut, Hair Coloring, Hair Spa, Facial, Bridal Makeup, Manicure, Pedicure, Waxing, Other.

Payment methods: Cash, UPI, Card, Bank Transfer, Other.

Requirements:
- Positive amount validation.
- Unique transaction number.
- Automatically record creator and timestamp.
- Prevent duplicate submissions.
- Show success/error notifications.
- Receptionist submissions become locked immediately.

Admin can manage service categories.

## 8. Expense Management

Expense form:

- Category.
- Amount.
- Description.
- Payment Method.
- Expense Date.
- Notes.
- Optional receipt attachment.

Default categories:
Staff Salary, Rent, Electricity, Water, Products & Supplies, Equipment, Maintenance, Marketing, Internet & Phone, Other.

Admin manages categories.

Store receipts in private Supabase Storage with appropriate access policies.

Receptionists cannot edit/delete submitted expenses.

## 9. Transaction Management

Create a combined Income/Expense table.

Columns:
- Transaction ID.
- Date.
- Type.
- Category.
- Customer/Description.
- Amount.
- Payment Method.
- Created By.
- Status.
- Actions.

Features:
- Search.
- Pagination.
- Date filters.
- Category filters.
- Payment filters.
- Type filters.
- Receptionist filter (Admin only).
- Sorting.

Admin: View, Edit, Soft Delete.

Receptionist: View own records, Request Edit, Request Delete.

## 10. Edit/Delete Approval Workflow

This is a mandatory security feature.

### Edit Request

Receptionist submits:
- Transaction ID.
- Original data snapshot.
- Proposed changes.
- Mandatory reason.

### Delete Request

Receptionist submits:
- Transaction ID.
- Mandatory reason.

Both create PENDING requests. Original transactions remain unchanged.

### Admin Approval

Create three sections:
- Pending.
- Approved.
- Rejected.

Display requester, transaction, original values, proposed values, reason and timestamp.

Admin can approve or reject.

EDIT approval:
- Verify Admin authorization.
- Verify request is pending.
- Verify transaction is active.
- Apply requested changes.
- Record previous/new values.
- Update request status.
- Create audit log.

DELETE approval:
- Soft-delete transaction.
- Preserve original database record.
- Record deleted_by and deleted_at.
- Update request status.
- Create audit log.

REJECTION:
- Preserve original transaction.
- Record rejection reason and reviewer details.

Use atomic PostgreSQL functions/RPC with permission checks and concurrency protection.

Prevent duplicate approvals and self-approval.

Only Admin can review requests.

## 11. Daily Cash Closing

Create a dedicated cash closing module.

Form fields:
- Closing Date.
- Opening Cash Balance.
- Total Cash Income (automatic).
- Cash Expenses (automatic).
- Expected Closing Cash (automatic).
- Actual Cash Available (manual).
- Cash Difference (automatic).
- Notes.

Calculations:

Expected Closing = Opening Cash + Cash Income - Cash Expenses.

Difference = Actual Cash - Expected Closing.

Example:
Opening ₹2,000 + Income ₹8,000 - Expenses ₹1,000 = Expected ₹9,000.
Actual ₹8,800 = Shortage ₹200.

Features:
- Receptionist submits daily closing.
- Submitted closing cannot be edited/deleted by receptionist.
- Admin views all closings.
- Admin approves or flags discrepancies.
- Admin can add review notes.
- Prevent duplicate submissions per receptionist/date unless Admin authorizes correction.
- Carry forward previous approved closing balance where applicable.
- Support controlled opening balance adjustments.

Use only eligible, non-deleted cash transactions. Cash closing must not create duplicate income or expense records.

## 12. Financial Reports

Admin-only reporting module.

### Daily
Income, expenses, profit, transaction counts and payment breakdown.

### Weekly
Daily income, expenses and profit.

### Monthly
Totals, service-wise income, category-wise expenses and trends.

### Yearly
Monthly breakdown and annual totals.

### Custom
Filters by date, type, category, payment method and receptionist.

Support charts and tables.

Exclude soft-deleted records. Use accurate database aggregation and Asia/Kolkata date boundaries.

## 13. Receptionist Management

Admin can:
- Create multiple receptionists.
- Activate/deactivate accounts.
- View individual details.
- View individual income/expenses.
- View transaction history.
- View cash closing history.
- Filter by receptionist.

Receptionists can access only their own information.

## 14. Audit Logs

Create immutable audit logs for:

- Login.
- User creation/deactivation.
- Income/expense creation.
- Transaction edits/deletions.
- Approval requests.
- Approvals/rejections.
- Cash closing.
- Settings changes.

Fields:
- User ID and role.
- Action.
- Entity type and ID.
- Previous values.
- New values.
- Timestamp.

Only Admin can view logs.

Prevent UPDATE/DELETE through database permissions and triggers, including Admin access through the application.

## 15. Settings

Admin-only settings:

- Salon Name.
- Address.
- Phone.
- Email.
- Currency.
- Timezone.
- Opening/Closing Hours.
- Income Categories.
- Expense Categories.
- Profile and Password Settings.

Defaults: INR and Asia/Kolkata.

## 16. Export and Backup

Admin-only exports:

- Daily/Weekly/Monthly/Yearly Reports.
- Custom Reports.
- Income and Expense Transactions.
- Receptionist-wise Reports.
- Cash Closing Reports.

Formats:
- CSV.
- Excel XLSX.
- PDF.

Include salon details, date range, totals and INR formatting.

Use Supabase-supported database backup and recovery facilities. Document backup frequency, recovery and restoration. CSV exports are not database backups.

## 17. Database Architecture

Create migrations with proper foreign keys, indexes, constraints and RLS.

Required tables:

1. profiles
2. transactions
3. categories
4. approval_requests
5. cash_closings
6. audit_logs
7. salon_settings

Add supporting tables for cash opening balances, notifications or corrections if needed.

Important columns:

**profiles:** id, full_name, email, role, is_active, created_at.

**transactions:** id, transaction_number, transaction_type, category_id, customer_name, customer_phone, description, amount, payment_method, transaction_date, notes, receipt_path, created_by, created_at, updated_at, updated_by, is_deleted, deleted_by, deleted_at.

**categories:** id, name, category_type, is_active, created_at, created_by.

**approval_requests:** id, transaction_id, request_type, requested_by, original_data JSONB, requested_data JSONB, reason, status, reviewed_by, reviewed_at, rejection_reason, created_at.

**cash_closings:** id, receptionist_id, closing_date, opening_cash_balance, total_cash_income, total_cash_expenses, expected_closing_cash, actual_cash_available, cash_difference, closing_notes, status, reviewed_by, reviewed_at, admin_notes, created_at.

**audit_logs:** id, user_id, action, entity_type, entity_id, old_values JSONB, new_values JSONB, created_at.

**salon_settings:** id, salon_name, address, phone, email, currency, timezone, opening_time, closing_time, updated_at, updated_by.

Use UUIDs, NUMERIC for money, valid constraints and suitable indexes.

## 18. Supabase Security

Enable RLS on all user-accessible tables.

Enforce:

- Admin reads all transactions.
- Receptionist reads only own transactions.
- Receptionist inserts only under own authenticated ID.
- Receptionist cannot UPDATE or DELETE transactions.
- Only Admin can modify/soft-delete transactions.
- Receptionist creates requests only for own records.
- Receptionist reads own requests.
- Only Admin reviews requests.
- Receptionist cannot change role.
- Audit logs are immutable.
- Only Admin accesses financial reports.
- Disabled users cannot perform operations.
- Receptionist accesses only own cash closing.
- Receptionist cannot modify submitted closing.
- Only Admin reviews cash closing.

Use auth.uid(), secure role-check functions, fixed search_path for SECURITY DEFINER functions, explicit authorization and atomic transactions.

Prevent RLS recursion, privilege escalation, unrestricted RPC access and insecure Storage access.

Never expose service_role keys in the browser.

## 19. Project Architecture

Organize code into:

src/
- components/
- pages/
- hooks/
- services/
- lib/
- types/
- schemas/
- utils/
- routes/

supabase/
- migrations/
- functions/

Use reusable components and TypeScript types. Keep database queries in service modules.

Create protected routing and proper loading/error/empty states.

## 20. Vercel Deployment

Create:
- README.md.
- .env.example.
- Supabase migrations.
- Edge Functions.
- Vercel configuration if required.
- Deployment documentation.

Frontend variables:

VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

Keep service role credentials only in secure backend secrets.

Deployment:
1. Create Supabase project.
2. Run migrations.
3. Configure RLS.
4. Configure Storage.
5. Deploy Edge Functions.
6. Create initial Admin securely.
7. Push to GitHub.
8. Connect Vercel.
9. Configure environment variables.
10. Deploy and test.

Ensure React Router SPA fallback works.

## 21. Mandatory Testing

Verify:

1. Admin login and full access.
2. Receptionist login and restricted access.
3. Admin creates receptionist.
4. Receptionist creates income.
5. Receptionist creates expense.
6. Direct API edit is denied.
7. Direct API deletion is denied.
8. Edit request works.
9. Delete request works.
10. Admin approval works.
11. Admin rejection works.
12. Pending/rejected requests preserve original records.
13. Duplicate approval is prevented.
14. Cash calculations are correct.
15. Shortage/excess detection works.
16. Duplicate closing prevention works.
17. Reports calculate correctly.
18. Soft-deleted records are excluded.
19. Receptionist data isolation works.
20. Audit logs cannot be modified.
21. Disabled accounts are blocked.
22. Storage permissions work.
23. Export functions work.
24. Mobile responsiveness works.
25. Production build succeeds.

Test frontend, database policies and direct API access independently.

## 22. Development Execution

Build in this order:

1. Vite project and UI foundation.
2. Supabase database and RLS.
3. Authentication and roles.
4. Receptionist management.
5. Income and expenses.
6. Transaction management.
7. Approval workflow.
8. Cash closing.
9. Dashboard and reports.
10. Audit logs and settings.
11. Export and backup documentation.
12. Security testing.
13. Vercel deployment.

After each phase:
- Verify functionality.
- Fix errors.
- Update development checklist.
- Explain completed work.
- List configuration still needed.

Inspect existing project files before modifying anything.

Do not build dummy UI, hardcoded financial data or fake functionality.

Do not skip requirements or replace complex features with placeholders.

Do not claim a feature is complete until it has been tested.

## FINAL OBJECTIVE

Deliver a secure, fully functional Salon ERP.

Admin must control all salon financial operations, users, approvals and reports.

Receptionists must have a simple income/expense entry interface but must never directly edit or delete submitted records.

All data, reports, approvals, cash closings and audit logs must use the actual Supabase database.

The application must be production-ready for Vercel deployment.