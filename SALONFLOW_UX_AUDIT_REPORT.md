# SalonFlow ERP – Complete UX Audit & Responsive Design Inspection Report

**Prepared by:** Senior UI/UX Designer, UX Researcher & Responsive Web Design Audit  
**Workspace:** `d:\Exawaves Project\Salon ERP`  
**Audit Scope:** Full static code, layout, styling, navigation, form, table, chart, accessibility, and UX performance inspection across all **22** application pages (21 active routes + 1 unrouted legacy page), shared layouts, dialogs, and UI primitives.  
**Execution Rule Compliance:** **Read-only audit.** Zero application source files, styles, routes, tests, or SQL migrations were modified.

---

## Executive Overview & Methodology

- **Design System Inspected:** React 18 + Vite + Tailwind CSS (`tailwind.config.ts`, `src/index.css`) + Radix UI primitives (`src/components/ui/*`), styled around **Lovely Salon** (Shining Gold & Warm Ivory/White palette) powered by **Exawaves**.
- **Target Breakpoints Evaluated:**
  - **Mobile:** `320px`, `360px`, `375px`, `390px`, `414px`, `430px` (`< sm: 640px`)
  - **Tablet:** `600px` (`< sm`), `768px` (`md`), `820px` (`md`), `1024px` (`lg`, where fixed `256px` sidebar activates)
  - **Desktop:** `1280px` (`xl`), `1366px` (`xl`), `1440px` (`xl`), `1600px` (`2xl`), `1920px` (`2xl`)
- **Browser Runtime Verification Note:** No live Chromium/Playwright test runner is installed in `package.json` (`vitest` runs in `jsdom`, which does not compute CSS layout or viewport geometry), and authenticated routes require live Supabase credentials. Per strict audit rules, live viewport testing across all 15 sizes is marked **`NOT TESTED`** in Section 12, while every layout, overflow, interaction, and accessibility finding below is verified directly from source classes, component markup, and state logic.

---

## Issue Findings (Sections A–I)

### A. Critical Usability Issues

#### UX-A01 — Background Auth Token Refresh Unmounts Active Page and Destroys Unsaved Form State
- **Page / Module:** Authentication & Routing Shell (`AuthProvider` / `ProtectedRoute`)
- **Exact Location:** `src/hooks/useAuth.tsx:42, 130-134`; `src/routes/ProtectedRoute.tsx:19-21`
- **Current Behavior:** `onAuthStateChange` triggers `loadUserContext(nextSession, false)` on `TOKEN_REFRESHED` and `USER_UPDATED`, which sets `loading = true` (`useAuth.tsx:42`). While `loading` is `true`, `ProtectedRoute` unmounts `<Outlet />` and renders `<FullPageLoader />`.
- **Why It Is a UX Problem:** When a receptionist or admin is mid-bill (`AddIncomePage`), closing cash (`CashClosingPage`), or editing settings, a background Supabase JWT refresh unmounts the page and wipes unsaved inputs, open modals, and scroll position.
- **Recommended Improvement:** Differentiate initial bootstrap loading from background session/profile revalidation; keep `<Outlet />` mounted during `TOKEN_REFRESHED` and `USER_UPDATED`.
- **Device Affected:** All
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Add a separate `initializing` boolean (or skip `setLoading(true)` when `profile` already matches `nextSession.user.id`) inside `useAuth.tsx`, reserving full-screen replacement only for initial boot or user switch.

