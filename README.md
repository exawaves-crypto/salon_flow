# SalonFlow ERP

Production-ready Salon Management & Financial Control ERP built with **React + Vite + TypeScript + Tailwind CSS + shadcn/ui + Supabase + Vercel**.

- **Currency:** INR (`₹`)
- **Timezone:** `Asia/Kolkata` (IST)
- **Roles:** Strictly `ADMIN` and `RECEPTIONIST` enforced in PostgreSQL RLS, triggers, and `SECURITY DEFINER` RPCs.

---

## Key Features

- **Role-Based Access Control (No Self-Signup):**
  - **Admin:** Full financial dashboard (10 KPI cards, 6 Recharts visualizations, 7 date presets), all income/expenses, direct edit & soft-delete, approval queue, daily cash closing audits & correction unlocks, daily/weekly/monthly/yearly/custom financial reports, CSV/XLSX/PDF exports, receptionist provisioning, immutable audit logs, categories & salon settings.
  - **Receptionist:** Simple personal dashboard (`+ Add Income`, `+ Add Expense`), immediate audit-lock on submitted entries, Edit/Delete approval request workflow, personal request tracking, and Daily Cash Closing with automatic carry-forward and variance detection.
- **Database & API Security:**
  - PostgreSQL RLS enabled on all tables (`profiles`, `categories`, `transactions`, `approval_requests`, `cash_closings`, `cash_closing_corrections`, `audit_logs`, `salon_settings`).
  - Direct `UPDATE` / `DELETE` on `transactions` blocked for receptionists at PostgreSQL level.
  - Atomic `review_approval_request` RPC with row-level `FOR UPDATE` locks prevents duplicate approvals and self-approval.
  - Immutable `audit_logs` protected by `BEFORE UPDATE OR DELETE` trigger and `REVOKE` grants.
  - Private Supabase Storage bucket `receipts` with folder-scoped RLS (`<user_id>/...`) and time-limited signed URLs.
  - Disabled users are banned in Supabase Auth and blocked in all RLS policies & RPCs.

---

## Project Structure

```text
├── scripts/
│   ├── seed-initial-admin.mjs       # Secure server-side initial Admin provisioning
│   └── verify-supabase-security.mjs # Live Supabase RLS & RPC security test suite
├── supabase/
│   ├── migrations/
│   │   ├── 202611290001_initial_schema.sql
│   │   ├── 202611290002_rls_and_security.sql
│   │   └── 202611290003_functions_and_seed.sql
│   └── functions/
│       ├── _shared/cors.ts
│       ├── create-receptionist/index.ts
│       └── manage-receptionist/index.ts
├── src/
│   ├── components/
│   ├── hooks/
│   ├── lib/
│   ├── pages/
│   ├── routes/
│   ├── schemas/
│   ├── services/
│   ├── test/
│   ├── types/
│   └── utils/
├── .env.example
└── vercel.json
```

---

## Setup & Deployment Guide

### 1. Local Development

```bash
npm install
cp .env.example .env
# Fill VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env
npm run dev
```

### 2. Supabase Database & Storage Setup

1. Create a new Supabase project.
2. Apply the three SQL migrations in order via Supabase SQL Editor or Supabase CLI (`supabase db push`):
   - `supabase/migrations/202611290001_initial_schema.sql`
   - `supabase/migrations/202611290002_rls_and_security.sql`
   - `supabase/migrations/202611290003_functions_and_seed.sql`
3. Verify the private `receipts` Storage bucket was created and RLS is active on `storage.objects`.
4. In **Supabase Authentication → URL Configuration**, add your Vercel production URL and `http://localhost:5173/reset-password` to Redirect URLs.

### 3. Deploy Supabase Edge Functions

```bash
supabase login
supabase link --project-ref <your-project-ref>
supabase functions deploy create-receptionist
supabase functions deploy manage-receptionist
```

Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` into Edge Functions. Never expose `SUPABASE_SERVICE_ROLE_KEY` in `.env` or Vercel frontend variables.

### 4. Create the Initial Admin Securely

Run the one-time server-side script (never in browser code):

```bash
SUPABASE_URL=https://<your-project-ref>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key> \
ADMIN_EMAIL=owner@yoursalon.in \
ADMIN_PASSWORD="StrongAdminPassword!123" \
ADMIN_NAME="Salon Owner" \
node scripts/seed-initial-admin.mjs
```

### 5. Deploy to Vercel

1. Push the repository to GitHub.
2. Import the project in **Vercel** (`Framework Preset: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
3. Configure Environment Variables in Vercel:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
4. `vercel.json` is included so React Router SPA routes resolve to `/index.html`.

---

## Testing & Verification

Run unit & routing tests:

```bash
npm test
npm run build
```

Run live Supabase RLS & API security verification (after deploying migrations + Edge Functions + initial Admin):

```bash
SUPABASE_URL=https://<your-project-ref>.supabase.co \
SUPABASE_ANON_KEY=<your-anon-key> \
ADMIN_EMAIL=owner@yoursalon.in \
ADMIN_PASSWORD="StrongAdminPassword!123" \
node scripts/verify-supabase-security.mjs
```

---

## Database Backup & Recovery Policy

> **Important:** CSV, Excel (`.xlsx`), and PDF exports are financial reporting artifacts — **they are not database backups**.

- **Automated Daily Backups:** Supabase runs automated daily PostgreSQL backups on Pro plans (7–30 day retention).
- **Point-in-Time Recovery (PITR):** Enable PITR in Supabase Project Settings → Database → Backups for sub-minute recovery without losing audit logs.
- **Manual Snapshot (`pg_dump`) / Restore (`pg_restore`):**
  ```bash
  # Full logical backup (custom format)
  pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges -f salonflow_backup_$(date +%F).dump

  # Restore into a clean target database
  pg_restore --dbname="$TARGET_DB_URL" --clean --if-exists --no-owner --no-privileges salonflow_backup_2026-11-29.dump
  ```
- **Receipt Storage:** Back up the private `receipts` Supabase Storage bucket periodically using the Supabase Storage API or S3-compatible sync alongside DB snapshots.
