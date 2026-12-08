-- ============================================================================
-- SalonFlow ERP — Migration 001: Core Schema, Constraints, Indexes & Triggers
-- Currency: INR (₹) | Timezone: Asia/Kolkata
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Profiles (extends auth.users)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('ADMIN', 'RECEPTIONIST')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_is_active ON public.profiles(is_active);

-- 2. Categories (Income services & Expense categories)
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(trim(name)) >= 2),
  category_type TEXT NOT NULL CHECK (category_type IN ('INCOME', 'EXPENSE')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT uq_category_name_type UNIQUE (name, category_type)
);

CREATE INDEX IF NOT EXISTS idx_categories_type_active ON public.categories(category_type, is_active);

-- 3. Atomic Daily Transaction Number Counter
CREATE TABLE IF NOT EXISTS public.transaction_counters (
  tx_date DATE NOT NULL,
  tx_type TEXT NOT NULL CHECK (tx_type IN ('INCOME', 'EXPENSE')),
  last_val INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tx_date, tx_type)
);

-- 4. Transactions (Unified Income & Expense ledger with soft-delete)
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_number TEXT NOT NULL UNIQUE,
  transaction_type TEXT NOT NULL CHECK (transaction_type IN ('INCOME', 'EXPENSE')),
  category_id UUID NOT NULL REFERENCES public.categories(id),
  customer_name TEXT,
  customer_phone TEXT,
  description TEXT NOT NULL CHECK (char_length(trim(description)) >= 2),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER')),
  transaction_date DATE NOT NULL,
  notes TEXT,
  receipt_path TEXT,
  idempotency_key UUID UNIQUE,
  created_by UUID NOT NULL REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.profiles(id),
  is_deleted BOOLEAN NOT NULL DEFAULT false,
  deleted_by UUID REFERENCES public.profiles(id),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_transactions_date_active ON public.transactions(transaction_date, is_deleted);
CREATE INDEX IF NOT EXISTS idx_transactions_created_by ON public.transactions(created_by, transaction_date);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON public.transactions(transaction_type, is_deleted);
CREATE INDEX IF NOT EXISTS idx_transactions_category ON public.transactions(category_id);
CREATE INDEX IF NOT EXISTS idx_transactions_payment ON public.transactions(payment_method);

-- 5. Approval Requests (Mandatory Edit/Delete workflow for Receptionists)
CREATE TABLE IF NOT EXISTS public.approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('EDIT', 'DELETE')),
  requested_by UUID NOT NULL REFERENCES public.profiles(id),
  original_data JSONB NOT NULL,
  requested_data JSONB,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 3),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_approval_requests_status ON public.approval_requests(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_approval_requests_requester ON public.approval_requests(requested_by, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pending_request_per_tx
  ON public.approval_requests(transaction_id)
  WHERE (status = 'PENDING');

-- 6. Daily Cash Closings
CREATE TABLE IF NOT EXISTS public.cash_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receptionist_id UUID NOT NULL REFERENCES public.profiles(id),
  closing_date DATE NOT NULL,
  opening_cash_balance NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (opening_cash_balance >= 0),
  opening_balance_adjusted BOOLEAN NOT NULL DEFAULT false,
  opening_adjustment_reason TEXT,
  total_cash_income NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_cash_income >= 0),
  total_cash_expenses NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_cash_expenses >= 0),
  expected_closing_cash NUMERIC(12, 2) NOT NULL DEFAULT 0,
  actual_cash_available NUMERIC(12, 2) NOT NULL CHECK (actual_cash_available >= 0),
  cash_difference NUMERIC(12, 2) NOT NULL DEFAULT 0,
  closing_notes TEXT,
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'APPROVED', 'FLAGGED')),
  is_superseded BOOLEAN NOT NULL DEFAULT false,
  reviewed_by UUID REFERENCES public.profiles(id),
  reviewed_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_active_cash_closing
  ON public.cash_closings(receptionist_id, closing_date)
  WHERE (is_superseded = false);

CREATE INDEX IF NOT EXISTS idx_cash_closings_date ON public.cash_closings(closing_date DESC);
CREATE INDEX IF NOT EXISTS idx_cash_closings_status ON public.cash_closings(status);

-- 7. Cash Closing Correction Authorizations (Admin unlocks duplicate/re-closing)
CREATE TABLE IF NOT EXISTS public.cash_closing_corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receptionist_id UUID NOT NULL REFERENCES public.profiles(id),
  closing_date DATE NOT NULL,
  authorized_by UUID NOT NULL REFERENCES public.profiles(id),
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 3),
  used BOOLEAN NOT NULL DEFAULT false,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cash_closing_corrections_lookup
  ON public.cash_closing_corrections(receptionist_id, closing_date, used);

-- 8. Immutable Audit Logs
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  user_role TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  old_values JSONB,
  new_values JSONB,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON public.audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON public.audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_user ON public.audit_logs(user_id);

-- 9. Salon Settings
CREATE TABLE IF NOT EXISTS public.salon_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_name TEXT NOT NULL DEFAULT 'SalonFlow Studio',
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'INR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  opening_time TIME NOT NULL DEFAULT '09:00:00',
  closing_time TIME NOT NULL DEFAULT '21:00:00',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by UUID REFERENCES public.profiles(id)
);

-- ============================================================================
-- Helper functions for updated_at
-- ============================================================================
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_salon_settings_updated_at ON public.salon_settings;
CREATE TRIGGER trg_salon_settings_updated_at
  BEFORE UPDATE ON public.salon_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