#### UX-A02 — Cash Closing Submit Remains Enabled with Zero/Stale Totals When Preview Fails
- **Page / Module:** Receptionist Daily Cash Closing (`CashClosingPage`)
- **Exact Location:** `src/pages/receptionist/CashClosingPage.tsx:71-72, 102-111, 276`
- **Current Behavior:** If `getCashClosingPreview()` throws an error, `preview` remains `null` (or retains the previous date's preview), `cashIncome`/`cashExpenses` default to `0`, `isLocked` becomes `false`, and the Submit button stays enabled.
- **Why It Is a UX Problem:** Receptionists can submit an inaccurate cash closing against stale or zeroed cash-in/cash-out figures after a transient network error, creating false cash variances or rejected submissions.
- **Recommended Improvement:** Track a `previewError` state, block submission whenever preview failed or is missing for the selected date, and show an explicit error banner with a `Retry Preview` button.
- **Device Affected:** All
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Clear `preview` and set `previewError` at the start of `loadPreview`, render an error card inside the Automatic Cash Summary panel with retry, and include `|| !preview || Boolean(previewError)` in the Submit button's `disabled` condition.

#### UX-A03 — Double-Submit Race Condition During Coupon Validation on Billing Form
- **Page / Module:** Add Income / Billing (`AddIncomePage`)
- **Exact Location:** `src/pages/AddIncomePage.tsx:290-323, 717`
- **Current Behavior:** When a coupon code is typed without pressing `Apply`, `onSubmit` awaits `validateDiscountCoupon(...)` (`lines 290-308`) **before** calling `setSubmitting(true)` (`line 323`), and the Save button (`disabled={submitting || loadingCats}`) does not check `validatingCoupon`.
- **Why It Is a UX Problem:** Double-tapping or rapidly clicking Save on a slow mobile connection can fire concurrent submissions or duplicate validation requests before the button disables.
- **Recommended Improvement:** Lock the submit handler immediately upon entry (`setSubmitting(true)` at the top of `onSubmit` or disable during `validatingCoupon`), reusing a `try/finally` block.
- **Device Affected:** All (especially Mobile touchscreens)
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Disable Save when `submitting || loadingCats || validatingCoupon`, and move `setSubmitting(true)` before `await validateDiscountCoupon(...)` with `finally { setSubmitting(false) }`.

#### UX-A04 — Dashboards & Financial Reports Hang on Infinite Loading Spinner After Fetch Errors
- **Page / Module:** Admin Dashboard, Receptionist Dashboard, Financial Reports
- **Exact Location:** `src/pages/admin/AdminDashboardPage.tsx:70, 81-84, 157-158`; `src/pages/receptionist/ReceptionistDashboardPage.tsx:49-50, 60-62`; `src/pages/admin/FinancialReportsPage.tsx:129-130, 326-327`
- **Current Behavior:** All three pages render `if (loading || !data)` (`!report`) with `<LoadingState />`. When the initial API fetch fails, `catch` triggers a transient toast while `data`/`report` stays `null`, leaving the spinner spinning forever.
- **Why It Is a UX Problem:** Once the 4-second toast disappears, the user sees an endless spinner with no explanation and no way to retry other than a hard browser reload.
- **Recommended Improvement:** Store explicit `loadError` state and replace `<LoadingState />` with an actionable Error State card + `Retry` button whenever loading finishes without data.
- **Device Affected:** All
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Track `const [loadError, setLoadError] = useState<string | null>(null)` following the pattern already used in `SettingsPage.tsx:71, 328-340`, rendering `<EmptyState>` with a `<Button onClick={reload}>Retry</Button>`.

#### UX-A05 — Employee Portal Masks API Failures as "Employee Profile Not Linked"
- **Page / Module:** Employee Portal (`StaffPortalDashboardPage`)
- **Exact Location:** `src/pages/staff/StaffPortalDashboardPage.tsx:95-98, 255-263`
- **Current Behavior:** When `getMyStaffPortalSummary()` fails due to offline/network/RPC issues, `summary` stays `null` and the page renders `"Employee profile not linked — Contact your Salon Admin..."`.
- **Why It Is a UX Problem:** Stylists and receptionists arriving at work to Clock In are falsely told their account is unlinked when the real issue is temporary connectivity, and they have no Retry button.
- **Recommended Improvement:** Separate `error` state from a genuinely unlinked profile (`summary === null` without error), showing `"Unable to load portal"` + a prominent `Retry` button (and `Refresh GPS`).
- **Device Affected:** All (highest impact on Mobile when staff arrive to Clock In)
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Add `loadError` state in `loadPortal` and render a dedicated error state with `onClick={loadPortal}` before checking `if (!summary)`.

#### UX-A06 — Data Tables Falsely Render "No Records Found" Empty States on API Errors
- **Page / Module:** Transactions, Customers, Coupons, Approvals, Admin Cash Closings, Audit Logs, My Requests, Cash Closing History
- **Exact Location:** `TransactionsPage.tsx:123-126, 440-446`; `CustomersPage.tsx:88`; `DiscountCouponsPage.tsx:79-80, 423`; `ApprovalsPage.tsx:61`; `AdminCashClosingsPage.tsx:68-83`; `AuditLogsPage.tsx`; `MyRequestsPage.tsx:21-22, 43-47`; `CashClosingPage.tsx:85, 358-361`
- **Current Behavior:** On request failure, these views show a brief toast and fall through to `list.length === 0` -> `<EmptyState title="No ... found" />`.
- **Why It Is a UX Problem:** Users mistake failed network loads for empty salon records (e.g., thinking all transactions or requests disappeared) and lack an in-page retry action.
- **Recommended Improvement:** Distinguish `loadError` from empty datasets across all data lists and include a `Retry` button inside the error view.
- **Device Affected:** All
- **Severity:** Critical
- **Priority:** P0 – Immediate
- **Suggested Implementation Approach:** Standardize a shared `{ items, loading, error, retry }` fetch state or reusable `ErrorState` component across all service-backed list pages.

---

### B. Responsive Design Issues

#### UX-B01 — Mobile Sticky Header Crowds Elements and Truncates Page Titles (`320px–375px`)
- **Page / Module:** Global Authenticated Shell (`AppLayout`)
- **Exact Location:** `src/components/layout/AppLayout.tsx:277-322`
- **Current Behavior:** At `<640px`, the `64px` sticky header places the menu button (`36px`), `LovelySalonLogo size="sm"` (`36px`), `<h1>` title, Admin pending-approvals badge (`~46px`), and `INR (₹)` pill (`~54px`) in one row. At `320px–375px`, fixed items + gaps consume `~220–240px`, shrinking `<h1>` to `~80–135px` (`truncate`).
- **Why It Is a UX Problem:** Page titles like `"Daily Staff Salary"`, `"Approval Requests"`, and `"Financial Reports"` cut off to 1 short word, weakening orientation on compact phones.
- **Recommended Improvement:** Remove the duplicate `INR (₹)` pill and mobile brand icon from the crowded `<640px` top bar (the brand logo already sits at the top of the mobile drawer), giving full horizontal space to the title + menu + urgent approvals bell.
- **Device Affected:** Mobile (`320px–430px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Hide `LovelySalonLogo` or `INR (₹)` below `sm:` in `AppLayout.tsx:287, 306`, keeping only hamburger menu, readable `<h1>` title, and conditional notification bell icon.

#### UX-B02 — Mobile Navigation Drawer Overlaps Close Button and Lacks Focus Trap / Escape Key
- **Page / Module:** Global Authenticated Shell (`AppLayout`)
- **Exact Location:** `src/components/layout/AppLayout.tsx:150-157, 254-273`
- **Current Behavior:** The mobile sidebar uses `w-72 max-w-[85vw]` (`272px` at `320px`), with an absolute close `X` button (`right-3 top-3.5`, `32×32px`) overlapping a header reserving only `pr-6` (`24px`). Furthermore, it renders a plain `<div>` without focus trapping, `Escape` handling, or body scroll lock.
- **Why It Is a UX Problem:** Close icon touches the header area on small phones, background page scrolls under the drawer, and keyboard users Tab behind the overlay.
- **Recommended Improvement:** Render the mobile drawer inside a proper modal/sheet primitive (or Radix `Dialog` styled as left drawer) with `Escape` support, focus management, body scroll lock, and `pr-12` clearance.
- **Device Affected:** Mobile, Tablet (`320px–1023px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Replace the manual backdrop/div drawer (`lines 254-272`) with Radix Dialog/Sheet or add focus trap, `keydown` Escape listener, `document.body.style.overflow = 'hidden'`, and `pr-12` on the drawer brand row.

#### UX-B03 — Financial Reports Lacks Mobile Cards on All 5 Tables and Overflows FY Selector (`320px`)
- **Page / Module:** Admin Financial Reports (`FinancialReportsPage`)
- **Exact Location:** `src/pages/admin/FinancialReportsPage.tsx:207-223, 421, 467, 499, 531, 569`
- **Current Behavior:** None of the 5 data tables (`Quarterly Breakdown`, `Service-wise Income`, `Category-wise Expenses`, `Payment Method Breakdown`, `Staff / Receptionist Summary`) have mobile card views (`md:hidden`). Additionally, the Financial Year selector wrapper lacks `flex-wrap`, and `w-[240px]` + `whitespace-nowrap` label `"Select FY (Apr–Mar):"` exceeds `320px`.
- **Why It Is a UX Problem:** Causes outer overflow in the FY bar on `320px` phones and forces repeated horizontal swiping across 5 separate tables to read financial totals.
- **Recommended Improvement:** Add `flex-wrap` and `w-full sm:w-[240px]` to the FY selector, and build stacked `md:hidden` summary cards for each breakdown section.
- **Device Affected:** Mobile, Tablet (`320px–767px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Update `line 207` to `flex flex-wrap items-center gap-2` and `SelectTrigger` to `w-full sm:w-[240px]`; render `md:hidden` card lists matching the existing `CustomersPage`/`TransactionsPage` pattern.

#### UX-B04 — Staff Profile (3 Tables) & Salary History Lack Mobile Card Conversions
- **Page / Module:** Staff Profile (`StaffProfilePage`) & Daily Staff Salary (`DailyStaffSalaryPage`)
- **Exact Location:** `src/pages/admin/StaffProfilePage.tsx:254-308, 353-394, 410-471`; `src/pages/admin/DailyStaffSalaryPage.tsx:812-874`
- **Current Behavior:** All 3 tables inside `StaffProfilePage` (`Date-wise Performance` 7 cols, `Customer-wise Service History` 6 cols, `Daily Salary & Payment History` 7 cols) and the `Previous Salary History` tab table in `DailyStaffSalaryPage` (7 cols) render `<Table>` directly with no mobile card view.
- **Why It Is a UX Problem:** Narrow phones (`320px–430px`) show only 1–2 columns at a time inside cramped inner horizontal scroll containers, making pay verification and attribution review tedious.
- **Recommended Improvement:** Add responsive `md:hidden` stacked cards for each of the 4 tables while retaining desktop `hidden md:block` tables.
- **Device Affected:** Mobile (`320px–767px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Extract concise mobile summary card renderers showing date/customer/employee title, status badge, key metrics, and payment details vertically.

#### UX-B05 — Discount Coupons Table & Customer Modal History Have No Mobile Card Views
- **Page / Module:** Discount Coupons (`DiscountCouponsPage`) & Customers Detail Modal (`CustomersPage`)
- **Exact Location:** `src/pages/admin/DiscountCouponsPage.tsx:429-531`; `src/pages/admin/CustomersPage.tsx:392-423`
- **Current Behavior:** `DiscountCouponsPage` uses a raw HTML `<table className="w-full text-sm">` with 7 columns (`Code`, `Rule`, `Min Bill`, `Usage`, `Validity`, `Status`, `Actions`) and zero mobile layout. `CustomersPage` converts its main table to mobile cards, but renders a 7-column `<Table>` inside its `Customer Detail` dialog.
- **Why It Is a UX Problem:** On `320px–430px`, coupon actions (`Copy`, `Toggle`, `Delete`) and customer visit history inside the modal are pushed off-screen horizontally.
- **Recommended Improvement:** Add `md:hidden` coupon cards with prominent Code/Badge/Toggle/Delete controls, and convert modal Visit History to stacked cards below `md:`.
- **Device Affected:** Mobile (`320px–767px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Align `DiscountCouponsPage` with the repo's `<Table>` primitive for desktop (`hidden md:block`) and add `md:hidden` cards for both pages.

#### UX-B06 — Modal Viewport Clipping (`vh` vs `dvh`), Non-Scrollable `AlertDialog`, and Cramped `320px` Dialog Grids
- **Page / Module:** Transaction Modals, Staff Form Modal, Staff Login Modal, Dialog & AlertDialog Primitives
- **Exact Location:** `src/components/transactions/TransactionActionModals.tsx:107, 120, 193, 408, 775`; `src/components/ui/alert-dialog.tsx:31`; `src/components/staff/StaffFormDialog.tsx:261`; `src/pages/admin/StaffManagementPage.tsx:619`; `src/pages/admin/StaffProfilePage.tsx:480`
- **Current Behavior:**
  1. `AdminEditTransactionDialog`, `ReceptionistEditRequestDialog`, `StaffFormDialog`, and salary history dialogs override `DialogContent`'s `max-h-[90dvh]` with `max-h-[90vh]` or `max-h-[85vh]`.
  2. `AlertDialogContent` (`alert-dialog.tsx:31`) lacks `max-h-[90dvh] overflow-y-auto` altogether (`AdminSoftDeleteDialog` and `Confirm Bulk Pay`).
  3. `ViewTransactionDialog` uses `grid-cols-2` (`line 120`, squeezing fields into `~126px` columns at `320px`), `DialogTitle` lacks `flex-wrap pr-6` (`line 107`, colliding with the `X` close icon), and staff rows (`line 193`) use `flex items-center justify-between` without `flex-wrap`.
- **Why It Is a UX Problem:** Mobile browser address bars (`100vh > 100dvh`) and soft keyboards clip modal footer buttons off-screen, and `320px` grids truncate or overlap text.
- **Recommended Improvement:** Standardize all modals to `max-h-[90dvh] overflow-y-auto`, use `grid-cols-1 sm:grid-cols-2`, and add `flex-wrap gap-2 pr-8` where needed.
- **Device Affected:** Mobile (`320px–430px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Add `max-h-[90dvh] overflow-y-auto` to `alert-dialog.tsx:31`, remove redundant `vh` overrides on modal callers, and change `TransactionActionModals.tsx:120` to `grid-cols-1 sm:grid-cols-2` with `flex-wrap`.

#### UX-B07 — Non-Wrapping `<TabsList>` Causes Horizontal Tab Clipping on `320px–375px`
- **Page / Module:** Approval Requests, Daily Staff Salary, Shared Tabs Primitive
- **Exact Location:** `src/pages/admin/ApprovalsPage.tsx:197`; `src/pages/admin/DailyStaffSalaryPage.tsx:349`; `src/components/ui/tabs.tsx:14`
- **Current Behavior:** Unlike `SettingsPage` and `StaffProfilePage` (`flex-wrap h-auto`), `ApprovalsPage` (`Pending (N)`, `Approved (N)`, `Rejected (N)`) and `DailyStaffSalaryPage` (`Selected Date (...)`, `Previous Salary History`) render inside `TabsList` (`h-10 overflow-x-auto`) without wrapping or scroll affordance.
- **Why It Is a UX Problem:** On `320px`–`375px` screens, rightmost tabs clip past the edge with no scrollbar/shadow cue indicating more tabs exist.
- **Recommended Improvement:** Allow wrapping (`flex-wrap h-auto gap-1 w-full sm:w-fit`) on tab lists with long labels or multiple counters.
- **Device Affected:** Mobile (`320px–430px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add `flex-wrap h-auto gap-1 w-full sm:w-fit` classes to `TabsList` in `ApprovalsPage.tsx:197` and `DailyStaffSalaryPage.tsx:349` (with `flex-1 sm:flex-none` triggers).

#### UX-B08 — `BillShareButtons` Thermal Paper Switcher Crowds `PDF Bill` on `320px` Modals
- **Page / Module:** Bill Generated Modal / View Transaction Modal (`BillShareButtons`)
- **Exact Location:** `src/components/transactions/BillShareButtons.tsx:99-128`
- **Current Behavior:** Inside the `320px` Bill Generated modal (`~236px` inner emerald container), the `80mm | 58mm` segmented group sits beside `PDF Bill (80mm)` (`whitespace-nowrap`), making the row extremely tight.
- **Why It Is a UX Problem:** Can slightly squeeze or cause edge clipping on `320px` screens while offering sub-32px pill buttons.
- **Recommended Improvement:** Allow the paper-size pill row and `PDF Bill` button to wrap cleanly (`flex-wrap`) or stack cleanly inside the mobile grid on narrow screens.
- **Device Affected:** Mobile (`320px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add `flex-wrap` to the container at `BillShareButtons.tsx:101` and `min-w-0` on the PDF button.

#### UX-B09 — Staff Portal Uses Cramped `3-Column` Grid at `320px` & Omits Fields in Mobile History Cards
- **Page / Module:** Employee Portal (`StaffPortalDashboardPage`)
- **Exact Location:** `src/pages/staff/StaffPortalDashboardPage.tsx:374-397, 593-638`
- **Current Behavior:** Today's `Clock In / Clock Out / Worked` box uses `grid-cols-3 gap-2.5` (`~75px`/col at `320px`), and mobile history cards omit `attendance_status` (`PRESENT`/`HALF_DAY`) and `worked_minutes` shown in the desktop table.
- **Why It Is a UX Problem:** Staff checking their portal on mobile phones cannot verify whether a workday qualified as `Full Day` vs `Half Day` or see their exact worked hours.
- **Recommended Improvement:** Switch timestamps grid to `grid-cols-1 sm:grid-cols-3` (or compact stack) and include `Attendance` badge + `Worked` duration inside mobile history cards.
- **Device Affected:** Mobile (`320px–767px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Render attendance status badge alongside pay badge and add `Worked: {formatWorkedMinutes(row.worked_minutes)}` in the mobile card loop (`lines 593-638`).

#### UX-B10 — Wide Desktop Tables Overflow Horizontally on `md` (`768px`) and `lg` (`1024px`) Viewports
- **Page / Module:** Staff Directory, Staff Performance, Transactions, Admin Cash Closings
- **Exact Location:** `StaffManagementPage.tsx:390, 457-506`; `StaffPerformancePage.tsx:322-416`; `TransactionsPage.tsx:553-712`; `AdminCashClosingsPage.tsx:242-458`
- **Current Behavior:** At `1024px` (`lg`), the fixed `256px` sidebar (`AppLayout.tsx:250`) leaves `~712px` content width—where `StaffManagementPage` (7 cols + 6 buttons), `StaffPerformancePage` (10 cols), `TransactionsPage` (10 cols at `md:` `768px`), and `AdminCashClosingsPage` (10 cols at `md:` `768px`) all force horizontal table scrolling. Meanwhile, mobile cards on `AdminCashClosingsPage` omit `Opening`, `Cash In`, `Cash Out`, and `Admin Notes`, and `StaffPerformancePage` cards omit `Today`, `This Week`, `This Month`, and `Cust/Day`.
- **Why It Is a UX Problem:** Tablet (`768px–1024px`) and smaller laptop users hit unexpected horizontal scrollbars in tables, while mobile card users lose financial/performance fields visible on desktop.
- **Recommended Improvement:** Use responsive card views (`xl:hidden`) on 10-column tables (`StaffPerformancePage`, `AdminCashClosingsPage`, `TransactionsPage`) or group table actions into a compact `More` menu on `StaffManagementPage`; enrich mobile cards with missing detail fields/collapsible expanders.
- **Device Affected:** Tablet (`768px–1024px`), Mobile (`320px–767px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Consolidate the 6 action buttons in `StaffManagementPage` into primary `Profile` + `DropdownMenu` actions, move 9–10 column tables to `xl:block` / `xl:hidden` (or merge redundant date columns), and sync mobile card fields with desktop.

#### UX-B11 — `14px` Inputs Trigger iOS Safari Auto-Zoom & Select Dropdowns Ignore Viewport Height
- **Page / Module:** Global Input & Select UI Primitives (`Input`, `Textarea`, `Select`)
- **Exact Location:** `src/components/ui/input.tsx:20`; `src/components/ui/textarea.tsx:9`; `src/components/ui/select.tsx:17, 38`
- **Current Behavior:** Form inputs and select triggers use `text-sm` (`14px`), and `SelectContent` hardcodes `max-h-80` (`320px`) instead of Radix's available-height CSS variable.
- **Why It Is a UX Problem:** Focusing any form field on iOS Safari (`320px–430px`) zooms the viewport inward, forcing users to pan horizontally; tall selects can extend off-screen on landscape phones.
- **Recommended Improvement:** Use `text-base sm:text-sm` (`16px` on mobile, `14px` on desktop) on inputs/selects/textareas and `max-h-[var(--radix-select-content-available-height)]` on `SelectContent`.
- **Device Affected:** Mobile (`320px–430px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Update `input.tsx`, `textarea.tsx`, and `select.tsx` typography classes to `text-base sm:text-sm` and `SelectContent` height to `max-h-[min(20rem,var(--radix-select-content-available-height))]`.

#### UX-B12 — Non-Wrapping `flex justify-between` Headers & Banners Squeeze Content at `320px`
- **Page / Module:** Receptionist Dashboard, Add Expense Success Banner, About Page
- **Exact Location:** `src/pages/receptionist/ReceptionistDashboardPage.tsx:143, 205, 311`; `src/pages/AddExpensePage.tsx:111-126`; `src/pages/AboutPage.tsx:228-241`
- **Current Behavior:** Card headers (`flex flex-row items-center justify-between gap-4`), the Expense saved banner (`flex items-center gap-2.5` beside `Dismiss`), and the Exawaves card header (`<div className="flex items-center gap-3">` without `min-w-0` next to `shrink-0` Badge) do not wrap on `<375px`.
- **Why It Is a UX Problem:** Squeezes titles/descriptions into tiny 2–3 word vertical columns on `320px–360px` phones.
- **Recommended Improvement:** Add `flex-wrap` and `min-w-0` so action buttons/badges drop neatly to a second line on narrow screens.
- **Device Affected:** Mobile (`320px–375px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Replace `flex-row items-center` with `flex-col sm:flex-row sm:items-center` or `flex-wrap items-center gap-3` plus `min-w-0`.

#### UX-B13 — Side-by-Side Snapshots & `whitespace-nowrap` Modal Diff Table Cramp Narrow Screens
- **Page / Module:** Approvals Page & Audit Logs Detail Modal
- **Exact Location:** `src/pages/admin/ApprovalsPage.tsx:121-184`; `src/pages/admin/AuditLogsPage.tsx:742-820`
- **Current Behavior:** `ApprovalsPage` renders `grid-cols-2` inside snapshot cards (`truncate` on `description` & `service_name`), while `AuditLogsPage` renders a 3-column `<Table>` (`Field`, `Before`, `After`) inside `max-w-2xl` modal with `whitespace-nowrap` on `Field`.
- **Why It Is a UX Problem:** Long descriptions cut off silently with ellipses in Approvals, and `Field` column width steals room from `Before`/`After` diff values on `320px–480px` phones.
- **Recommended Improvement:** Use `grid-cols-1 sm:grid-cols-2` without truncation on key text in Approvals, and allow wrapping or stacked field-diff cards on mobile inside the Audit Log inspector modal.
- **Device Affected:** Mobile, Tablet (`320px–639px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Replace `truncate` with `break-words` in `ApprovalsPage.tsx:152,164`, and render `md:hidden` stacked field-diff cards in `AuditLogsPage.tsx:742+`.

#### UX-B14 — 2-Column Mobile `StatCard` Grids Clip Metric Labels at `320px`
- **Page / Module:** Staff Management, Staff Profile, Shared `StatCard`
- **Exact Location:** `src/pages/admin/StaffManagementPage.tsx:308`; `src/pages/admin/StaffProfilePage.tsx:201`; `src/components/common/StatCard.tsx:41-51`
- **Current Behavior:** `grid-cols-2` places 2 `StatCard`s side-by-side (`~132px` each on `320px`) alongside a `40×40px` icon container and `truncate` classes on title and subtitle.
- **Why It Is a UX Problem:** Titles such as `"Today Customers / Services"` truncate immediately at `320px–360px`.
- **Recommended Improvement:** Adjust icon box visibility/size on tight 2-col grids (`hidden sm:block` or `h-8 w-8`) or stack `grid-cols-1 min-[380px]:grid-cols-2`.
- **Device Affected:** Mobile (`320px–360px`)
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Allow title text wrapping (`line-clamp-2` instead of `truncate`) or tighten padding (`p-3 sm:p-4`) in `StatCard.tsx:41-51`.

---

### C. Navigation Issues

#### UX-C01 — Flat 15-Item Admin Sidebar Clutters Navigation and Scrolls Below Fold on Laptops
- **Page / Module:** Admin Navigation Sidebar (`AppLayout`)
- **Exact Location:** `src/components/layout/AppLayout.tsx:43-58, 70-72, 160`
- **Current Behavior:** `ADMIN_NAV` renders 14 ungrouped links + `About` (15 items total). On `1280×720` and `1366×768` laptop viewports, the bottom links (`Daily Staff Salary`, `Audit Logs`, `Settings`, `About`) overflow below the sidebar fold inside an internal scroll box.
- **Why It Is a UX Problem:** Admins must scan 15 flat items and scroll the sidebar separately to reach Settings, Audit Logs, or Salary Payouts.
- **Recommended Improvement:** Organize `ADMIN_NAV` into clear collapsible/titled sections (`Overview & Billing`, `Finance & Controls`, `Team & Payroll`, `System`) with compact spacing (`py-1.5` or grouped headers).
- **Device Affected:** Desktop (`1280px–1366px` laptops), All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add group metadata (`group: 'Billing' | 'Finance' | 'Team' | 'System'`) to `ADMIN_NAV` items and render compact muted section labels in `SidebarContent`.

#### UX-C02 — Multiple `<AppLayout>` Route Wrappers Remount Shell and Reset Realtime Subscriptions
- **Page / Module:** App Router (`App.tsx`)
- **Exact Location:** `src/App.tsx:41-94`; `src/components/layout/AppLayout.tsx:108-140`
- **Current Behavior:** Five separate `<Route element={<AppLayout />}>` wrappers exist inside distinct `<ProtectedRoute>` branches (`Shared`, `Operational`, `Admin`, `Receptionist`, `Staff`).
- **Why It Is a UX Problem:** Moving from `/admin/dashboard` to `/transactions` or `/about` unmounts and remounts `AppLayout`, closing mobile menu state, tearing down/re-subscribing the Supabase Realtime channel (`admin-pending-approvals-badge`), and re-fetching badge counts unnecessarily.
- **Recommended Improvement:** Wrap authenticated routes with a single top-level `<AppLayout />` inside `ProtectedRoute allowedRoles={['ADMIN','RECEPTIONIST','STAFF']}` and place inner role-specific `<ProtectedRoute>` guards inside it.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Restructure `App.tsx:41-94` to use one persistent parent `<Route element={<AppLayout />}>` under the shared auth guard.

#### UX-C03 — Missing Breadcrumbs, Static Document Title & Generic Back Link on Staff Profile
- **Page / Module:** App Shell Header & Staff Profile (`AppLayout`, `StaffProfilePage`, `index.html`)
- **Exact Location:** `src/components/layout/AppLayout.tsx:88-90, 289-291`; `src/pages/admin/StaffProfilePage.tsx:132-137, 191`; `index.html:6`
- **Current Behavior:**
  1. `document.title` never updates per page (always `"Lovely Salon — SalonFlow ERP by Exawaves"`).
  2. Opening `/admin/staff/:staffId` highlights `Staff Directory` and shows `"Staff Directory"` in the top header instead of `"Staff Profile"`.
  3. `StaffProfilePage` hardcodes `<Link to="/admin/staff">Back to Staff Directory</Link>` even when arrived from `AdminDashboardPage` or `StaffPerformancePage`, and `"Manage Daily Salary"` loses `staffId`/date context.
- **Why It Is a UX Problem:** Browser tabs are indistinguishable when multiple tabs are open, header titles misrepresent deep pages, and navigating back from performance analytics loses the user's previous context.
- **Recommended Improvement:** Set `document.title` per route, support route-aware header labels/breadcrumbs (e.g. `Staff Directory / Profile`), and preserve origin/return context or `?staffId=` query params.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add route metadata lookup (`STAFF_PROFILE`, etc.) for header + `useEffect(() => { document.title = ... })`, and pass `state={{ fromLabel, fromPath }}` on staff profile `<Link>`s.

#### UX-C04 — Unauthenticated Redirects Discard Deep-Link Destination
- **Page / Module:** Auth Routing (`ProtectedRoute`, `LoginPage`)
- **Exact Location:** `src/routes/ProtectedRoute.tsx:23-25, 41-43`; `src/pages/LoginPage.tsx:50`
- **Current Behavior:** `<Navigate to="/login" replace />` drops `location`, and `LoginPage` always navigates to `getDashboardPathForRole(profile.role)`.
- **Why It Is a UX Problem:** Opening a shared URL (e.g. `/admin/approvals` or `/staff/history`) while logged out forces the user back to the dashboard after sign-in and requires manual re-navigation.
- **Recommended Improvement:** Pass `state={{ from: location }}` on redirect and restore safe in-app `from.pathname` after login if allowed for the user's role.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Store `state={{ from: location }}` in `ProtectedRoute.tsx:24` and read `location.state?.from` in `LoginPage.tsx:50` (validating role route compatibility).

#### UX-C05 — Dead Legacy `ReceptionistsPage.tsx` Remains & Receptionist Activity Drill-Down Is Missing
- **Page / Module:** Receptionists Legacy Module & Staff Profile
- **Exact Location:** `src/pages/admin/ReceptionistsPage.tsx` (503 lines); `src/services/receptionistService.ts`; `src/App.tsx:70-72`
- **Current Behavior:** `/admin/receptionists` redirects to `/admin/staff?role=Receptionist`, leaving `ReceptionistsPage.tsx` and 4 of 5 methods in `receptionistService.ts` dead/unrouted. However, `ReceptionistsPage` contained a Receptionist Activity modal (transactions logged + cash closings submitted) that `StaffProfilePage` lacks for Receptionists.
- **Why It Is a UX Problem:** Dead code misleads maintainers, while Receptionist activity history (front-desk billing & cash closings) is harder to inspect per employee now.
- **Recommended Improvement:** Cleanly remove dead `ReceptionistsPage.tsx` (after user approval) and consider surfacing a "Front-Desk Transactions & Cash Closings" tab inside `StaffProfilePage` when viewing a Receptionist.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Audit deletion of `ReceptionistsPage.tsx` and legacy functions in `receptionistService.ts` (keep `listAllStaff`), or migrate the activity summary into `StaffProfilePage`.

#### UX-C06 — Inconsistent Role Terminology & Stale Receipt Size Copy
- **Page / Module:** App Shell & About Page (`AppLayout`, `AboutPage`)
- **Exact Location:** `src/components/layout/AppLayout.tsx:62, 75-76, 225, 318`; `src/pages/AboutPage.tsx:121, 128`
- **Current Behavior:** Role `STAFF` renders simultaneously as `"STAFF"` in the sidebar profile pill, `"Employee"` in the header badge, and `"Staff / Stylist"` on `AboutPage`. Meanwhile, `AboutPage.tsx:121` still states `"A5 PDF receipts"` while `line 34` states `"58mm / 80mm thermal receipt PDFs"`.
- **Why It Is a UX Problem:** Mixed terminology between "Staff", "Stylist", and "Employee" plus contradictory receipt size claims confuse users reading the portal and About documentation.
- **Recommended Improvement:** Map role pills consistently (`Administrator`, `Receptionist`, `Staff / Stylist`) and update `AboutPage.tsx:121` to match thermal PDFs.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Introduce a shared `ROLE_DISPLAY_LABEL` map and fix the stale line in `AboutPage.tsx`.

---

### D. Dashboard Issues

#### UX-D01 — Admin Dashboard Overload (15 StatCards + 8 Charts), Orphan Grid Rows & Ambiguous Date Scope
- **Page / Module:** Admin Dashboard (`AdminDashboardPage`)
- **Exact Location:** `src/pages/admin/AdminDashboardPage.tsx:116-127, 162-251, 453-489`
- **Current Behavior:** Renders 10 KPI cards + 6 financial charts + 5 Staff KPI cards + 2 Staff charts + Top Performers table on one page. Grid `md:grid-cols-3` for 10 cards creates a `3+3+3+1` orphan (`Active Staff`), and `sm:grid-cols-2` for 5 cards creates a `2+2+1` orphan. Furthermore, Today/Month cards (1–6) do not respond to the top date filter while `Total Transactions` and charts do.
- **Why It Is a UX Problem:** On mobile (`<640px`), scrolling past 10 stacked KPI cards pushes every chart way below the fold; on tablets, orphan slots break symmetry; and admins cannot tell at a glance which KPIs follow the selected date preset vs locked Today/Month scopes.
- **Recommended Improvement:** Group Today/Month cards vs Selected-Period KPIs with explicit section headings, switch tablet grids to symmetric layouts (`sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-5` or 4-card rows), and consider collapsible/tabbed sections for Financial vs Team analytics.
- **Device Affected:** Mobile, Tablet, Desktop
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Separate KPI strips with clear sub-headers (`Live Snapshot` vs `Selected Period (${range})`) and tune grid breakpoints so card counts divide cleanly (`2×5` or `2×2 + full`).

#### UX-D02 — Chart X/Y Axis Crowding, Wasted Bar Width & Tight Donut Legends on Mobile/Tablet
- **Page / Module:** Admin Dashboard, Staff Performance, Financial Reports
- **Exact Location:** `AdminDashboardPage.tsx:263-399, 418, 506, 535`; `StaffPerformancePage.tsx:254-303`; `FinancialReportsPage.tsx:384-405`
- **Current Behavior:**
  1. Dashboard (`lines 270, 295, 535`) and Staff Performance (`line 261`) charts lack `interval="preserveStartEnd"` / `minTickGap` on `<XAxis>`, colliding labels over 30–365 day periods or >4 staff.
  2. Horizontal `BarChart`s (`AdminDashboardPage.tsx:330-359`) reserve `margin={{ left: 20 }}` + `YAxis width={110-120}`, consuming ~140px on `320px` cards (`~50%` of width).
  3. Payment Donut (`lines 376-399`) inside `h-72` with 2-line `<Legend />` leaves tight clearance and shows no share percentages.
  4. None of the charts format Y-axis ticks compactly (e.g. `₹1.2L` / `₹50k`), risking clipping for large figures.
- **Why It Is a UX Problem:** Charts become unreadable streaks of overlapping labels or squeezed slivers on `320px–600px` screens.
- **Recommended Improvement:** Add compact INR YAxis formatter, `interval="preserveStartEnd"` + `minTickGap={18}` across all `XAxis`, responsive YAxis label widths/truncation (`width={80}` on mobile), and increase donut chart height (`h-80`) or render custom legend pills below.
- **Device Affected:** Mobile, Tablet (`320px–820px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Create a shared `formatCompactINR` helper for `YAxis tickFormatter`, truncate category/staff names >14 chars on narrow widths, and apply `interval="preserveStartEnd"` uniformly.

#### UX-D03 — Staff Summary Failure Silently Hides Entire Team Performance Section
- **Page / Module:** Admin Dashboard (`AdminDashboardPage`)
- **Exact Location:** `src/pages/admin/AdminDashboardPage.tsx:77, 432`
- **Current Behavior:** `getAdminStaffDashboardSummary(start, end).catch(() => null)` catches errors silently and omits `{staffData && ...}` from the DOM.
- **Why It Is a UX Problem:** If the staff analytics RPC fails while general financial summary succeeds, the admin sees zero indication that Team Performance & Salary data failed to load.
- **Recommended Improvement:** Track `staffLoadError` and display an inline warning card with a `Retry` button where the Staff section belongs.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Store error state in `loadSummary` instead of `.catch(() => null)` and show a compact error banner inside that section.

#### UX-D04 — Dashboard Filter Bar Lacks Mobile Date Labels and Crowds 8 Preset Buttons
- **Page / Module:** Admin Dashboard (`AdminDashboardPage`)
- **Exact Location:** `src/pages/admin/AdminDashboardPage.tsx:116-147`
- **Current Behavior:** Custom date inputs (`lines 135-147`) omit `<Label>`/`aria-label`, and `hidden sm:inline` hides `"to"` on `<640px`, leaving two ambiguous unlabeled date pickers. Meanwhile, 8 `size="sm"` preset buttons wrap into 2–3 rows on `320px–600px`.
- **Why It Is a UX Problem:** Mobile users cannot tell which date field is Start Date vs End Date, and small `32px` buttons invite mis-taps.
- **Recommended Improvement:** Label `From` and `To` explicitly (always visible + `htmlFor`), and convert presets into a clean scrollable chip bar or `<Select>` dropdown on `<640px`.
- **Device Affected:** Mobile, Tablet (`320px–639px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add `<Label htmlFor="dash-start-date">From</Label>` and `<Label htmlFor="dash-end-date">To</Label>`, and render preset pills at `min-h-[36px]` or compact `<Select>` on mobile.

#### UX-D05 — Redundant Double-Plus Symbol (`+`) on Receptionist Quick Action Buttons
- **Page / Module:** Receptionist Dashboard (`ReceptionistDashboardPage`)
- **Exact Location:** `src/pages/receptionist/ReceptionistDashboardPage.tsx:80, 85`
- **Current Behavior:** Primary action buttons render `<Plus className="h-5 w-5" />+ Add Income` and `<Plus className="h-5 w-5" />+ Add Expense`, showing two `+` symbols back-to-back.
- **Why It Is a UX Problem:** Visual typo/redundancy on the two most prominent front-desk buttons.
- **Recommended Improvement:** Remove the literal `+ ` text prefix since the `Plus` icon already renders.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Change button text to `Add Income` / `Add Expense` at lines 80 and 85.

---

### E. Forms and Data-Entry Issues

#### UX-E01 — Missing Mobile Keypads (`type="tel"`, `inputMode="decimal"`) & HTML `min="1"` Validation Mismatch
- **Page / Module:** Add Income, Add Expense, Cash Closing, Edit Modals, Staff Assignment
- **Exact Location:** `AddIncomePage.tsx:431-436, 583-590`; `AddExpensePage.tsx:169-176`; `CashClosingPage.tsx:195-202, 228-236`; `TransactionActionModals.tsx:442, 457, 480, 809, 825`; `StaffAssignmentSection.tsx:197, 244`; `src/schemas/index.ts:31`
- **Current Behavior:** Phone fields (`customer_phone`) use plain `<Input>` without `type="tel"` or `inputMode="tel"`. Currency and split `%` inputs (`type="number"`) lack `inputMode="decimal"`. Moreover, `AddIncomePage` and `AddExpensePage` set `min="1"` in HTML while `incomeSchema`/`expenseSchema` validate `> 0`.
- **Why It Is a UX Problem:** Opens the full alphabetic QWERTY keyboard on phones when receptionists quickly type a customer's mobile number or service price, slowing checkout; HTML `min="1"` also triggers native browser tooltips blocking valid `< ₹1` entries or contradicting custom Zod errors.
- **Recommended Improvement:** Add `type="tel" inputMode="tel"` to all phone inputs and `inputMode="decimal"` to currency/numeric inputs, aligning `min` attributes (`min="0.01"` or handling via Zod).
- **Device Affected:** Mobile (`320px–430px`), Tablet
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Audit and standardize input attributes across all billing/closing forms.

#### UX-E02 — Billing Form Ergonomics: Long Single Card, `placeholder="0"`, Missing Clear, & Rigid Autofill
- **Page / Module:** Add Income (`AddIncomePage`) & Add Expense (`AddExpensePage`)
- **Exact Location:** `src/pages/AddIncomePage.tsx:131-217, 426-730`; `src/pages/AddExpensePage.tsx:111-250`
- **Current Behavior:**
  1. `AddIncomePage` places customer, staff splits, service details, coupon, payment, and notes in one flat card with no section dividers, no "Clear / Reset" action, and no sticky mobile Save bar.
  2. `amount` uses `placeholder="0"` (`AddIncomePage.tsx:588`, `AddExpensePage.tsx:174`), which visually mimics a pre-filled value.
  3. Editing a single digit on a returning phone clears `customer_name` immediately (`clearAutoFilledName`), and `Apply Last Service` skips `service_name`/`description` if non-empty and never carries over prior amount or stylist.
- **Why It Is a UX Problem:** Receptionists entering back-to-back bills must scroll to the bottom on phones, carefully re-verify fields, or manually clear inputs when abandoning an entry.
- **Recommended Improvement:** Divide `AddIncomePage` into subtle 3-step visual sections (`1. Customer`, `2. Service & Staff`, `3. Payment & Discount`), use descriptive empty placeholders (e.g. `"e.g. 1200"`), add a `Reset` button, and keep a sticky bottom Save bar on mobile (`sm:static`).
- **Device Affected:** All (highest impact on Mobile & Receptionist workflows)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add subtle section headers + `Clear Form` secondary button + mobile bottom sticky bar, and refine `Apply Last Service` tooltip/toast feedback when fields are skipped.

#### UX-E03 — Stale Coupon Remains Visually Attached After Bill Amount Drops Below Minimum
- **Page / Module:** Add Income / Discount Coupon Application (`AddIncomePage`)
- **Exact Location:** `src/pages/AddIncomePage.tsx:106-110, 606, 650-652, 313-319`
- **Current Behavior:** If a receptionist applies a coupon requiring a ₹1,000 minimum bill and then lowers Service Amount to ₹500, the coupon stays applied showing a tiny `"Invalid"` badge and `₹0` discount, while Save remains enabled until failing in `onSubmit` via toast.
- **Why It Is a UX Problem:** Confuses receptionists when Net Total reverts to Gross without clearing the coupon pill, only rejecting after clicking Save.
- **Recommended Improvement:** Surface a clear warning + one-tap `"Remove Invalid Coupon"` button right next to the pill or block Submit with an inline coupon message.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Render inline amber warning text beneath the coupon pill whenever `!couponEval.valid` and highlight why (`couponEval.message`).

#### UX-E04 — Staff Attribution Split Burden, Misleading Badge Rounding, & Selectable Duplicates
- **Page / Module:** Staff Assignment Component (`StaffAssignmentSection`)
- **Exact Location:** `src/components/staff/StaffAssignmentSection.tsx:69-116, 149, 155, 197-273`; `src/schemas/index.ts:200, 207`
- **Current Behavior:**
  1. Adding a second stylist auto-splits evenly, but editing any percentage leaves totals unbalanced (no `50/50`, `60/40`, `70/30` presets or `"Balance to 100%"` button).
  2. Badge shows `{totalPct.toFixed(0)}% Allocated` (`line 149`), displaying `"100% Allocated"` on `99.9%` (`33.3 + 66.6`) right above `"must total 100% (currently 99.90%)"`.
  3. Assisting `<Select>` lists already-assigned staff, failing only after selection; clearing `%` snaps to `0` (`Number('')`), and at `<640px` the trash button wraps onto an extra line.
- **Why It Is a UX Problem:** Slows front-desk multi-stylist billing and creates contradictory UI messages (`100% Allocated` badge alongside an error saying `99.90%`).
- **Recommended Improvement:** Show 2 decimals when fractional (`totalPct % 1 === 0 ? ... : totalPct.toFixed(2)`), disable already-selected staff in dropdowns, add quick split preset chips (`50/50`, `70/30`, `Auto-Balance`), and keep delete inline with `%`.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Filter/disable chosen `staff_id` values in `<SelectItem>`, add a small preset bar when `assignments.length === 2`, and refine `NumberFormat` on the allocation badge.

#### UX-E05 — Cash Closing Pre-Fills `0` Balances, Hides Placeholders, & Misplaces Mobile Summary
- **Page / Module:** Receptionist Cash Closing (`CashClosingPage`)
- **Exact Location:** `src/pages/receptionist/CashClosingPage.tsx:44-45, 114-117, 143, 183, 211-236, 276`
- **Current Behavior:** `opening_cash_balance` and `actual_cash_available` initialize to `0` (hiding `"Count cash in drawer"` placeholder and requiring manual deletion of `0`); variance-reason validation (`lines 114-117`) fires only via toast with no inline field error; `closing_date` errors aren't rendered; Submit button is non-full-width; and on `< lg` (`1024px`), `Automatic Cash Summary` renders **below** the Submit button.
- **Why It Is a UX Problem:** Mobile/tablet receptionists click Submit before even seeing the `Automatic Cash Summary` / Variance panel sitting below it, and frequently accidentally type `05000` instead of `5000` when `0` is pre-filled.
- **Recommended Improvement:** Initialize empty cash input as `undefined`/empty string for `actual_cash_available`, display `Automatic Cash Summary` **above** the form on `< lg` (`order-first lg:order-last`), render inline errors for all fields, and make Submit `w-full sm:w-auto`.
- **Device Affected:** Mobile, Tablet (`<1024px`), All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Use `order-2 lg:order-1` on the form and `order-1 lg:order-2` on Automatic Cash Summary, clear default `0` on `actual_cash_available`, and bind Zod/state errors under `opening_adjustment_reason` & `closing_date`.

#### UX-E06 — Transaction Edit Modals Omit Live Net Payable Preview & Inline Validation Errors
- **Page / Module:** Admin Edit & Receptionist Edit Request Modals (`TransactionActionModals`)
- **Exact Location:** `src/components/transactions/TransactionActionModals.tsx:286, 341-344, 366, 485, 712-715, 847`
- **Current Behavior:** Both modals calculate `netAmount` after discount internally but never display the resulting **Final Net Payable** in the form UI. Validation errors on `transaction_date`, `customer_name`, and `notes` are omitted, `discountAmount` errors fire via toast only and snap empty input to `0`, and `ReceptionistEditRequestDialog` formats locked discount as `-{lockedDiscount.toFixed(2)} INR` instead of `formatINR`.
- **Why It Is a UX Problem:** Admins editing discount or gross amount cannot confirm the final net total before hitting `Save Changes`, and users get no field-level guidance on invalid dates or customer names.
- **Recommended Improvement:** Display a compact live summary box (`Gross`, `Discount`, `Final Net`) above modal actions, render inline `<p>` errors on all registered fields, and format currency with `formatINR`.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Render a highlighted summary row using the existing `watchedGross` and `netAmount` values plus missing `form.formState.errors.*` messages.

#### UX-E07 — Missing Receipt Attachment Upload Despite Receipt Viewer & Invoice Prompt
- **Page / Module:** Add Income, Add Expense, Edit Modals
- **Exact Location:** `src/components/transactions/TransactionActionModals.tsx:216-238`; `src/pages/AddExpensePage.tsx:237`
- **Current Behavior:** `ViewTransactionDialog` includes UI for viewing/opening `transaction.receipt_path` and `AddExpensePage` prompts `"Vendor invoice number or remarks..."`, yet no form provides a file upload input or drag/drop upload state.
- **Why It Is a UX Problem:** Receptionists and admins have no workflow in the UI to upload vendor invoices or receipts that the viewer already expects.
- **Recommended Improvement:** Confirm whether receipt upload was intentionally deferred or add a dedicated file/camera upload control with upload progress and file-size validation (upon future implementation approval).
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Wire Supabase Storage upload (`receipts` bucket) in `AddExpensePage` / `AddIncomePage` if product scope requires attachment capture, or hide dead `receipt_path` references if unused.

#### UX-E08 — `StaffFormDialog` Overloads Single Modal, Hides Quick-Login Errors, & Overwrites Salary History Silently
- **Page / Module:** Staff Add / Edit & Login Modals (`StaffFormDialog`, `StaffManagementPage`)
- **Exact Location:** `src/components/staff/StaffFormDialog.tsx:66-68, 128, 157-216, 272-583`; `src/pages/admin/StaffManagementPage.tsx:688-744`; `src/services/staffService.ts:365-379`; `src/schemas/index.ts:276`
- **Current Behavior:**
  1. Add Staff combines ~15 inputs across Profile + Salary + Optional Login inside one scrollable modal without sticky footer.
  2. Quick-login fields (`loginEmail`, `loginPassword`) bypass `react-hook-form`, showing only toast errors (no inline field errors).
  3. Editing a staff member defaults `effective_from` to `currentSetting.effective_from`; changing pay rate without changing that date **overwrites** the historical salary rule in place (`upsert` on `staff_id,effective_from`).
  4. No password visibility toggles (eye icon), no max-72-char hint, and in `StaffManagementPage` Login dialog, `Update Password` silently disables `< 8` chars while `Create Login` validates via toast.
- **Why It Is a UX Problem:** High risk of accidentally rewriting historical salary rates during edits, frustrating toast-only error loops on login setup, and blind password entry on mobile keyboards.
- **Recommended Improvement:** Include quick-login fields inside RHF schema, add show/hide password eye buttons across all password modals, clarify `Effective From` edit behavior (default to today for new rate changes or show warning badge), and use consistent inline error feedback.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Add password visibility toggle state, warn when `effective_from === currentSetting.effective_from` that existing date rule will be updated vs creating new rate from today, and validate login fields inline.

#### UX-E09 — Settings UX Friction: Raw Lat/Lng Geofence, Fragile Category Inline Edits, Password & Form Reset Gaps
- **Page / Module:** Admin Settings (`SettingsPage`)
- **Exact Location:** `src/pages/admin/SettingsPage.tsx:155-162, 296-311, 568-577, 643-744, 828-978`; `src/schemas/index.ts:119, 124-132`
- **Current Behavior:**
  1. Geofence configuration requires manually typing decimal `Latitude`/`Longitude` without an embedded map picker or Google Maps URL coordinate parser, and toggling Geofence off doesn't dim/disable coordinate inputs.
  2. Category add inputs lack `Enter` key submission; inline rename inputs lack `autoFocus`, `Enter`-to-save, `Escape`-to-cancel, and double-click locking.
  3. Password Reset lacks current-password check (`changePasswordSchema`) and show/hide password toggles.
  4. `accountForm` resets in `useEffect` whenever `profile` updates (could clobber unsaved edits on token refresh); Salon Profile prohibits overnight closing hours (`closing_time > opening_time`); Currency/Timezone look editable despite having 1 option.
- **Why It Is a UX Problem:** Remote admins struggle to configure branch GPS accurately, fast category entry feels broken without keyboard `Enter`, and passwords cannot be visually checked on mobile.
- **Recommended Improvement:** Support pasting a Google Maps URL (to auto-extract `@lat,lng`), disable/dim geofence inputs when off, convert Category rows to `<form>`/`onKeyDown` (`Enter`/`Escape`), add password toggles + unsaved-tab indicator, and lock single-option Currency/Timezone cleanly.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add Maps URL parser helper on Attendance tab, wrap Add Category in `<form onSubmit>`, and add `onKeyDown` handlers on rename `<Input>`.

#### UX-E10 — Staff Portal Change Password Dialog Lacks `<form>`, `autoComplete`, & Inline Errors
- **Page / Module:** Employee Portal (`StaffPortalDashboardPage`)
- **Exact Location:** `src/pages/staff/StaffPortalDashboardPage.tsx:229-236, 647-683`
- **Current Behavior:** Uses local state + `<Button onClick>` rather than a `<form onSubmit>`, lacks `autoComplete="new-password"`, required `*` marks, password visibility toggle, and inline validation errors (shows toast only).
- **Why It Is a UX Problem:** Pressing `Enter` / mobile Go key doesn't submit password changes, password managers miss `new-password` autocomplete, and users can't see mismatched passwords inline.
- **Recommended Improvement:** Wrap inputs in `<form onSubmit={handleUpdatePassword}>`, add `autoComplete="new-password"`, show/hide toggle, and inline validation errors.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Convert to `react-hook-form` or inline validated `<form>` matching `SettingsPage`.

#### UX-E11 — Daily Staff Salary Bulk Toolbar Disconnection, Missing "Select All", & Unexplained Mixed Selection
- **Page / Module:** Daily Staff Salary (`DailyStaffSalaryPage`)
- **Exact Location:** `src/pages/admin/DailyStaffSalaryPage.tsx:308-311, 374-380, 400-485, 519, 541`
- **Current Behavior:**
  1. `Approve Selected` and `Pay Selected` buttons render at the top of the page above the entire `Attendance Log` card—scrolled out of sight when checking boxes inside the Salary table.
  2. Header `Sel` column lacks a `"Select All"` checkbox.
  3. Users can check both `PENDING` and `APPROVED` rows simultaneously (`row.status !== 'PAID'`), yet `Approve` and `Pay` silently filter subsets without warning why not all checked rows change.
  4. `Calculate Salaries` triggers immediately with no confirmation even when `Tx Changed` (`needs_review`) overrides exist.
- **Why It Is a UX Problem:** Admins scroll back and forth between checkboxes and top bulk buttons, check 10 rows expecting all 10 to pay (when half are still `PENDING`), and risk overwriting adjusted amounts accidentally.
- **Recommended Improvement:** Place a contextual sticky selection bar directly above/below the Salary table showing counts (`N Pending · M Approved`), add a `"Select All"` header checkbox, explain mixed-status filtering, and confirm `Calculate Salaries` when existing/modified records would be recalculated.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Move bulk action controls into a sticky card header/floating selection bar bound to the Salary list and add a header `Select All` toggle.

---

### F. Tables and Reporting Issues

#### UX-F01 — Missing Pagination on Unbounded Data Tables Across 6 Admin Modules
- **Page / Module:** Approvals, Admin Cash Closings, Discount Coupons, Customer Modal History, Financial Reports Breakdowns, Salary History
- **Exact Location:** `ApprovalsPage.tsx` (`approvalService.ts:41-64`); `AdminCashClosingsPage.tsx` (`cashClosingService.ts:36-71`); `DiscountCouponsPage.tsx` (`couponService.ts:76-84`); `CustomersPage.tsx:106, 392-423`; `FinancialReportsPage.tsx:467-595`; `DailyStaffSalaryPage.tsx` (`salaryService.ts:95-96` `.limit(100)`)
- **Current Behavior:** Only `TransactionsPage`, `CustomersPage` (main list), and `AuditLogsPage` (unfiltered) implement pagination. All other tables fetch unbounded lists (or hard-cap at 100 in Salary History) with no page controls.
- **Why It Is a UX Problem:** As Lovely Salon grows over months/years, thousands of cash closings, approval logs, coupons, and customer visits degrade DOM rendering speed, crash/freeze mobile browsers, or silently cut off older salary payouts past row 100.
- **Recommended Improvement:** Add consistent server-side or paged pagination (`PAGE_SIZE = 20–25`) across all historical logs and modal ledgers.
- **Device Affected:** All (especially Mobile)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Reuse the `PAGE_SIZE = 20` Previous/Next pagination UI from `CustomersPage` & `TransactionsPage` backed by Supabase `.range()` + `{ count: 'exact' }`.

#### UX-F02 — Silent Hard Limits Truncate Search & Export Results Without User Warning
- **Page / Module:** Transactions Export, Audit Logs Search/Export, Customer Stats Fallback
- **Exact Location:** `src/services/transactionService.ts:180` (`.limit(5000)`); `src/services/auditService.ts:101, 159` (`.limit(2000)`); `src/services/customerService.ts:99-111` (fallback unpaginated select hitting Supabase `1,000` default limit)
- **Current Behavior:** When exports exceed 5,000 transactions or 2,000 audit logs—or when searching Audit Logs returns matches older than the newest 2,000 events—the app silently cuts off data without any banner or toast warning.
- **Why It Is a UX Problem:** Financial exports or compliance audit searches appear complete to the admin while silently omitting older rows.
- **Recommended Improvement:** Compare returned count against exact/limit threshold and display a visible warning (`"Export capped at 5,000 rows — narrow your date range for complete data"`), or implement server-side RPC search / chunked export.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Return `{ rows, truncated }` from export/search services and show a `toast.warning` / inline alert banner when `truncated === true`.

#### UX-F03 — Inconsistent Search Clear UX, Missing Table Sort Indicators, & Limited Request Filtering
- **Page / Module:** Transactions, Customers, Discount Coupons, Admin Cash Closings, Receptionist My Requests
- **Exact Location:** `TransactionsPage.tsx:289-293, 559-577`; `CustomersPage.tsx:178-204`; `DiscountCouponsPage.tsx:412-420`; `AdminCashClosingsPage.tsx`; `MyRequestsPage.tsx:81-91`
- **Current Behavior:**
  1. Search inputs on Transactions, Customers, and Coupons have no inline `Clear (X)` button.
  2. `TransactionsPage` sort icons always show neutral `ArrowDownUp` regardless of active sort (`date`/`amount`, `asc`/`desc`); `CustomersPage` locks sort order to `'desc'` without clickable column headers.
  3. `MyRequestsPage` lacks status tabs (`Pending`/`Approved`/`Rejected`), search, and diff visibility for non-amount edits (e.g., category, date, customer, staff split).
  4. `TransactionsPage` empty filtered view lacks a `Reset Filters` button inside `EmptyState`, and mobile `Req Edit`/`Req Del` disabled buttons lack inline tooltip text explaining pending request lock.
- **Why It Is a UX Problem:** Users cannot easily clear filters, confirm active table sort direction, or inspect what changes a receptionist requested when viewing `My Requests`.
- **Recommended Improvement:** Add inline clear (`X`) icons inside search inputs, highlight active sort arrows (`ArrowUp`/`ArrowDown` + `aria-sort`), add status filter tabs & full proposed-change summaries to `MyRequestsPage`, and add `Reset Filters` CTAs inside filtered `EmptyState`s.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add a reusable `SearchInput` with clear button and upgrade `MyRequestsPage` to use the snapshot diff helper.

#### UX-F04 — Approval Cards Hide Exact Changed Fields & Touch Users Miss Self-Approval Explanation
- **Page / Module:** Admin Approval Requests (`ApprovalsPage`)
- **Exact Location:** `src/pages/admin/ApprovalsPage.tsx:121-184, 256-265`
- **Current Behavior:** `Original Transaction Snapshot` and `Proposed Changes` render identical full snapshots side-by-side without highlighting modified fields, and when `isSelf` disables `Approve`, the reason `"Self-approval is blocked"` is hidden inside a desktop-only `title` attribute.
- **Why It Is a UX Problem:** Admins must manually compare every field line-by-line to spot whether a date, payment mode, or staff split changed, and mobile/tablet admins see a disabled `Approve` button with no explanation.
- **Recommended Improvement:** Highlight changed fields in amber/emerald with `Before → After` chips, and display an inline helper caption when `isSelf` prevents approval.
- **Device Affected:** All (especially Mobile/Tablet)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Compare snapshot keys inside `ApprovalsPage` to style altered fields and render `<p className="text-[11px] text-amber-700">Self-approval is restricted.</p>` below disabled action buttons.

#### UX-F05 — Audit Log Diff `line-through` Hurts Number Legibility & Raw JSON Lacks Copy/Height Bounds
- **Page / Module:** Admin Audit Logs (`AuditLogsPage`)
- **Exact Location:** `src/pages/admin/AuditLogsPage.tsx:728-820`
- **Current Behavior:** `Before` values apply `line-through` (`line 761`), crossing out digits (`₹1,280` vs `₹1,200`); `Metadata` `<pre>` (`line 814`) lacks `max-h-*` while `Previous`/`New Values` (`lines 797-810`) use dark theme `max-h-40`; and no `Copy JSON` button exists.
- **Why It Is a UX Problem:** Strikethrough lines directly obscure `8` vs `0` vs `6` in financial amounts and phone numbers during security investigations.
- **Recommended Improvement:** Remove `line-through` on tabular diffs (use clean muted rose badge/pill instead), harmonize `<pre>` styling with `max-h-48`, and add `Copy JSON` buttons.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Remove `line-through` class at `AuditLogsPage.tsx:761` and add `max-h-48` + copy action to JSON blocks.

#### UX-F06 — Backup & Recovery Tab Provides Only CLI Docs Without In-App Data Snapshot Download
- **Page / Module:** Admin Settings (`SettingsPage`)
- **Exact Location:** `src/pages/admin/SettingsPage.tsx:980-1018`
- **Current Behavior:** The `Backup & Recovery` tab is purely static documentation describing Supabase automated backups and `pg_dump` CLI commands, with no interactive download or backup health check.
- **Why It Is a UX Problem:** Non-technical salon owners/admins expecting a one-click backup download inside a `"Backup & Recovery"` tab hit terminal commands they cannot easily run.
- **Recommended Improvement:** Offer a one-click `"Download Full Salon Data Export (JSON / Zip)"` button using existing read services or explicitly label the tab `"Backup Policy & Recovery Guide"` until server export is built.
- **Device Affected:** Desktop, All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Add a safe client-side JSON/CSV multi-table export snapshot button or clarify tab title & guidance.

---

### G. Visual Consistency Issues

#### UX-G01 — Theme Token Drift Between Warm Ivory/Gold Branding and Cool `slate-*` Primitives
- **Page / Module:** Stylesheet, UI Primitives, Loaders, & Settings
- **Exact Location:** `src/index.css:6-34`; `input.tsx`, `select.tsx`, `textarea.tsx`, `dialog.tsx`, `alert-dialog.tsx`, `table.tsx`, `EmptyState.tsx`, `LoadingState.tsx:14`; `SettingsPage.tsx:378-386, 559`; `AppLayout.tsx:248`; `LoginPage.tsx:90`
- **Current Behavior:** `src/index.css` defines warm cream/gold CSS variables (`--background`, `--border`, `--muted`), while `card.tsx`, `button.tsx`, `AppLayout`, `LoginPage`, and `AboutPage` mix warm hexes (`#FCF9F2`, `#E8DFC8`, `#7C5E22`) and `input`/`select`/`table`/`LoadingState`/`EmptyState` remain cool `slate-*` (`bg-slate-50`, `border-slate-200`). Additionally, `AppLayout` uses `min-h-screen` while auth/splash pages use `100dvh`.
- **Why It Is a UX Problem:** Pages feel stitched from two palettes (cool blue-grey forms/loaders inside warm champagne cards), and `min-h-screen` (`100vh`) ignores mobile dynamic toolbars.
- **Recommended Improvement:** Standardize borders, table headers, input borders, and full-page loaders on CSS variables (`border-border`, `bg-background`, `text-foreground`) and use `min-h-[100dvh]` in `AppLayout`.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Align `FullPageLoader`, `input.tsx`, `select.tsx`, `table.tsx`, and `tabs.tsx` onto warm semantic theme tokens defined in `index.css`.

#### UX-G02 — Arbitrary Chart Palettes & Inconsistent Badge/Button Copy Across Pages
- **Page / Module:** Admin Dashboard, Staff Performance, Financial Reports, Discount Coupons, Staff Directory
- **Exact Location:** `AdminDashboardPage.tsx:60, 580`; `FinancialReportsPage.tsx:390-402`; `StaffPerformancePage.tsx:264, 295`; `DiscountCouponsPage.tsx:497-503`; `StaffManagementPage.tsx:459, 561`
- **Current Behavior:** Chart colors vary wildly (`#be185d` rose, `#4f46e5` indigo, `#0f766e` teal) without cohesive gold-theme harmony; `AdminDashboardPage` displays revenue numbers inside `success` `<Badge>` (`line 580`) unlike tabular green text elsewhere; `DiscountCouponsPage` gives both `Disabled` and `Limit Reached` the same grey `secondary` pill; `StaffManagementPage` says `Profile` on desktop vs `View Profile` on mobile.
- **Why It Is a UX Problem:** Erodes visual polish and forces users to re-learn what badge colors represent across modules.
- **Recommended Improvement:** Define a unified brand-harmonious chart color palette (`gold`, `emerald`, `rose`, `slate/bronze`, `indigo`), reserve `warning` badge for `Limit Reached`, and unify button labels.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Export `CHART_PALETTE` from `src/config/` or `src/utils/format.ts` and align badge variants (`Limit Reached` -> `warning`).

#### UX-G03 — Inconsistent Mobile-to-Desktop Table Switch Breakpoints (`md:` vs `lg:` vs `xl:`)
- **Page / Module:** Data Tables Across Admin Pages
- **Exact Location:** `CustomersPage.tsx:223` (`md:hidden`); `StaffManagementPage.tsx:515` (`lg:hidden`); `StaffPerformancePage.tsx:378` (`lg:hidden`); `DailyStaffSalaryPage.tsx:515` (`xl:hidden`)
- **Current Behavior:** Different pages switch between cards and tables at 3 different breakpoints (`768px`, `1024px`, `1280px`).
- **Why It Is a UX Problem:** On `768px–1024px` tablets, some pages show comfortable 2-column cards while adjacent pages show horizontally overflowing 10-column tables.
- **Recommended Improvement:** Standardize breakpoint strategy: tables with `<=6` columns switch at `md:` (`768px`), and dense `>=8`-column tables switch consistently at `xl:` (`1280px`) (when sidebar + wide viewport give sufficient horizontal room).
- **Device Affected:** Tablet (`768px–1279px`)
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Align wide table pages (`TransactionsPage`, `AdminCashClosingsPage`, `StaffPerformancePage`) with `DailyStaffSalaryPage`'s `xl:block` / `xl:hidden` rule.

#### UX-G04 — Minor CSS & Control Polish (Scrollbar, Dead CSS Class, Button Heights)
- **Page / Module:** Stylesheet & Auth Pages (`index.css`, `button.tsx`, `LoginPage`, `ResetPasswordPage`)
- **Exact Location:** `src/index.css:37-53, 55-60`; `src/pages/LoginPage.tsx:237, 274`; `src/pages/ResetPasswordPage.tsx:147`
- **Current Behavior:** `index.css` styles only WebKit scrollbars (no Firefox `scrollbar-width`/`scrollbar-color`), retains unused `.gold-shimmer-text` CSS with low-contrast colors, and `LoginPage` uses `h-10` on submit buttons while `ResetPasswordPage` leaves default `h-9`.
- **Why It Is a UX Problem:** Minor cross-browser scrollbar inconsistency and height variance between auth screens.
- **Recommended Improvement:** Add standard `scrollbar-width: thin; scrollbar-color: ...;`, remove unused `.gold-shimmer-text`, and standardize auth submit button height (`size="lg"` or `h-11`).
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Clean up `src/index.css` and `ResetPasswordPage.tsx:147`.

---

### H. Accessibility Issues

#### UX-H01 — WCAG 2.1 AA Color Contrast Failures on Primary Gold Buttons, Destructive Buttons, Badges, & Muted Text
- **Page / Module:** Global Design Tokens & All Pages (`Button`, `Badge`, `Input`, `AppLayout`, `LoginPage`)
- **Exact Location:** `src/components/ui/button.tsx:12-13`; `src/index.css:11, 16, 19`; `src/components/ui/badge.tsx:10`; `src/components/ui/input.tsx:20`; `AppLayout.tsx:238`; `LoginPage.tsx:111, 206`; `StaffManagementPage.tsx:421`
- **Current Behavior:**
  1. Primary `Button` renders white text (`#FFFFFF`) over bright gold gradient `#B88416` (`3.30:1`), `#CFA22C` (`2.38:1`), `#A6740E` (`3.88:1`) — all **below WCAG AA 4.5:1**.
  2. `--destructive` (`hsl(0 84% 60%)` ≈ `#EF4444`) with white text yields `3.76:1` (below 4.5:1).
  3. `--primary` (`#B17E16`) text on white (`Badge default`, `"Forgot Password?"`) yields `3.57:1` (below 4.5:1).
  4. Informational timestamps/subtitles/placeholders using `text-slate-400` (`#94A3B8` on white) yield `2.56:1`.
- **Why It Is a UX Problem:** Users with low vision, color deficiency, or anyone using a phone in bright salon lighting struggle to read primary CTAs (`Clock Out Now`, `Save`, `Sign In`) and secondary text.
- **Recommended Improvement:** Either deepen primary gold stops (`#8F6208` / `#7C5306`, >=4.5:1 with white) or use dark espresso ink (`#1F1608`) on shining gold (`>8:1` contrast!), darken `--destructive` to `#DC2626` (`4.83:1` with white), darken primary text links to `#7C5306`, and replace `text-slate-400` readable content with `text-slate-500` / `text-slate-600`.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Update gradient/token contrast values in `button.tsx`, `index.css`, and `badge.tsx` and verify with a WCAG contrast checker (`>=4.5:1`).

#### UX-H02 — Widespread Sub-44×44px Touch Targets Across Buttons, Inputs, Switches, Checkboxes & Modal Close Icons
- **Page / Module:** UI Primitives & Interactive Controls Across App
- **Exact Location:** `src/components/ui/button.tsx:22-25` (`sm: h-8` 32px, `default: h-9` 36px, `icon: h-9 w-9` 36px); `input.tsx:20` (36px); `select.tsx:17, 65` (36px / ~32px); `switch.tsx:11` (20×36px); `dialog.tsx:47` (24×24px); `tabs.tsx:29` (~32px); `AddIncomePage.tsx:613` (24×24px); `DiscountCouponsPage.tsx:459, 518` (28px/32px); `DailyStaffSalaryPage.tsx:542, 686` (~16px native checkboxes); `LoginPage.tsx:200-228` (16–20px); `AuditLogsPage.tsx:728` (~16px)
- **Current Behavior:** Nearly all interactive buttons, form controls, checkboxes, switches, and modal close icons measure between `16px` and `36px` tall/wide—below WCAG 2.1/Apple HIG/Material minimum `44×44px` touch target guidelines (WCAG 2.2 AA minimum 24×24px is also violated by `20px` switches/eye icons and `16px` checkboxes/links).
- **Why It Is a UX Problem:** Mobile and tablet users frequently mis-tap adjacent table action icons (`Edit` vs `Delete`), modal close `X`, coupon remove buttons, or tiny salary checkboxes.
- **Recommended Improvement:** Increase mobile base control sizing (`min-h-[44px]` or `h-10 sm:h-9` on inputs/buttons, `h-10 w-10 sm:h-9 sm:w-9` on icon buttons, `p-2.5` on dialog close, `h-5 w-5` with `p-2` hit wrapper on checkboxes, and `>=28px`/`44px` hit wrapper on `Switch`/eye toggle).
- **Device Affected:** Mobile, Tablet (`320px–1024px`)
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Update shared primitives (`button.tsx`, `input.tsx`, `select.tsx`, `dialog.tsx`) with responsive touch sizing (`h-11 sm:h-9` / `min-h-[44px] sm:min-h-0`) to fix the entire app systematically.

#### UX-H03 — Pervasive Unbound `<Label>` Elements and Missing `aria-label` on Icon-Only Controls
- **Page / Module:** Add Income, Add Expense, Transactions, Edit Modals, Customers, Coupons, Cash Closings, Audit Logs, Settings, Staff Form, Staff Assignment, Daily Salary, Staff Directory, Staff Profile, Staff Performance
- **Exact Location:** `AddIncomePage.tsx:513, 666`; `AddExpensePage.tsx:137, 197`; `TransactionsPage.tsx:283-395, 641-705`; `TransactionActionModals.tsx:419-540, 786-916, 987-992`; `CustomersPage.tsx:178, 196, 364, 372`; `DiscountCouponsPage.tsx:274, 455, 514`; `AdminCashClosingsPage.tsx:176-220, 440-450`; `AuditLogsPage.tsx:376-486`; `SettingsPage.tsx:431, 448, 643, 862-965`; `StaffFormDialog.tsx:333, 375, 419, 535`; `StaffAssignmentSection.tsx:194, 222, 241`; `DailyStaffSalaryPage.tsx:302, 686, 892-1054`; `StaffManagementPage.tsx:470-488`; `StaffProfilePage.tsx:140, 147`; `StaffPerformancePage.tsx:134-172`
- **Current Behavior:** Dozens of `<Select>`, `<Switch>`, `<Input>`, and modal fields render `<Label>` or `<span>`/`<p>` without `htmlFor` + matching `id`. Simultaneously, icon-only table and inline action buttons (`View`, `WhatsApp`, `Edit`, `History`, `Copy`, `Delete`, `Authorize Correction`, `Confirm`, `Cancel`) rely solely on `title` attributes with no `aria-label` or `sr-only` text (`SettingsPage` Confirm/Cancel buttons lack even `title`).
- **Why It Is a UX Problem:** Screen readers announce unlabeled dropdowns/switches/icon buttons simply as `"button"` or `"combobox"`, and clicking labels does not focus/activate controls.
- **Recommended Improvement:** Bind every `<Label htmlFor="...">` to its input/SelectTrigger/Switch `id` (or `aria-label`), and add explicit `aria-label`s to every icon-only button.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Conduct a systematic JSX pass pairing unique `id`/`htmlFor` attributes and descriptive `aria-label`s (e.g. ``aria-label={`Delete ${coupon.code}`}``).

#### UX-H04 — Non-Semantic Clickable `<div>` Elements, Missing Skip Link, & Interactive DOM Exposed Behind Splash
- **Page / Module:** `StatCard`, Audit Logs Table/Cards, `AppLayout`, `BootSplashScreen`
- **Exact Location:** `src/components/common/StatCard.tsx:33-40`; `src/pages/admin/AuditLogsPage.tsx:567, 620`; `src/components/layout/AppLayout.tsx:150-304`; `src/components/common/BootSplashScreen.tsx:44-46`; `src/components/common/LovelySalonLogo.tsx:23-38`
- **Current Behavior:**
  1. `StatCard` with `onClick` renders a clickable `<Card>` (`<div>`) without `role="button"`, `tabIndex={0}`, or `onKeyDown`.
  2. `AuditLogsPage` mobile cards (`<div onClick>`) and desktop `<TableRow onClick>` lack keyboard focus/activation.
  3. `AppLayout` has no `"Skip to main content"` link before the 15-item sidebar, hamburger lacks `aria-expanded`/`aria-controls`, mobile drawer lacks `role="dialog" aria-modal="true"`, and `BootSplashScreen` renders `{children}` beneath `z-[100]` without `inert`/`aria-hidden`.
  4. `LovelySalonLogo` wraps `<img>` (`alt="Lovely Salon Logo"`) inside a `<div>` with redundant `aria-label` and no `role="img"`.
- **Why It Is a UX Problem:** Keyboard-only and screen-reader users cannot trigger clickable KPI cards (`AdminDashboard`, `ReceptionistDashboard`, `AuditLogs`) or mobile audit cards, must Tab through 15 nav links on every page load, and can inadvertently Tab into hidden content during the 2-second splash.
- **Recommended Improvement:** Make clickable cards proper `<button>` or add `role="button" tabIndex={0} onKeyDown` (and `button` on Audit card `Inspect`), add a skip link (`#main-content`), add drawer ARIA roles, and add `inert` on underlying tree while splash is visible.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Update `StatCard.tsx`, `AppLayout.tsx`, `BootSplashScreen.tsx`, `LovelySalonLogo.tsx`, and `AuditLogsPage.tsx`.

#### UX-H05 — Missing `focus-visible` Outlines on Dialog Close/Tabs & Silent Error Announcements
- **Page / Module:** `Dialog`, `Tabs`, `Select`, `LoginPage`, `ResetPasswordPage`
- **Exact Location:** `src/components/ui/dialog.tsx:47`; `src/components/ui/tabs.tsx:29, 41`; `src/components/ui/select.tsx:17`; `src/pages/LoginPage.tsx:156, 190-268`; `src/pages/ResetPasswordPage.tsx:110-144`
- **Current Behavior:** `DialogPrimitive.Close` and `TabsTrigger`/`TabsContent` apply `focus:outline-none` / `focus-visible:outline-none` without adding `focus-visible:ring-2`. Inline form error `<p>` tags and alert banners across pages omit `role="alert"`, `aria-invalid`, and `aria-describedby`.
- **Why It Is a UX Problem:** Keyboard users tabbing across modals or tabs lose visual indication of where focus currently sits, and screen readers do not automatically announce validation or alert banners.
- **Recommended Improvement:** Restore `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2` on all interactive controls, and add `role="alert"` / `aria-invalid` / `aria-describedby` to form error states.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Update `dialog.tsx`, `tabs.tsx`, `select.tsx`, and form field error helper pattern.

#### UX-H06 — No Reduced-Motion Support (`prefers-reduced-motion`)
- **Page / Module:** Stylesheet, `BootSplashScreen`, `Dialog`, `LoadingState`
- **Exact Location:** `src/index.css:62-73`; `src/components/common/BootSplashScreen.tsx:71`; `src/components/ui/dialog.tsx:18, 40`
- **Current Behavior:** `.animate-boot-progress`, modal zoom/slide animations, and spinning loaders run with no `@media (prefers-reduced-motion: reduce)` or `motion-reduce:` guard.
- **Why It Is a UX Problem:** Users with vestibular disorders or OS reduced-motion preferences still receive continuous sliding/zooming animations.
- **Recommended Improvement:** Add `@media (prefers-reduced-motion: reduce)` in `src/index.css` disabling continuous progress animations and minimizing transition durations.
- **Device Affected:** All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Add a global `prefers-reduced-motion: reduce` block in `src/index.css` plus `motion-reduce:animate-none` where appropriate.

---

### I. Performance-Related UX Issues

#### UX-I01 — Un-Debounced Search Inputs Trigger Heavy Queries and Full-Table Loading Flashes Per Keystroke
- **Page / Module:** Transactions, Customers, Audit Logs
- **Exact Location:** `TransactionsPage.tsx:93-148, 289-293`; `CustomersPage.tsx:68-98, 178-186`; `AuditLogsPage.tsx:105-158, 379-387`
- **Current Behavior:** Typing into Search updates state and invokes data-fetch `useEffect` immediately on every keystroke:
  - `TransactionsPage` sets `loading = true` (hiding the table behind `<LoadingState />`) and re-fetches both transactions and `listPendingRequestMap()` on every letter, page change, and sort click.
  - `CustomersPage` re-fetches `getCustomerSummaryStats()` even though stats do not depend on `search` or `page`.
  - `AuditLogsPage` downloads up to **2,000 joined log rows** AND fires 4 `HEAD` stats count queries on every single keystroke.
- **Why It Is a UX Problem:** Typing `"Karthik"` fires 7 bursts of multi-query network traffic, causes jarring table/loader flickering on mobile/desktop, and burns database/client CPU.
- **Recommended Improvement:** Debounce search inputs (`300ms–400ms`), decouple summary stats `useEffect` from `search`/`page`, and show a subtle inline fetching indicator instead of blanking out the whole table on subsequent searches.
- **Device Affected:** All
- **Severity:** High
- **Priority:** P1 – High
- **Suggested Implementation Approach:** Use a `useDebouncedValue(search, 350)` hook, separate stats effects from table query effects, and keep stale rows visible (`opacity-60`) during search refreshes.

#### UX-I02 — Mandatory 2-Second Blocking Splash Delay & Visual Pre-JS Flash
- **Page / Module:** Application Boot (`index.html`, `BootSplashScreen`)
- **Exact Location:** `index.html:25-46`; `src/components/common/BootSplashScreen.tsx:19-41`
- **Current Behavior:** `BootSplashGate` enforces `minDurationMs = 1700` + `fadeDurationMs = 300` (**2.0s blocking overlay**), even after auth resolves quickly or on `/login`. Furthermore, `index.html`'s plain text pre-JS screen noticeably flashes into `BootSplashGate`'s PNG logo view once React hydrates.
- **Why It Is a UX Problem:** Delays first interaction by 2 full seconds on every refresh/tab open, which feels sluggish for fast POS reception checkouts.
- **Recommended Improvement:** Release the splash screen immediately once `authLoading === false` (with at most a short `300ms` fade or `400ms` threshold) so fast connections open the app instantaneously.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Lower `minDurationMs` (e.g., `0` or `350ms`) in `BootSplashScreen.tsx` and only block until auth hydration settles.

#### UX-I03 — Redundant API Waterfalls Across Daily Salary, Staff Directory, and Edit Modals
- **Page / Module:** Daily Staff Salary, Staff Directory Service, Transaction Edit Modals, Staff Profile
- **Exact Location:** `DailyStaffSalaryPage.tsx:111-116`; `src/services/staffService.ts:52-104`; `TransactionActionModals.tsx:293-311, 663-681`; `StaffProfilePage.tsx:106`
- **Current Behavior:**
  1. Changing `workDate` on `DailyStaffSalaryPage` re-fetches all staff profiles AND the global 100-row history alongside that date's attendance/salary.
  2. Opening any Income Edit / Edit Request modal re-fetches `listActiveStaffOptions()` every time.
  3. `listStaffProfiles()` fetches **all** historical `staff_salary_settings` rows unboundedly (`select('*')`) only to pick the latest rule per staff member.
  4. `StaffProfilePage` lists `analytics` in its `useEffect` dependency array (`line 106`), risking duplicate fetches when state updates.
- **Why It Is a UX Problem:** Slower modal opens, sluggish date switching on mobile data connections, and growing payload sizes over time.
- **Recommended Improvement:** Split `DailyStaffSalaryPage` effects so `staffProfiles` & `history` load once (or on payout), cache/hoist `staffOptions` in `TransactionsPage`, query only effective salary settings or use a view/RPC, and clean up `StaffProfilePage` `useEffect` deps.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Separate `useEffect` hooks by dependency (`[workDate]` vs mount) and pass preloaded `staffOptions` where available.

#### UX-I04 — Top-Level `form.watch()` Re-Renders Heavy Form Trees & History Tables Per Keystroke
- **Page / Module:** Add Income (`AddIncomePage`), Cash Closing (`CashClosingPage`)
- **Exact Location:** `src/pages/AddIncomePage.tsx:104-105`; `src/pages/receptionist/CashClosingPage.tsx:52-54`
- **Current Behavior:** `form.watch('customer_phone')`, `form.watch('amount')`, and 3 watched fields in `CashClosingPage` subscribe at the top page component level—re-rendering the entire page (including the 9-column Closing History table) on every digit typed.
- **Why It Is a UX Problem:** Causes noticeable input lag on lower-end Android salon tablets/phones.
- **Recommended Improvement:** Isolate reactive summary/variance boxes using `useWatch({ control, name: ... })` inside small child subcomponents.
- **Device Affected:** Mobile, All
- **Severity:** Low
- **Priority:** P3 – Low
- **Suggested Implementation Approach:** Extract `CashVariancePreview` and `BillingSummaryStrip` subcomponents using `useWatch`.

#### UX-I05 — Missing Action Locks Against Double-Clicks & Silently Swallowed Service Errors
- **Page / Module:** Bill PDF Download, Staff Toggle, Salary Approve, Category Rename, Staff Attribution & Stats Services
- **Exact Location:** `BillShareButtons.tsx:60-66`; `StaffManagementPage.tsx:145-157`; `DailyStaffSalaryPage.tsx:197-206`; `SettingsPage.tsx:296-311`; `src/services/transactionService.ts:111-134`; `src/services/salaryService.ts:106`; `StaffPerformancePage.tsx:64-65`
- **Current Behavior:** Rapid clicks on `PDF Bill`, `Deactivate`/`Activate`, `Approve`, and `Confirm Rename` fire duplicate operations without per-row/button disabled state. Meanwhile, `attachStaffAttributions`, `salaryService` paid sub-queries, and `StaffPerformancePage` category/staff auxiliary loads silently swallow errors.
- **Why It Is a UX Problem:** Duplicate PDF downloads or conflicting toggle/approve calls during slow responses, plus silently missing stylist attribution badges on Transactions when a sub-query fails.
- **Recommended Improvement:** Track `busyId` / `generatingPdf` pending states on buttons/rows, disable during async requests, and surface non-blocking warnings when secondary lookups fail.
- **Device Affected:** All
- **Severity:** Medium
- **Priority:** P2 – Medium
- **Suggested Implementation Approach:** Add `generatingPdf` boolean in `BillShareButtons` and `actionBusyId: string | null` state on list pages; check `{ error }` on sub-queries.

---

## Device-Wise Testing Report (Section 12)

> **Testing Status Policy:** Live rendered browser testing across `320px`, `360px`, `375px`, `390px`, `414px`, `430px` (Mobile), `600px`, `768px`, `820px`, `1024px` (Tablet), and `1280px`, `1366px`, `1440px`, `1600px`, `1920px` (Desktop) could **not** be executed in this audit (no Playwright/Chromium runner installed; authenticated routes require live Supabase login). Therefore, all viewport runtime columns below are truthfully reported as **`NOT TESTED`**, paired with exact **source-verified** overflow, layout, and interaction findings from code inspection.

| # | Page / Route | Desktop Status (`1280–1920px`) | Tablet Status (`600–1024px`) | Mobile Status (`320–430px`) | Overflow Issues (Static Audit) | Layout Problems (Static Audit) | Interaction Problems (Static Audit) | Recommended Fix |
|---|---|---|---|---|---|---|---|---|
| 1 | `LoginPage` (`/login`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | No horizontal overflow found (`min-h-[100dvh]`, responsive grid). | `h-10` vs `h-9` height drift; gold contrast on badges/forgot link (`~3.57–4.27:1`). | `20×20px` password toggle & `16px` Forgot button; missing `role="alert"` on errors; loses deep-link `from`. | Enlarge eye/link hit areas (`44px` wrapper), fix contrast, add `role="alert"`, preserve `from`. |
| 2 | `ResetPasswordPage` (`/reset-password`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | No horizontal overflow found (`max-w-md`). | Uses `h-9` button (`h-10` on Login); error banners lack `role="alert"`. | Submit button `<44px` on touch; missing `aria-describedby` / `aria-invalid`. | Standardize submit button (`h-11 sm:h-10`), add alert roles & aria bindings. |
| 3 | `AboutPage` (`/about`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Exawaves card header (`flex items-center` + `shrink-0` Badge, no `min-w-0`) squeezes at `320–360px`. | 3-col meta grid stays 1-col at `600px`; copy drift (`A5` line 121 vs `58/80mm` line 34). | Mobile header wraps tightly; `text-base sm:text-sm` vs contrast checks. | Add `flex-wrap` + `min-w-0` on Exawaves header; update line 121 copy. |
| 4 | `AdminDashboardPage` (`/admin/dashboard`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 8 X/Y charts risk label/tick overlap; horizontal `BarChart` `YAxis width={110-120}` squeezes bars at `320px`. | 15 `StatCard`s + 8 charts vertical overload; `3+3+3+1` (`md`) & `2+2+1` (`sm`) orphan rows; Date scope ambiguity. | Infinite spinner on error; silent staff failure; unlabeled mobile custom dates; clickable `StatCard` `<div>` not keyboard accessible; `32px` preset buttons. | Add error+retry UI, separate Today/Month vs Range headers, fix grid symmetry, add compact chart formatting + `XAxis` interval, make `StatCard` accessible. |
| 5 | `AddIncomePage` (`/income/new`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | `BillShareButtons` `80mm\|58mm` + `PDF Bill` tight in `320px` modal. | Long flat single card; no sticky mobile Save bar; `placeholder="0"`; `BillShareButtons` spacing. | Coupon double-submit race; stale invalid coupon stays attached; missing `inputMode`/`tel`; `StaffAssignment` 100% rounding mismatch (`99.9%` -> `100%`). | Lock Save during `validatingCoupon`, section form + sticky mobile bar, add `inputMode`/`tel`, show invalid-coupon inline alert & `StaffAssignment` presets. |
| 6 | `AddExpensePage` (`/expenses/new`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Success banner (`flex items-center` + `Dismiss`) squeezes text at `320px`. | `placeholder="0"`; `min="1"` HTML vs schema `> 0`; no receipt upload field. | Category error leaves disabled Save with no retry; Select labels lack `htmlFor`; missing `inputMode="decimal"`. | Wrap success banner cleanly, add retry on category error, fix labels & `inputMode`. |
| 7 | `TransactionsPage` (`/transactions` + Modals) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 10-col desktop table overflows at `md` (`768px`) / `lg` (`1024px`). `ViewTransactionDialog` `grid-cols-2` & staff row cramp at `320px`. | Edit modals use `90vh` instead of `90dvh`; `AlertDialog` unscrollable; missing final net preview in edit modals. | Un-debounced search fires 2 queries + table flash per keystroke; errors show empty state; icon buttons lack `aria-label`; no edit/delete modal `htmlFor`. | Debounce search (`350ms`), add error/retry UI, switch wide table to `xl:hidden`, fix modal grids/`dvh`/labels, display Net Preview. |
| 8 | `CustomersPage` (`/admin/customers`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 8-col main table overflows at `md` (`768px`); 7-col modal Visit History table has no mobile card view (`320–767px`). | Modal table lacks pagination; error shows "No customers found". | Un-debounced search refetches global stats per keystroke; modal/filter inputs lack `htmlFor`/`aria-label`. | Debounce search, decouple stats fetch, add mobile cards in Visit History modal, bind labels & retry UI. |
| 9 | `DiscountCouponsPage` (`/admin/coupons`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Raw 7-col `<table>` forces horizontal scroll across `320px–767px` (zero mobile cards). | `Limit Reached` shares grey `secondary` pill with `Disabled`; unbounded list. | `28×28px` Copy & `32×32px` Delete buttons lack `aria-label`; failed load shows empty state; `Discount Type` label unbound. | Convert to `<Table>` + `md:hidden` mobile cards, add pagination, `44px` mobile hit targets, `aria-label`s, retry UI. |
| 10 | `ApprovalsPage` (`/admin/approvals`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | `TabsList` (`Pending/Approved/Rejected`) lacks `flex-wrap`, overflowing at `320px`. | Snapshot `grid-cols-2` truncates `description` & `service_name` with no expand; no changed-field diff highlight; unbounded list. | Self-approval reason hidden inside desktop `title` tooltip; error shows empty state. | Add `flex-wrap h-auto` on `TabsList`, remove `truncate`, highlight changed fields, show inline self-approval notice, paginate. |
| 11 | `AdminCashClosingsPage` (`/admin/cash-closings`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 10-col desktop table overflows horizontally at `md` (`768px`) / `lg` (`1024px`). | Mobile cards omit `Opening`, `Cash In`, `Cash Out`, `Admin Notes`; missing `startDate > endDate` validation; unbounded fetch. | Unlock icon button missing `aria-label`; filter selects unlabeled; failed load shows empty state. | Use `xl:hidden` for mobile cards, enrich mobile card fields, validate date range, paginate, add `aria-label`s & retry UI. |
| 12 | `FinancialReportsPage` (`/admin/reports`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | FY `<SelectTrigger w-[240px]>` + `whitespace-nowrap` label overflows `320px`; ALL 5 tables lack mobile cards (`320–767px`). | Chart `YAxis` lacks compact INR formatter; 3 bars/day dense on monthly mobile. | Infinite `<LoadingState>` spinner on error; 4 filter selects lack `<Label>`/`aria-label`; no pagination/sort on breakdowns. | Wrap FY selector, add mobile cards for 5 tables, add error+retry state, bind labels. |
| 13 | `StaffManagementPage` (`/admin/staff` + `StaffFormDialog`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 7-col table + 6 action buttons overflow at `lg` (`1024px`); `lg:hidden` cards at `768–1023px`; `2-col` KPIs clip at `320px`. | `StaffFormDialog` 15-field long scroll + `90vh`/`85vh` overrides; `Profile` vs `View Profile` mismatch; Edit overwrites salary rule unless `effective_from` changed. | Quick-login errors toast-only; `Update Password` disables silently `<8`; no password eye toggle; History/Edit buttons lack `aria-label`; toggle lacks row lock. | Group table actions, move quick-login into RHF, warn on same-date salary edit, add eye toggles, `dvh`, `aria-label`s & retry UI. |
| 14 | `StaffProfilePage` (`/admin/staff/:staffId`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | ALL 3 tables (7/6/7 cols) lack mobile card views, scrolling horizontally at `320–767px`; `2-col` KPI clips `"Today Customers / Services"`. | Header says `"Staff Directory"`; hardcoded back link loses origin filter; history modal uses `85vh`. | Date inputs unlabeled; missing quick presets; `analytics` in `useEffect` deps causes duplicate RPC calls. | Add `md:hidden` cards for 3 tables, dynamic header/origin back link, label date inputs, fix `useEffect` deps. |
| 15 | `StaffPerformancePage` (`/admin/staff-performance`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 10-col table overflows at `lg` (`1024px`); breakdown rows lack `gap-2 min-w-0` (`320px`); chart `XAxis` names collide. | Mobile cards omit `Today`, `This Week`, `This Month`, `Cust/Day`; rose/teal chart colors clash with gold theme; `EmptyState` can clip inside `h-72`. | Filter labels use `<p>` instead of `<Label htmlFor>`; category/staff auxiliary errors swallowed silently. | Switch table to `xl:hidden`, enrich mobile cards, add `XAxis` truncation/interval, bind `<Label>`s. |
| 16 | `DailyStaffSalaryPage` (`/admin/staff-salary`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | `TabsList` lacks `flex-wrap`, clipping at `320px`; History tab table (7 cols) lacks mobile cards; 11-col table tight at `xl` (`1280px`). | Top bulk toolbar (`Approve`/`Pay`) disconnected above Attendance Log card; mixed `PENDING`/`APPROVED` selection silently splits; History capped at 100. | No `Select All` checkbox; `~16px` native checkboxes lack hit area; mobile checkboxes & modal labels unbound; redundant refetch on `workDate` change. | Add `flex-wrap` to `TabsList`, add mobile cards for History, relocate bulk bar to table + add `Select All`, enlarge checkboxes, bind labels. |
| 17 | `AuditLogsPage` (`/admin/audit-logs`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Diff `<Table>` inside inspector modal keeps `Field` `whitespace-nowrap`, squeezing `Before`/`After` at `320–480px`. | Filter `lg:grid-cols-12` leaves half-empty row 2; `line-through` hurts diff digits; Metadata `<pre>` unbounded height; silent 2,000-row cap. | Un-debounced search downloads up to 2,000 rows + 4 count queries per keystroke; clickable mobile cards/table rows/`StatCard`s inaccessible by keyboard; `16px` copy button. | Debounce search, warn on 2k cap, remove `line-through`, make cards/rows keyboard accessible, add Copy JSON + `max-h`. |
| 18 | `SettingsPage` (`/admin/settings`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Responsive tabs & forms look structurally sound (`flex-wrap h-auto`), no obvious horizontal overflow. | Geofence requires raw decimal lat/lng; Backup tab is static CLI text; `Currency`/`Timezone` look editable for 1 option; overnight hours blocked. | Category add/rename lack `Enter`/`Escape` keys; `Confirm`/`Cancel` icon buttons lack `title` & `aria-label`; `Switch`es unlabeled; `accountForm` resets on token refresh; password reset skips current pw & eye toggle. | Add Maps link parser, add category keyboard handlers & `aria-label`s, add password toggles, guard `accountForm` reset. |
| 19 | `ReceptionistDashboardPage` (`/receptionist/dashboard`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | Non-wrapping `CardHeader`s (`lines 143, 205`) & mobile recent tx row (`line 311`) squeeze on `320px`. | Quick buttons render double `+` (`<Plus />+ Add Income`). | Infinite `<LoadingState>` spinner on error; clickable `StatCard` `<div>` inaccessible via keyboard. | Add `flex-wrap`, remove duplicate `+ `, add error+retry UI, make `StatCard` accessible. |
| 20 | `CashClosingPage` (`/receptionist/cash-closing`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | 9-col closing history table overflows at `md` (`768px`). | `Automatic Cash Summary` renders **below** Submit on `< lg` (`1024px`); defaults to `0` hiding placeholders; non-full-width Submit. | **Critical:** preview error keeps Submit enabled with `0`/stale totals; `opening_adjustment_reason` error toast-only; missing `inputMode="decimal"`; `form.watch` re-renders history table. | Put summary `order-1 lg:order-2`, block Submit on preview failure + retry, clear default `0`, isolate `useWatch`. |
| 21 | `MyRequestsPage` (`/receptionist/requests`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | `Reason: {req.reason}` lacks `break-words` for long unbroken strings (`320px`). | Only shows amount diff (hides proposed category/date/staff changes); no status tabs/search/pagination. | API failure renders `"No requests submitted yet"` empty state with no retry. | Add `break-words`, status filters, full change summary, pagination, and error+retry UI. |
| 22 | `StaffPortalDashboardPage` (`/staff/dashboard`, `/staff/history`, `/receptionist/attendance`) | **NOT TESTED** | **NOT TESTED** | **NOT TESTED** | `grid-cols-3` timestamps squeeze to `~75px` columns at `320px`. | Mobile history cards omit `Attendance` status badge & `Worked` duration; no history pagination/filter. | **Critical:** portal load failure shows `"Employee profile not linked"` empty state; Change Password dialog not a `<form>` (Enter fails, toast-only errors, no `autoComplete`). | Add error+retry UI, enrich mobile cards with status/worked hours, wrap password modal in `<form>`, adjust timestamp grid. |

*(Note: `src/pages/admin/ReceptionistsPage.tsx` (503 lines) exists on disk as an unrouted dead file replaced by `/admin/staff?role=Receptionist` — not included in active runtime pages above.)*

---

## Final Summary (Section 13)

- **Total Pages Inspected:** **22 active routed pages** (covering Admin, Receptionist, Staff, Shared Operational, & Auth flows) + **1 unrouted dead page** (`ReceptionistsPage.tsx`) + all shared layout, form, modal, service, and UI primitives.
- **Total Issues Identified:** **63**
  - **Critical Issues (`A`):** **6**
  - **High-Priority Issues (`B–I`):** **21**
  - **Medium-Priority Issues (`B–I`):** **26**
  - **Low-Priority Issues (`B–I`):** **10**
- **Number of Responsive Issues:** **14 dedicated responsive issues** in Section B (plus **8 cross-category issues** in Sections D, E, G, H, and I directly affecting Mobile/Tablet UX = **22 responsive-impacting issues total**).

### Top 10 Issues That Should Be Fixed First
1. **UX-A01** — Fix `useAuth.tsx` background `TOKEN_REFRESHED` / `USER_UPDATED` unmount bug so active forms/modals are never wiped mid-entry.
2. **UX-A02** — Disable Submit and show a retry banner when `getCashClosingPreview` fails in `CashClosingPage` (prevents submitting `₹0`/stale cash closings).
3. **UX-A03** — Fix the coupon double-submit race condition on `AddIncomePage` Submit button.
4. **UX-A04 & UX-A05 & UX-A06** — Replace infinite spinners (`AdminDashboard`, `ReceptionistDashboard`, `FinancialReports`) and false empty states (`StaffPortalDashboard`, all list pages) with proper error + retry UI.
5. **UX-H01** — Fix WCAG AA contrast failure on primary gold buttons (`Button` default variant `2.38:1–3.88:1`), `--destructive`, gold text links, and `text-slate-400` content.
6. **UX-H02 & UX-B11** — Upgrade mobile touch targets (`<44px` buttons/inputs/close icons/checkboxes) and bump mobile input font-size (`text-base sm:text-sm`) to eliminate iOS Safari auto-zoom.
7. **UX-B01 & UX-B02** — De-crowd the `320px–375px` sticky top header (fix truncated titles) and make the mobile navigation drawer accessible (focus trap, Escape key, close button spacing).
8. **UX-B03 & UX-B04 & UX-B05** — Add responsive mobile card views (`md:hidden`) for `FinancialReportsPage` (5 tables), `StaffProfilePage` (3 tables), `DailyStaffSalaryPage` History, `DiscountCouponsPage`, and `CustomersPage` Visit History modal, plus wrap the `320px` FY selector.
9. **UX-I01** — Debounce search inputs (`TransactionsPage`, `CustomersPage`, `AuditLogsPage`) and stop resetting full tables or firing 4–6 extra queries per keystroke.
10. **UX-C02 & UX-E05 & UX-E11** — Merge `<AppLayout>` route wrappers into a single persistent layout shell, place `Automatic Cash Summary` above Submit on mobile `CashClosingPage`, and anchor `DailyStaffSalaryPage` bulk actions + `Select All` to the Salary table.

### Recommended Implementation Order

- **Phase 1 — Reliability & Data Integrity Guards (`P0`)**
  - Fix `UX-A01` (auth token refresh unmount), `UX-A02` (Cash Closing preview fail lock), `UX-A03` (Add Income double-submit race), `UX-A04`/`UX-A05`/`UX-A06` (universal error + retry states), and `UX-C02` (persistent `<AppLayout>` route wrapper).
- **Phase 2 — Core Mobile Ergonomics, Touch Targets & Contrast (`P1`)**
  - Fix `UX-H01` (gold button/text contrast), `UX-H02` & `UX-B11` (44px mobile touch sizing & `text-base sm:text-sm`), `UX-B01` & `UX-B02` (mobile header & accessible drawer), `UX-B06` (`dvh` & `AlertDialog` scrolling), and `UX-E01` (`tel`/`decimal` mobile keyboards).
- **Phase 3 — Tables, Modals, Dashboards & Performance (`P1–P2`)**
  - Add missing mobile cards (`UX-B03`, `UX-B04`, `UX-B05`, `UX-B09`, `UX-B10`), unify `xl:` table breakpoints (`UX-G03`), fix `CashClosingPage` & `DailyStaffSalaryPage` bulk UX (`UX-E05`, `UX-E11`), debounce search & fix API waterfalls (`UX-I01`, `UX-I03`), add pagination/truncation warnings (`UX-F01`, `UX-F02`), and improve dashboard/chart readability (`UX-D01`, `UX-D02`, `UX-B07`).
- **Phase 4 — Accessibility Depth, Navigation & Polish (`P2–P3`)**
  - Bind all `<Label htmlFor>` & icon `aria-label`s (`UX-H03`), add keyboard handlers/skip link/Splash `inert` (`UX-H04`, `UX-H05`), add `prefers-reduced-motion` (`UX-H06`), refine `StaffFormDialog`/`SettingsPage`/`StaffAssignmentSection` (`UX-E02–E10`), organize sidebar nav/breadcrumbs (`UX-C01`, `UX-C03`, `UX-C04`), harmonize chart/theme tokens (`UX-G01–G04`), and run live viewport tests across all 15 mobile/tablet/desktop sizes.

---

*Awaiting user approval before implementing any changes.*
