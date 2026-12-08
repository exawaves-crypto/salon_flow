-- ============================================================================
-- SalonFlow ERP — Migration 202612040001: Staff Management, Service Assignment,
-- Performance Tracking & Configurable Daily Salary Engine
-- ============================================================================
-- Purely additive & backward-compatible. Preserves all existing records,
-- auth roles, RLS isolation, cash closing formulas, and audit history.
-- ============================================================================

-- 1. Safe Additive Extensions to public.transactions
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS service_name TEXT,
  ADD COLUMN IF NOT EXISTS gross_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_transactions_discount_nonneg'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_discount_nonneg
      CHECK (discount_amount >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_transactions_gross_valid'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT chk_transactions_gross_valid
      CHECK (gross_amount IS NULL OR (gross_amount > 0 AND discount_amount < gross_amount));
  END IF;
END;
$$;

-- 2. Staff Profiles (Completely separate from auth login public.profiles)
CREATE TABLE IF NOT EXISTS public.staff_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_code TEXT NOT NULL UNIQUE CHECK (char_length(trim(employee_code)) >= 2),
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) >= 2),
  phone TEXT NOT NULL CHECK (char_length(trim(phone)) >= 7),
  email TEXT,
  designation TEXT NOT NULL CHECK (char_length(trim(designation)) >= 2),
  joining_date DATE NOT NULL,
  employment_status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (employment_status IN ('ACTIVE', 'INACTIVE', 'ON_LEAVE')),
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_profiles_status ON public.staff_profiles(employment_status);
CREATE INDEX IF NOT EXISTS idx_staff_profiles_name ON public.staff_profiles(full_name);

DROP TRIGGER IF EXISTS trg_staff_profiles_updated_at ON public.staff_profiles;
CREATE TRIGGER trg_staff_profiles_updated_at
  BEFORE UPDATE ON public.staff_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Effective-Dated Staff Salary Settings
CREATE TABLE IF NOT EXISTS public.staff_salary_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE CASCADE,
  salary_method TEXT NOT NULL CHECK (
    salary_method IN (
      'FIXED_DAILY',
      'PER_CUSTOMER',
      'PERCENTAGE_COMMISSION',
      'FIXED_PLUS_COMMISSION',
      'CUSTOM_DAILY'
    )
  ),
  fixed_daily_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (fixed_daily_amount >= 0),
  per_customer_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (per_customer_amount >= 0),
  commission_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (commission_percentage >= 0 AND commission_percentage <= 100),
  effective_from DATE NOT NULL,
  notes TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_salary_effective UNIQUE (staff_id, effective_from)
);

CREATE INDEX IF NOT EXISTS idx_staff_salary_settings_lookup
  ON public.staff_salary_settings(staff_id, effective_from DESC);

-- 4. Income Service Assignments (Supporting single or multi-staff % split)
CREATE TABLE IF NOT EXISTS public.staff_service_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE RESTRICT,
  assignment_role TEXT NOT NULL DEFAULT 'PRIMARY'
    CHECK (assignment_role IN ('PRIMARY', 'ASSISTING')),
  allocation_percentage NUMERIC(5, 2) NOT NULL
    CHECK (allocation_percentage > 0 AND allocation_percentage <= 100),
  attributed_amount NUMERIC(12, 2) NOT NULL CHECK (attributed_amount >= 0),
  work_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_tx_assignment UNIQUE (transaction_id, staff_id)
);

CREATE INDEX IF NOT EXISTS idx_staff_assignments_staff_date
  ON public.staff_service_assignments(staff_id, work_date);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_tx
  ON public.staff_service_assignments(transaction_id);

DROP TRIGGER IF EXISTS trg_staff_assignments_updated_at ON public.staff_service_assignments;
CREATE TRIGGER trg_staff_assignments_updated_at
  BEFORE UPDATE ON public.staff_service_assignments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Daily Staff Attendance / Working-Day Confirmation
CREATE TABLE IF NOT EXISTS public.staff_daily_attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE CASCADE,
  work_date DATE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE')),
  notes TEXT,
  confirmed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_daily_attendance UNIQUE (staff_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_attendance_date
  ON public.staff_daily_attendance(work_date DESC, staff_id);

DROP TRIGGER IF EXISTS trg_staff_attendance_updated_at ON public.staff_daily_attendance;
CREATE TRIGGER trg_staff_attendance_updated_at
  BEFORE UPDATE ON public.staff_daily_attendance
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 6. Daily Salary Calculation Snapshots
CREATE TABLE IF NOT EXISTS public.staff_daily_salary (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE RESTRICT,
  work_date DATE NOT NULL,
  salary_setting_id UUID REFERENCES public.staff_salary_settings(id) ON DELETE SET NULL,
  salary_method TEXT NOT NULL CHECK (
    salary_method IN (
      'FIXED_DAILY',
      'PER_CUSTOMER',
      'PERCENTAGE_COMMISSION',
      'FIXED_PLUS_COMMISSION',
      'CUSTOM_DAILY'
    )
  ),
  attendance_status TEXT NOT NULL DEFAULT 'UNMARKED'
    CHECK (attendance_status IN ('PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE', 'UNMARKED')),
  eligible_customer_count INTEGER NOT NULL DEFAULT 0 CHECK (eligible_customer_count >= 0),
  completed_service_count INTEGER NOT NULL DEFAULT 0 CHECK (completed_service_count >= 0),
  eligible_service_value NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (eligible_service_value >= 0),
  fixed_salary NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (fixed_salary >= 0),
  customer_earnings NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (customer_earnings >= 0),
  commission_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (commission_percentage >= 0 AND commission_percentage <= 100),
  commission_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (commission_amount >= 0),
  adjustment_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  adjustment_reason TEXT,
  final_payable_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (final_payable_amount >= 0),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'PAID')),
  needs_review BOOLEAN NOT NULL DEFAULT false,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_daily_salary UNIQUE (staff_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_daily_salary_date_status
  ON public.staff_daily_salary(work_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_staff_daily_salary_staff
  ON public.staff_daily_salary(staff_id, work_date DESC);

DROP TRIGGER IF EXISTS trg_staff_daily_salary_updated_at ON public.staff_daily_salary;
CREATE TRIGGER trg_staff_daily_salary_updated_at
  BEFORE UPDATE ON public.staff_daily_salary
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Daily Salary Payments (Unique per staff + date & linked to Expense ledger)
CREATE TABLE IF NOT EXISTS public.staff_salary_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_salary_id UUID NOT NULL UNIQUE REFERENCES public.staff_daily_salary(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE RESTRICT,
  work_date DATE NOT NULL,
  paid_amount NUMERIC(12, 2) NOT NULL CHECK (paid_amount >= 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER')),
  payment_date DATE NOT NULL,
  expense_transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  paid_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_staff_salary_payment_date UNIQUE (staff_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_staff_salary_payments_date
  ON public.staff_salary_payments(payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_salary_payments_staff
  ON public.staff_salary_payments(staff_id, work_date DESC);

-- 8. Post-Payment Admin Corrections (Never silently mutate Paid records)
CREATE TABLE IF NOT EXISTS public.staff_salary_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_salary_id UUID NOT NULL REFERENCES public.staff_daily_salary(id) ON DELETE RESTRICT,
  staff_id UUID NOT NULL REFERENCES public.staff_profiles(id) ON DELETE RESTRICT,
  work_date DATE NOT NULL,
  adjustment_amount NUMERIC(12, 2) NOT NULL CHECK (adjustment_amount <> 0),
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER')),
  payment_date DATE,
  expense_transaction_id UUID REFERENCES public.transactions(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 3),
  adjusted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_salary_adjustments_salary
  ON public.staff_salary_adjustments(daily_salary_id, created_at DESC);

-- ============================================================================
-- Audit Triggers for Staff Profiles, Salary Settings & Attendance
-- ============================================================================

CREATE OR REPLACE FUNCTION public.audit_staff_profiles_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'STAFF_CREATED';
    PERFORM public.write_audit_log(
      COALESCE(NEW.created_by, auth.uid()),
      v_action,
      'STAFF_PROFILE',
      NEW.id::text,
      NULL,
      to_jsonb(NEW),
      jsonb_build_object('employee_code', NEW.employee_code, 'full_name', NEW.full_name)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.employment_status IS DISTINCT FROM NEW.employment_status AND NEW.employment_status = 'INACTIVE' THEN
      v_action := 'STAFF_DEACTIVATED';
    ELSIF OLD.employment_status IS DISTINCT FROM NEW.employment_status AND NEW.employment_status = 'ACTIVE' THEN
      v_action := 'STAFF_ACTIVATED';
    ELSE
      v_action := 'STAFF_UPDATED';
    END IF;

    PERFORM public.write_audit_log(
      auth.uid(),
      v_action,
      'STAFF_PROFILE',
      NEW.id::text,
      to_jsonb(OLD),
      to_jsonb(NEW),
      jsonb_build_object('employee_code', NEW.employee_code, 'full_name', NEW.full_name)
    );
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_staff_profiles ON public.staff_profiles;
CREATE TRIGGER trg_audit_staff_profiles
  AFTER INSERT OR UPDATE ON public.staff_profiles
  FOR EACH ROW EXECUTE FUNCTION public.audit_staff_profiles_changes();

CREATE OR REPLACE FUNCTION public.audit_staff_salary_settings_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.write_audit_log(
    COALESCE(NEW.created_by, auth.uid()),
    'STAFF_SALARY_SETTING_SAVED',
    'STAFF_SALARY_SETTING',
    NEW.id::text,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END,
    to_jsonb(NEW),
    jsonb_build_object('staff_id', NEW.staff_id, 'effective_from', NEW.effective_from)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_staff_salary_settings ON public.staff_salary_settings;
CREATE TRIGGER trg_audit_staff_salary_settings
  AFTER INSERT OR UPDATE ON public.staff_salary_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_staff_salary_settings_changes();

-- ============================================================================
-- Enable RLS & Strict Policies
-- ============================================================================

ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_salary_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_service_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_daily_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_daily_salary ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_salary_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_salary_adjustments ENABLE ROW LEVEL SECURITY;

REVOKE DELETE ON public.staff_profiles FROM anon, authenticated;
REVOKE DELETE ON public.staff_salary_settings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.staff_service_assignments FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.staff_daily_salary FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.staff_salary_payments FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.staff_salary_adjustments FROM anon, authenticated;

-- Admin-only confidential staff tables (Receptionist cannot read directly via REST API)
DROP POLICY IF EXISTS staff_profiles_admin_select ON public.staff_profiles;
CREATE POLICY staff_profiles_admin_select ON public.staff_profiles
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS staff_profiles_admin_insert ON public.staff_profiles;
CREATE POLICY staff_profiles_admin_insert ON public.staff_profiles
  FOR INSERT TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS staff_profiles_admin_update ON public.staff_profiles;
CREATE POLICY staff_profiles_admin_update ON public.staff_profiles
  FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS staff_salary_settings_admin_all ON public.staff_salary_settings;
CREATE POLICY staff_salary_settings_admin_all ON public.staff_salary_settings
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS staff_attendance_admin_all ON public.staff_daily_attendance;
CREATE POLICY staff_attendance_admin_all ON public.staff_daily_attendance
  FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS staff_daily_salary_admin_select ON public.staff_daily_salary;
CREATE POLICY staff_daily_salary_admin_select ON public.staff_daily_salary
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS staff_salary_payments_admin_select ON public.staff_salary_payments;
CREATE POLICY staff_salary_payments_admin_select ON public.staff_salary_payments
  FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS staff_salary_adjustments_admin_select ON public.staff_salary_adjustments;
CREATE POLICY staff_salary_adjustments_admin_select ON public.staff_salary_adjustments
  FOR SELECT TO authenticated USING (public.is_admin());

-- Staff service assignments: Admin sees all; Receptionist only sees assignments for own active transactions
DROP POLICY IF EXISTS staff_assignments_select_policy ON public.staff_service_assignments;
CREATE POLICY staff_assignments_select_policy ON public.staff_service_assignments
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_receptionist()
      AND EXISTS (
        SELECT 1 FROM public.transactions t
        WHERE t.id = transaction_id
          AND t.created_by = auth.uid()
          AND t.is_deleted = false
      )
    )
  );

-- ============================================================================
-- Helper & Safe Lookup Functions
-- ============================================================================

-- Safe non-confidential active staff options for Receptionist/Admin billing dropdown
CREATE OR REPLACE FUNCTION public.get_active_staff_options()
RETURNS TABLE (
  id UUID,
  employee_code TEXT,
  full_name TEXT,
  designation TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  RETURN QUERY
  SELECT sp.id, sp.employee_code, sp.full_name, sp.designation
  FROM public.staff_profiles sp
  WHERE sp.employment_status = 'ACTIVE'
  ORDER BY sp.full_name ASC;
END;
$$;

-- Safe non-confidential staff label resolver for Receptionist transaction views
CREATE OR REPLACE FUNCTION public.get_transaction_staff_attributions(p_transaction_ids UUID[])
RETURNS TABLE (
  transaction_id UUID,
  staff_id UUID,
  employee_code TEXT,
  full_name TEXT,
  designation TEXT,
  assignment_role TEXT,
  allocation_percentage NUMERIC,
  attributed_amount NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  RETURN QUERY
  SELECT
    ssa.transaction_id,
    ssa.staff_id,
    sp.employee_code,
    sp.full_name,
    sp.designation,
    ssa.assignment_role,
    ssa.allocation_percentage,
    ssa.attributed_amount
  FROM public.staff_service_assignments ssa
  JOIN public.staff_profiles sp ON sp.id = ssa.staff_id
  JOIN public.transactions t ON t.id = ssa.transaction_id
  WHERE ssa.transaction_id = ANY(p_transaction_ids)
    AND (
      public.is_admin()
      OR (t.created_by = auth.uid() AND t.is_deleted = false)
    )
  ORDER BY ssa.assignment_role DESC, sp.full_name ASC;
END;
$$;

-- Internal helper: compute & sync salary row for one employee on one work date
-- NEVER modifies APPROVED or PAID rows automatically!
CREATE OR REPLACE FUNCTION public.recompute_single_staff_daily_salary(
  p_staff_id UUID,
  p_work_date DATE,
  p_allow_create BOOLEAN DEFAULT false
)
RETURNS public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.staff_daily_salary%ROWTYPE;
  v_setting public.staff_salary_settings%ROWTYPE;
  v_attendance_status TEXT;
  v_cust_count INTEGER := 0;
  v_svc_count INTEGER := 0;
  v_svc_value NUMERIC(12, 2) := 0;
  v_fixed NUMERIC(12, 2) := 0;
  v_cust_earn NUMERIC(12, 2) := 0;
  v_comm_pct NUMERIC(5, 2) := 0;
  v_comm_amt NUMERIC(12, 2) := 0;
  v_adj NUMERIC(12, 2) := 0;
  v_final NUMERIC(12, 2) := 0;
  v_result public.staff_daily_salary%ROWTYPE;
BEGIN
  SELECT * INTO v_existing
  FROM public.staff_daily_salary
  WHERE staff_id = p_staff_id
    AND work_date = p_work_date
  FOR UPDATE;

  IF v_existing.id IS NOT NULL AND v_existing.status IN ('APPROVED', 'PAID') THEN
    UPDATE public.staff_daily_salary
    SET needs_review = true
    WHERE id = v_existing.id
    RETURNING * INTO v_result;
    RETURN v_result;
  END IF;

  IF v_existing.id IS NULL AND NOT p_allow_create THEN
    RETURN NULL;
  END IF;

  -- Latest effective-dated salary configuration on or before p_work_date
  SELECT * INTO v_setting
  FROM public.staff_salary_settings
  WHERE staff_id = p_staff_id
    AND effective_from <= p_work_date
  ORDER BY effective_from DESC
  LIMIT 1;

  IF v_setting.id IS NULL THEN
    -- Fallback to earliest configured setting if created after work_date, else CUSTOM_DAILY 0
    SELECT * INTO v_setting
    FROM public.staff_salary_settings
    WHERE staff_id = p_staff_id
    ORDER BY effective_from ASC
    LIMIT 1;
  END IF;

  SELECT status INTO v_attendance_status
  FROM public.staff_daily_attendance
  WHERE staff_id = p_staff_id
    AND work_date = p_work_date;

  v_attendance_status := COALESCE(v_attendance_status, 'UNMARKED');

  -- Compute eligible customers & service value from non-deleted INCOME transactions
  SELECT
    COUNT(DISTINCT COALESCE(
      NULLIF(public.normalize_phone(t.customer_phone), ''),
      NULLIF(lower(trim(t.customer_name)), ''),
      t.id::text
    ))::INTEGER,
    COUNT(*)::INTEGER,
    COALESCE(SUM(ssa.attributed_amount), 0)
  INTO v_cust_count, v_svc_count, v_svc_value
  FROM public.staff_service_assignments ssa
  JOIN public.transactions t ON t.id = ssa.transaction_id
  WHERE ssa.staff_id = p_staff_id
    AND t.transaction_date = p_work_date
    AND t.transaction_type = 'INCOME'
    AND t.is_deleted = false;

  IF v_setting.id IS NOT NULL THEN
    IF v_setting.salary_method IN ('FIXED_DAILY', 'FIXED_PLUS_COMMISSION') THEN
      IF v_attendance_status = 'PRESENT' THEN
        v_fixed := v_setting.fixed_daily_amount;
      ELSIF v_attendance_status = 'HALF_DAY' THEN
        v_fixed := round(v_setting.fixed_daily_amount * 0.5, 2);
      ELSE
        v_fixed := 0;
      END IF;
    END IF;

    IF v_setting.salary_method = 'PER_CUSTOMER' THEN
      v_cust_earn := round(v_cust_count * v_setting.per_customer_amount, 2);
    END IF;

    IF v_setting.salary_method IN ('PERCENTAGE_COMMISSION', 'FIXED_PLUS_COMMISSION') THEN
      v_comm_pct := v_setting.commission_percentage;
      v_comm_amt := round(v_svc_value * v_comm_pct / 100.0, 2);
    END IF;
  END IF;

  v_adj := COALESCE(v_existing.adjustment_amount, 0);
  v_final := GREATEST(0, round(v_fixed + v_cust_earn + v_comm_amt + v_adj, 2));

  INSERT INTO public.staff_daily_salary (
    staff_id,
    work_date,
    salary_setting_id,
    salary_method,
    attendance_status,
    eligible_customer_count,
    completed_service_count,
    eligible_service_value,
    fixed_salary,
    customer_earnings,
    commission_percentage,
    commission_amount,
    adjustment_amount,
    adjustment_reason,
    final_payable_amount,
    status,
    needs_review
  ) VALUES (
    p_staff_id,
    p_work_date,
    v_setting.id,
    COALESCE(v_setting.salary_method, 'CUSTOM_DAILY'),
    v_attendance_status,
    v_cust_count,
    v_svc_count,
    v_svc_value,
    v_fixed,
    v_cust_earn,
    v_comm_pct,
    v_comm_amt,
    v_adj,
    v_existing.adjustment_reason,
    v_final,
    'PENDING',
    false
  )
  ON CONFLICT (staff_id, work_date) DO UPDATE
  SET salary_setting_id = EXCLUDED.salary_setting_id,
      salary_method = EXCLUDED.salary_method,
      attendance_status = EXCLUDED.attendance_status,
      eligible_customer_count = EXCLUDED.eligible_customer_count,
      completed_service_count = EXCLUDED.completed_service_count,
      eligible_service_value = EXCLUDED.eligible_service_value,
      fixed_salary = EXCLUDED.fixed_salary,
      customer_earnings = EXCLUDED.customer_earnings,
      commission_percentage = EXCLUDED.commission_percentage,
      commission_amount = EXCLUDED.commission_amount,
      final_payable_amount = GREATEST(0, round(
        EXCLUDED.fixed_salary + EXCLUDED.customer_earnings + EXCLUDED.commission_amount
        + public.staff_daily_salary.adjustment_amount,
        2
      )),
      needs_review = false
  RETURNING * INTO v_result;

  RETURN v_result;
END;
$$;

-- Internal helper: validate and write staff assignments for an INCOME transaction
CREATE OR REPLACE FUNCTION public._apply_transaction_staff_assignments(
  p_transaction_id UUID,
  p_work_date DATE,
  p_net_amount NUMERIC,
  p_assignments JSONB,
  p_require_active_staff BOOLEAN DEFAULT true
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_count INTEGER;
  v_idx INTEGER := 0;
  v_total_pct NUMERIC := 0;
  v_running_amt NUMERIC(12, 2) := 0;
  v_staff_id UUID;
  v_role TEXT;
  v_pct NUMERIC(5, 2);
  v_attr NUMERIC(12, 2);
  v_staff_status TEXT;
  v_old_staff RECORD;
BEGIN
  IF p_assignments IS NULL OR jsonb_typeof(p_assignments) <> 'array' OR jsonb_array_length(p_assignments) = 0 THEN
    RETURN;
  END IF;

  v_count := jsonb_array_length(p_assignments);

  -- Record previously attributed staff/dates to refresh unpaid salaries if removed
  CREATE TEMP TABLE IF NOT EXISTS _affected_staff_dates (
    staff_id UUID,
    work_date DATE
  ) ON COMMIT DROP;

  INSERT INTO _affected_staff_dates (staff_id, work_date)
  SELECT staff_id, work_date
  FROM public.staff_service_assignments
  WHERE transaction_id = p_transaction_id;

  -- Validate allocation sum = 100
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_assignments)
  LOOP
    v_pct := COALESCE((v_item->>'allocation_percentage')::numeric, 0);
    IF v_pct <= 0 OR v_pct > 100 THEN
      RAISE EXCEPTION 'Each staff allocation percentage must be greater than 0 and up to 100.';
    END IF;
    v_total_pct := v_total_pct + v_pct;
  END LOOP;

  IF round(v_total_pct, 2) <> 100.00 THEN
    RAISE EXCEPTION 'Total staff revenue allocation percentage must equal 100%% (got %%%).', round(v_total_pct, 2);
  END IF;

  DELETE FROM public.staff_service_assignments
  WHERE transaction_id = p_transaction_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_assignments)
  LOOP
    v_idx := v_idx + 1;
    v_staff_id := (v_item->>'staff_id')::uuid;
    v_role := COALESCE(NULLIF(v_item->>'assignment_role', ''), CASE WHEN v_idx = 1 THEN 'PRIMARY' ELSE 'ASSISTING' END);
    v_pct := (v_item->>'allocation_percentage')::numeric;

    IF v_role NOT IN ('PRIMARY', 'ASSISTING') THEN
      RAISE EXCEPTION 'Invalid assignment role.';
    END IF;

    SELECT employment_status INTO v_staff_status
    FROM public.staff_profiles
    WHERE id = v_staff_id;

    IF v_staff_status IS NULL THEN
      RAISE EXCEPTION 'Selected staff member does not exist.';
    END IF;

    IF p_require_active_staff AND v_staff_status <> 'ACTIVE' THEN
      -- Allow if staff was already assigned to this existing transaction
      IF NOT EXISTS (
        SELECT 1 FROM _affected_staff_dates a WHERE a.staff_id = v_staff_id
      ) THEN
        RAISE EXCEPTION 'Only active staff members can be newly assigned to transactions.';
      END IF;
    END IF;

    IF v_idx = v_count THEN
      v_attr := GREATEST(0, round(p_net_amount - v_running_amt, 2));
    ELSE
      v_attr := round(p_net_amount * v_pct / 100.0, 2);
      v_running_amt := v_running_amt + v_attr;
    END IF;

    INSERT INTO public.staff_service_assignments (
      transaction_id,
      staff_id,
      assignment_role,
      allocation_percentage,
      attributed_amount,
      work_date
    ) VALUES (
      p_transaction_id,
      v_staff_id,
      v_role,
      v_pct,
      v_attr,
      p_work_date
    );

    INSERT INTO _affected_staff_dates (staff_id, work_date)
    VALUES (v_staff_id, p_work_date);
  END LOOP;

  -- Safely refresh any existing salary snapshots (APPROVED/PAID will be flagged needs_review, PENDING recalculated)
  FOR v_old_staff IN SELECT DISTINCT staff_id, work_date FROM _affected_staff_dates
  LOOP
    PERFORM public.recompute_single_staff_daily_salary(v_old_staff.staff_id, v_old_staff.work_date, false);
  END LOOP;

  DELETE FROM _affected_staff_dates;
END;
$$;

-- ============================================================================
-- Atomic Income Entry + Staff Assignment RPC
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_income_with_assignments(
  p_category_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_service_name TEXT,
  p_description TEXT,
  p_gross_amount NUMERIC,
  p_discount_amount NUMERIC,
  p_payment_method TEXT,
  p_transaction_date DATE,
  p_notes TEXT,
  p_idempotency_key UUID,
  p_staff_assignments JSONB DEFAULT '[]'::jsonb
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_active_staff_count INTEGER;
  v_gross NUMERIC(12, 2);
  v_discount NUMERIC(12, 2);
  v_net_amount NUMERIC(12, 2);
  v_tx public.transactions%ROWTYPE;
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  v_gross := round(COALESCE(p_gross_amount, 0), 2);
  v_discount := round(COALESCE(p_discount_amount, 0), 2);

  IF v_gross <= 0 THEN
    RAISE EXCEPTION 'Service amount must be greater than zero.';
  END IF;
  IF v_discount < 0 OR v_discount >= v_gross THEN
    RAISE EXCEPTION 'Discount must be between 0 and less than service amount.';
  END IF;

  v_net_amount := round(v_gross - v_discount, 2);

  SELECT COUNT(*) INTO v_active_staff_count
  FROM public.staff_profiles
  WHERE employment_status = 'ACTIVE';

  IF v_active_staff_count > 0 AND (
    p_staff_assignments IS NULL
    OR jsonb_typeof(p_staff_assignments) <> 'array'
    OR jsonb_array_length(p_staff_assignments) = 0
  ) THEN
    RAISE EXCEPTION 'Please assign an active staff member for this service.';
  END IF;

  INSERT INTO public.transactions (
    transaction_number,
    transaction_type,
    category_id,
    customer_name,
    customer_phone,
    service_name,
    description,
    gross_amount,
    discount_amount,
    amount,
    payment_method,
    transaction_date,
    notes,
    idempotency_key,
    created_by
  ) VALUES (
    'PENDING',
    'INCOME',
    p_category_id,
    NULLIF(trim(COALESCE(p_customer_name, '')), ''),
    NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
    NULLIF(trim(COALESCE(p_service_name, '')), ''),
    trim(p_description),
    v_gross,
    v_discount,
    v_net_amount,
    p_payment_method,
    p_transaction_date,
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    p_idempotency_key,
    auth.uid()
  )
  RETURNING * INTO v_tx;

  IF p_staff_assignments IS NOT NULL AND jsonb_array_length(p_staff_assignments) > 0 THEN
    PERFORM public._apply_transaction_staff_assignments(
      v_tx.id,
      v_tx.transaction_date,
      v_tx.amount,
      p_staff_assignments,
      true
    );
  END IF;

  RETURN v_tx;
END;
$$;

-- ============================================================================
-- Extend Existing Approval & Admin Edit / Soft-Delete Workflows Safely
-- ============================================================================

CREATE OR REPLACE FUNCTION public.before_insert_approval_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_assignments JSONB;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is disabled or inactive.';
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = NEW.transaction_id;

  IF v_tx.id IS NULL THEN
    RAISE EXCEPTION 'Transaction not found.';
  END IF;

  IF v_tx.is_deleted THEN
    RAISE EXCEPTION 'Cannot request changes on a deleted transaction.';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    IF public.is_receptionist() AND v_tx.created_by <> auth.uid() THEN
      RAISE EXCEPTION 'You can only submit requests for your own transactions.';
    END IF;
    NEW.requested_by := auth.uid();
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'staff_id', staff_id,
    'assignment_role', assignment_role,
    'allocation_percentage', allocation_percentage,
    'attributed_amount', attributed_amount
  ) ORDER BY assignment_role DESC), '[]'::jsonb)
  INTO v_assignments
  FROM public.staff_service_assignments
  WHERE transaction_id = v_tx.id;

  NEW.status := 'PENDING';
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.rejection_reason := NULL;
  NEW.original_data := jsonb_build_object(
    'transaction_number', v_tx.transaction_number,
    'transaction_type', v_tx.transaction_type,
    'category_id', v_tx.category_id,
    'customer_name', v_tx.customer_name,
    'customer_phone', v_tx.customer_phone,
    'service_name', v_tx.service_name,
    'description', v_tx.description,
    'gross_amount', v_tx.gross_amount,
    'discount_amount', v_tx.discount_amount,
    'amount', v_tx.amount,
    'payment_method', v_tx.payment_method,
    'transaction_date', v_tx.transaction_date,
    'notes', v_tx.notes,
    'staff_assignments', v_assignments
  );

  IF NEW.request_type = 'DELETE' THEN
    NEW.requested_data := NULL;
  ELSIF NEW.requested_data IS NULL THEN
    RAISE EXCEPTION 'Edit requests must include proposed changes.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.review_approval_request(
  p_request_id UUID,
  p_decision TEXT,
  p_rejection_reason TEXT DEFAULT NULL
)
RETURNS public.approval_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.approval_requests%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
  v_tx_updated public.transactions%ROWTYPE;
  v_updated_req public.approval_requests%ROWTYPE;
  v_cat_id UUID;
  v_cat_type TEXT;
  v_amount NUMERIC;
  v_gross NUMERIC;
  v_discount NUMERIC;
  v_payment_method TEXT;
  v_tx_date DATE;
  v_description TEXT;
  v_assign_rec RECORD;
  v_running NUMERIC(12, 2) := 0;
  v_total_assign INTEGER := 0;
  v_idx INTEGER := 0;
  v_attr NUMERIC(12, 2);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only active Admins can review approval requests.';
  END IF;

  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Decision must be APPROVED or REJECTED.';
  END IF;

  SELECT * INTO v_req
  FROM public.approval_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Approval request not found.';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'This request has already been reviewed (%).', v_req.status;
  END IF;

  IF v_req.requested_by = auth.uid() THEN
    RAISE EXCEPTION 'Self-approval is not permitted.';
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = v_req.transaction_id
  FOR UPDATE;

  IF v_tx.id IS NULL THEN
    RAISE EXCEPTION 'Target transaction no longer exists.';
  END IF;

  IF v_tx.is_deleted THEN
    RAISE EXCEPTION 'Target transaction is already deleted.';
  END IF;

  IF p_decision = 'REJECTED' THEN
    IF trim(COALESCE(p_rejection_reason, '')) = '' THEN
      RAISE EXCEPTION 'Rejection reason is required.';
    END IF;

    UPDATE public.approval_requests
    SET status = 'REJECTED',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        rejection_reason = trim(p_rejection_reason)
    WHERE id = p_request_id
    RETURNING * INTO v_updated_req;

    PERFORM public.write_audit_log(
      auth.uid(),
      'APPROVAL_REQUEST_REJECTED',
      'APPROVAL_REQUEST',
      v_updated_req.id::text,
      jsonb_build_object('status', 'PENDING'),
      jsonb_build_object('status', 'REJECTED', 'rejection_reason', v_updated_req.rejection_reason),
      jsonb_build_object('transaction_id', v_tx.id, 'transaction_number', v_tx.transaction_number)
    );

    RETURN v_updated_req;
  END IF;

  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_req.request_type = 'EDIT' THEN
    v_cat_id := COALESCE((v_req.requested_data->>'category_id')::uuid, v_tx.category_id);
    v_gross := CASE
      WHEN v_req.requested_data ? 'gross_amount' AND NULLIF(v_req.requested_data->>'gross_amount', '') IS NOT NULL
        THEN (v_req.requested_data->>'gross_amount')::numeric
      ELSE v_tx.gross_amount
    END;
    v_discount := CASE
      WHEN v_req.requested_data ? 'discount_amount' AND NULLIF(v_req.requested_data->>'discount_amount', '') IS NOT NULL
        THEN (v_req.requested_data->>'discount_amount')::numeric
      ELSE v_tx.discount_amount
    END;
    v_amount := COALESCE((v_req.requested_data->>'amount')::numeric, v_tx.amount);
    IF v_gross IS NOT NULL THEN
      v_amount := round(v_gross - COALESCE(v_discount, 0), 2);
    END IF;

    v_payment_method := COALESCE(v_req.requested_data->>'payment_method', v_tx.payment_method);
    v_tx_date := COALESCE((v_req.requested_data->>'transaction_date')::date, v_tx.transaction_date);
    v_description := COALESCE(NULLIF(trim(v_req.requested_data->>'description'), ''), v_tx.description);

    IF v_amount <= 0 THEN
      RAISE EXCEPTION 'Approved amount must be greater than zero.';
    END IF;

    SELECT category_type INTO v_cat_type FROM public.categories WHERE id = v_cat_id;
    IF v_cat_type IS NULL OR v_cat_type <> v_tx.transaction_type THEN
      RAISE EXCEPTION 'Proposed category is incompatible with transaction type.';
    END IF;

    UPDATE public.transactions
    SET category_id = v_cat_id,
        customer_name = CASE
          WHEN v_req.requested_data ? 'customer_name' THEN NULLIF(trim(v_req.requested_data->>'customer_name'), '')
          ELSE customer_name
        END,
        customer_phone = CASE
          WHEN v_req.requested_data ? 'customer_phone' THEN NULLIF(trim(v_req.requested_data->>'customer_phone'), '')
          ELSE customer_phone
        END,
        service_name = CASE
          WHEN v_req.requested_data ? 'service_name' THEN NULLIF(trim(v_req.requested_data->>'service_name'), '')
          ELSE service_name
        END,
        description = v_description,
        gross_amount = v_gross,
        discount_amount = COALESCE(v_discount, 0),
        amount = v_amount,
        payment_method = v_payment_method,
        transaction_date = v_tx_date,
        notes = CASE
          WHEN v_req.requested_data ? 'notes' THEN NULLIF(trim(v_req.requested_data->>'notes'), '')
          ELSE notes
        END,
        updated_by = auth.uid(),
        updated_at = now()
    WHERE id = v_tx.id
    RETURNING * INTO v_tx_updated;

    -- Sync staff assignments & unpaid salary snapshots safely
    IF v_tx_updated.transaction_type = 'INCOME' THEN
      IF v_req.requested_data ? 'staff_assignments'
         AND jsonb_typeof(v_req.requested_data->'staff_assignments') = 'array'
         AND jsonb_array_length(v_req.requested_data->'staff_assignments') > 0 THEN
        -- Refresh old date salaries first if date moved
        IF v_tx.transaction_date <> v_tx_updated.transaction_date THEN
          FOR v_assign_rec IN
            SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_tx.id
          LOOP
            PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false);
          END LOOP;
        END IF;

        PERFORM public._apply_transaction_staff_assignments(
          v_tx_updated.id,
          v_tx_updated.transaction_date,
          v_tx_updated.amount,
          v_req.requested_data->'staff_assignments',
          false
        );
      ELSE
        -- Recalculate attributed amounts & work_date on existing assignments
        SELECT COUNT(*) INTO v_total_assign
        FROM public.staff_service_assignments
        WHERE transaction_id = v_tx_updated.id;

        IF v_total_assign > 0 THEN
          v_idx := 0;
          v_running := 0;
          FOR v_assign_rec IN
            SELECT id, staff_id, allocation_percentage
            FROM public.staff_service_assignments
            WHERE transaction_id = v_tx_updated.id
            ORDER BY assignment_role DESC, created_at ASC
          LOOP
            v_idx := v_idx + 1;
            IF v_idx = v_total_assign THEN
              v_attr := GREATEST(0, round(v_tx_updated.amount - v_running, 2));
            ELSE
              v_attr := round(v_tx_updated.amount * v_assign_rec.allocation_percentage / 100.0, 2);
              v_running := v_running + v_attr;
            END IF;

            UPDATE public.staff_service_assignments
            SET attributed_amount = v_attr,
                work_date = v_tx_updated.transaction_date
            WHERE id = v_assign_rec.id;

            IF v_tx.transaction_date <> v_tx_updated.transaction_date THEN
              PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false);
            END IF;
            PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx_updated.transaction_date, false);
          END LOOP;
        END IF;
      END IF;
    END IF;

    PERFORM public.write_audit_log(
      auth.uid(),
      'TRANSACTION_EDITED_BY_APPROVAL',
      'TRANSACTION',
      v_tx.id::text,
      to_jsonb(v_tx),
      to_jsonb(v_tx_updated),
      jsonb_build_object(
        'approval_request_id', v_req.id,
        'requested_by', v_req.requested_by,
        'transaction_number', v_tx.transaction_number
      )
    );

  ELSIF v_req.request_type = 'DELETE' THEN
    UPDATE public.transactions
    SET is_deleted = true,
        deleted_by = auth.uid(),
        deleted_at = now(),
        updated_by = auth.uid(),
        updated_at = now()
    WHERE id = v_tx.id
    RETURNING * INTO v_tx_updated;

    FOR v_assign_rec IN
      SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_tx.id
    LOOP
      PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false);
    END LOOP;

    PERFORM public.write_audit_log(
      auth.uid(),
      'TRANSACTION_DELETED_BY_APPROVAL',
      'TRANSACTION',
      v_tx.id::text,
      to_jsonb(v_tx),
      to_jsonb(v_tx_updated),
      jsonb_build_object(
        'approval_request_id', v_req.id,
        'requested_by', v_req.requested_by,
        'transaction_number', v_tx.transaction_number
      )
    );
  END IF;

  UPDATE public.approval_requests
  SET status = 'APPROVED',
      reviewed_by = auth.uid(),
      reviewed_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_updated_req;

  PERFORM public.write_audit_log(
    auth.uid(),
    'APPROVAL_REQUEST_APPROVED',
    'APPROVAL_REQUEST',
    v_updated_req.id::text,
    jsonb_build_object('status', 'PENDING'),
    jsonb_build_object('status', 'APPROVED', 'request_type', v_req.request_type),
    jsonb_build_object('transaction_id', v_tx.id, 'transaction_number', v_tx.transaction_number)
  );

  RETURN v_updated_req;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_soft_delete_transaction(
  p_transaction_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.transactions%ROWTYPE;
  v_new public.transactions%ROWTYPE;
  v_assign RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can delete transactions.';
  END IF;

  SELECT * INTO v_old
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Transaction not found.';
  END IF;

  IF v_old.is_deleted THEN
    RAISE EXCEPTION 'Transaction is already deleted.';
  END IF;

  PERFORM set_config('app.audit_handled', 'true', true);

  UPDATE public.transactions
  SET is_deleted = true,
      deleted_by = auth.uid(),
      deleted_at = now(),
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id = p_transaction_id
  RETURNING * INTO v_new;

  FOR v_assign IN
    SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = p_transaction_id
  LOOP
    PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false);
  END LOOP;

  PERFORM public.write_audit_log(
    auth.uid(),
    'TRANSACTION_SOFT_DELETED',
    'TRANSACTION',
    v_new.id::text,
    to_jsonb(v_old),
    to_jsonb(v_new),
    jsonb_build_object(
      'transaction_number', v_new.transaction_number,
      'reason', COALESCE(NULLIF(trim(p_reason), ''), 'Direct Admin deletion')
    )
  );

  RETURN v_new;
END;
$$;

-- Admin Direct Edit Transaction with Staff Assignment Sync
CREATE OR REPLACE FUNCTION public.admin_update_transaction_with_staff(
  p_transaction_id UUID,
  p_category_id UUID,
  p_customer_name TEXT,
  p_customer_phone TEXT,
  p_service_name TEXT,
  p_description TEXT,
  p_gross_amount NUMERIC,
  p_discount_amount NUMERIC,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_transaction_date DATE,
  p_notes TEXT,
  p_staff_assignments JSONB DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.transactions%ROWTYPE;
  v_new public.transactions%ROWTYPE;
  v_net NUMERIC(12, 2);
  v_assign RECORD;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can update transactions.';
  END IF;

  SELECT * INTO v_old
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF v_old.id IS NULL OR v_old.is_deleted THEN
    RAISE EXCEPTION 'Active transaction not found.';
  END IF;

  IF p_gross_amount IS NOT NULL THEN
    IF p_gross_amount <= 0 OR COALESCE(p_discount_amount, 0) < 0 OR COALESCE(p_discount_amount, 0) >= p_gross_amount THEN
      RAISE EXCEPTION 'Invalid service amount or discount.';
    END IF;
    v_net := round(p_gross_amount - COALESCE(p_discount_amount, 0), 2);
  ELSE
    v_net := round(p_amount, 2);
  END IF;

  IF v_net <= 0 THEN
    RAISE EXCEPTION 'Final amount must be greater than zero.';
  END IF;

  UPDATE public.transactions
  SET category_id = p_category_id,
      customer_name = NULLIF(trim(COALESCE(p_customer_name, '')), ''),
      customer_phone = NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
      service_name = NULLIF(trim(COALESCE(p_service_name, '')), ''),
      description = trim(p_description),
      gross_amount = p_gross_amount,
      discount_amount = COALESCE(p_discount_amount, 0),
      amount = v_net,
      payment_method = p_payment_method,
      transaction_date = p_transaction_date,
      notes = NULLIF(trim(COALESCE(p_notes, '')), ''),
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id = p_transaction_id
  RETURNING * INTO v_new;

  IF v_new.transaction_type = 'INCOME' THEN
    IF p_staff_assignments IS NULL THEN
      -- Preserve existing staff assignments while syncing net amount & work_date
      DECLARE
        v_assign_total INTEGER;
        v_idx INTEGER := 0;
        v_running NUMERIC(12, 2) := 0;
        v_attr NUMERIC(12, 2);
      BEGIN
        SELECT COUNT(*) INTO v_assign_total
        FROM public.staff_service_assignments
        WHERE transaction_id = v_new.id;

        IF v_assign_total > 0 THEN
          FOR v_assign IN
            SELECT id, staff_id, allocation_percentage
            FROM public.staff_service_assignments
            WHERE transaction_id = v_new.id
            ORDER BY assignment_role DESC, created_at ASC
          LOOP
            v_idx := v_idx + 1;
            IF v_idx = v_assign_total THEN
              v_attr := GREATEST(0, round(v_new.amount - v_running, 2));
            ELSE
              v_attr := round(v_new.amount * v_assign.allocation_percentage / 100.0, 2);
              v_running := v_running + v_attr;
            END IF;

            UPDATE public.staff_service_assignments
            SET attributed_amount = v_attr,
                work_date = v_new.transaction_date
            WHERE id = v_assign.id;

            IF v_old.transaction_date <> v_new.transaction_date THEN
              PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false);
            END IF;
            PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_new.transaction_date, false);
          END LOOP;
        END IF;
      END;
    ELSIF jsonb_typeof(p_staff_assignments) = 'array' AND jsonb_array_length(p_staff_assignments) = 0 THEN
      -- Admin explicitly cleared staff assignments: delete rows & recompute affected salaries
      FOR v_assign IN
        SELECT DISTINCT staff_id, work_date
        FROM public.staff_service_assignments
        WHERE transaction_id = v_new.id
      LOOP
        DELETE FROM public.staff_service_assignments
        WHERE transaction_id = v_new.id AND staff_id = v_assign.staff_id;
        PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_assign.work_date, false);
      END LOOP;
    ELSE
      IF v_old.transaction_date <> v_new.transaction_date THEN
        FOR v_assign IN
          SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_new.id
        LOOP
          PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false);
        END LOOP;
      END IF;

      PERFORM public._apply_transaction_staff_assignments(
        v_new.id,
        v_new.transaction_date,
        v_new.amount,
        p_staff_assignments,
        false
      );
    END IF;
  END IF;

  RETURN v_new;
END;
$$;

-- ============================================================================
-- Staff Performance & Analytics RPCs (Admin-Only)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_staff_performance_summary(
  p_start_date DATE,
  p_end_date DATE,
  p_staff_id UUID DEFAULT NULL,
  p_category_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_week_start DATE := date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_month_start DATE := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_days INTEGER := GREATEST(1, (p_end_date - p_start_date + 1));
  v_staff_rows JSONB;
  v_daily_trend JSONB;
  v_category_breakdown JSONB;
  v_payment_breakdown JSONB;
  v_totals JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can view staff performance reports.';
  END IF;

  WITH filtered_tx AS (
    SELECT
      ssa.staff_id,
      t.id AS tx_id,
      t.transaction_number,
      t.transaction_date,
      t.category_id,
      c.name AS category_name,
      t.payment_method,
      COALESCE(
        NULLIF(public.normalize_phone(t.customer_phone), ''),
        NULLIF(lower(trim(t.customer_name)), ''),
        t.id::text
      ) AS customer_key,
      round(COALESCE(t.gross_amount, t.amount) * ssa.allocation_percentage / 100.0, 2) AS attr_gross,
      round(COALESCE(t.discount_amount, 0) * ssa.allocation_percentage / 100.0, 2) AS attr_discount,
      ssa.attributed_amount AS attr_net
    FROM public.staff_service_assignments ssa
    JOIN public.transactions t ON t.id = ssa.transaction_id
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND (p_staff_id IS NULL OR ssa.staff_id = p_staff_id)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
  ),
  range_tx AS (
    SELECT * FROM filtered_tx WHERE transaction_date BETWEEN p_start_date AND p_end_date
  )
  SELECT jsonb_build_object(
    'unique_customers', (SELECT COUNT(DISTINCT customer_key) FROM range_tx),
    'completed_services', (SELECT COUNT(DISTINCT tx_id) FROM range_tx),
    'gross_revenue', (SELECT COALESCE(SUM(attr_gross), 0) FROM range_tx),
    'total_discounts', (SELECT COALESCE(SUM(attr_discount), 0) FROM range_tx),
    'net_revenue', (SELECT COALESCE(SUM(attr_net), 0) FROM range_tx),
    'active_staff_count', (SELECT COUNT(*) FROM public.staff_profiles WHERE employment_status = 'ACTIVE')
  ) INTO v_totals;

  WITH filtered_tx AS (
    SELECT
      ssa.staff_id,
      t.id AS tx_id,
      t.transaction_date,
      t.category_id,
      t.payment_method,
      COALESCE(
        NULLIF(public.normalize_phone(t.customer_phone), ''),
        NULLIF(lower(trim(t.customer_name)), ''),
        t.id::text
      ) AS customer_key,
      round(COALESCE(t.gross_amount, t.amount) * ssa.allocation_percentage / 100.0, 2) AS attr_gross,
      round(COALESCE(t.discount_amount, 0) * ssa.allocation_percentage / 100.0, 2) AS attr_discount,
      ssa.attributed_amount AS attr_net
    FROM public.staff_service_assignments ssa
    JOIN public.transactions t ON t.id = ssa.transaction_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
  )
  SELECT COALESCE(jsonb_agg(row_to_json(sr) ORDER BY sr.net_revenue DESC, sr.full_name ASC), '[]'::jsonb)
  INTO v_staff_rows
  FROM (
    SELECT
      sp.id AS staff_id,
      sp.employee_code,
      sp.full_name,
      sp.designation,
      sp.employment_status,
      COUNT(DISTINCT ft.customer_key) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date) AS unique_customers,
      COUNT(ft.tx_id) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date) AS completed_services,
      COALESCE(SUM(ft.attr_gross) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date), 0) AS gross_revenue,
      COALESCE(SUM(ft.attr_discount) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date), 0) AS total_discounts,
      COALESCE(SUM(ft.attr_net) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date), 0) AS net_revenue,
      COALESCE(SUM(ft.attr_net) FILTER (WHERE ft.transaction_date = v_today), 0) AS daily_revenue,
      COALESCE(SUM(ft.attr_net) FILTER (WHERE ft.transaction_date >= v_week_start AND ft.transaction_date <= v_today), 0) AS weekly_revenue,
      COALESCE(SUM(ft.attr_net) FILTER (WHERE ft.transaction_date >= v_month_start AND ft.transaction_date <= v_today), 0) AS monthly_revenue,
      CASE
        WHEN COUNT(DISTINCT ft.customer_key) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date) > 0
          THEN round(
            COALESCE(SUM(ft.attr_net) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date), 0)
            / COUNT(DISTINCT ft.customer_key) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date),
            2
          )
        ELSE 0
      END AS avg_service_per_customer,
      round(
        (COUNT(DISTINCT ft.customer_key) FILTER (WHERE ft.transaction_date BETWEEN p_start_date AND p_end_date))::numeric
        / v_days,
        2
      ) AS avg_customers_per_day
    FROM public.staff_profiles sp
    LEFT JOIN filtered_tx ft ON ft.staff_id = sp.id
    WHERE (p_staff_id IS NULL OR sp.id = p_staff_id)
    GROUP BY sp.id, sp.employee_code, sp.full_name, sp.designation, sp.employment_status
  ) sr;

  SELECT COALESCE(jsonb_agg(row_to_json(dt) ORDER BY dt.date), '[]'::jsonb)
  INTO v_daily_trend
  FROM (
    SELECT
      d::date AS date,
      COUNT(DISTINCT sa.customer_key) AS customers,
      COUNT(DISTINCT sa.tx_id) AS services,
      COALESCE(SUM(sa.attributed_amount), 0) AS revenue
    FROM generate_series(p_start_date, p_end_date, interval '1 day') AS d
    LEFT JOIN (
      SELECT
        t.id AS tx_id,
        t.transaction_date,
        ssa.attributed_amount,
        COALESCE(
          NULLIF(public.normalize_phone(t.customer_phone), ''),
          NULLIF(lower(trim(t.customer_name)), ''),
          t.id::text
        ) AS customer_key
      FROM public.staff_service_assignments ssa
      JOIN public.transactions t ON t.id = ssa.transaction_id
      WHERE t.is_deleted = false
        AND t.transaction_type = 'INCOME'
        AND t.transaction_date BETWEEN p_start_date AND p_end_date
        AND (p_staff_id IS NULL OR ssa.staff_id = p_staff_id)
        AND (p_category_id IS NULL OR t.category_id = p_category_id)
    ) sa ON sa.transaction_date = d::date
    GROUP BY d::date
  ) dt;

  SELECT COALESCE(jsonb_agg(row_to_json(cb) ORDER BY cb.revenue DESC), '[]'::jsonb)
  INTO v_category_breakdown
  FROM (
    SELECT
      sp.full_name AS staff_name,
      c.name AS category_name,
      COUNT(*) AS services,
      COALESCE(SUM(ssa.attributed_amount), 0) AS revenue
    FROM public.staff_service_assignments ssa
    JOIN public.staff_profiles sp ON sp.id = ssa.staff_id
    JOIN public.transactions t ON t.id = ssa.transaction_id
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_staff_id IS NULL OR ssa.staff_id = p_staff_id)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
    GROUP BY sp.full_name, c.name
  ) cb;

  SELECT COALESCE(jsonb_agg(row_to_json(pb) ORDER BY pb.revenue DESC), '[]'::jsonb)
  INTO v_payment_breakdown
  FROM (
    SELECT
      sp.full_name AS staff_name,
      t.payment_method AS method,
      COUNT(*) AS services,
      COALESCE(SUM(ssa.attributed_amount), 0) AS revenue
    FROM public.staff_service_assignments ssa
    JOIN public.staff_profiles sp ON sp.id = ssa.staff_id
    JOIN public.transactions t ON t.id = ssa.transaction_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_staff_id IS NULL OR ssa.staff_id = p_staff_id)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
    GROUP BY sp.full_name, t.payment_method
  ) pb;

  RETURN jsonb_build_object(
    'start_date', p_start_date,
    'end_date', p_end_date,
    'totals', v_totals,
    'staff', v_staff_rows,
    'daily_trend', v_daily_trend,
    'category_breakdown', v_category_breakdown,
    'payment_breakdown', v_payment_breakdown
  );
END;
$$;

-- Individual Staff Profile Deep Analytics + Date-wise Earnings + History
CREATE OR REPLACE FUNCTION public.get_staff_profile_analytics(
  p_staff_id UUID,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_week_start DATE := date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_month_start DATE := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_range_start DATE := COALESCE(p_start_date, v_month_start);
  v_range_end DATE := COALESCE(p_end_date, v_today);
  v_staff JSONB;
  v_kpis JSONB;
  v_services JSONB;
  v_date_rows JSONB;
  v_customers JSONB;
  v_salaries JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can inspect individual staff performance.';
  END IF;

  SELECT to_jsonb(sp) INTO v_staff
  FROM public.staff_profiles sp
  WHERE sp.id = p_staff_id;

  IF v_staff IS NULL THEN
    RAISE EXCEPTION 'Staff profile not found.';
  END IF;

  SELECT jsonb_build_object(
    'daily_customers', COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)) FILTER (WHERE t.transaction_date = v_today),
    'daily_services', COUNT(t.id) FILTER (WHERE t.transaction_date = v_today),
    'daily_revenue', COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.transaction_date = v_today), 0),
    'weekly_revenue', COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.transaction_date >= v_week_start AND t.transaction_date <= v_today), 0),
    'monthly_revenue', COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.transaction_date >= v_month_start AND t.transaction_date <= v_today), 0),
    'total_revenue', COALESCE(SUM(ssa.attributed_amount), 0),
    'range_customers', COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end),
    'range_services', COUNT(t.id) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end),
    'range_revenue', COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end), 0),
    'avg_customer_value', CASE
      WHEN COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end) > 0
        THEN round(
          COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end), 0)
          / COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)) FILTER (WHERE t.transaction_date BETWEEN v_range_start AND v_range_end),
          2
        )
      ELSE 0
    END
  ) INTO v_kpis
  FROM public.staff_service_assignments ssa
  JOIN public.transactions t ON t.id = ssa.transaction_id
  WHERE ssa.staff_id = p_staff_id
    AND t.is_deleted = false
    AND t.transaction_type = 'INCOME';

  SELECT COALESCE(jsonb_agg(row_to_json(sv) ORDER BY sv.revenue DESC), '[]'::jsonb)
  INTO v_services
  FROM (
    SELECT
      c.name AS category_name,
      COUNT(*) AS services,
      COALESCE(SUM(ssa.attributed_amount), 0) AS revenue
    FROM public.staff_service_assignments ssa
    JOIN public.transactions t ON t.id = ssa.transaction_id
    JOIN public.categories c ON c.id = t.category_id
    WHERE ssa.staff_id = p_staff_id
      AND t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    GROUP BY c.name
  ) sv;

  SELECT COALESCE(jsonb_agg(row_to_json(dr) ORDER BY dr.work_date DESC), '[]'::jsonb)
  INTO v_date_rows
  FROM (
    SELECT
      d.work_date,
      COALESCE(tx.customers, 0) AS customers,
      COALESCE(tx.services, 0) AS services,
      COALESCE(tx.service_value, 0) AS service_value,
      COALESCE(sds.final_payable_amount, 0) AS earnings,
      COALESCE(sds.status, 'NOT_CALCULATED') AS salary_status
    FROM (
      SELECT DISTINCT transaction_date AS work_date
      FROM public.staff_service_assignments ssa
      JOIN public.transactions t ON t.id = ssa.transaction_id
      WHERE ssa.staff_id = p_staff_id
        AND t.is_deleted = false
        AND t.transaction_type = 'INCOME'
        AND t.transaction_date BETWEEN v_range_start AND v_range_end
      UNION
      SELECT work_date
      FROM public.staff_daily_salary
      WHERE staff_id = p_staff_id
        AND work_date BETWEEN v_range_start AND v_range_end
    ) d
    LEFT JOIN (
      SELECT
        t.transaction_date,
        COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)) AS customers,
        COUNT(*) AS services,
        COALESCE(SUM(ssa.attributed_amount), 0) AS service_value
      FROM public.staff_service_assignments ssa
      JOIN public.transactions t ON t.id = ssa.transaction_id
      WHERE ssa.staff_id = p_staff_id
        AND t.is_deleted = false
        AND t.transaction_type = 'INCOME'
        AND t.transaction_date BETWEEN v_range_start AND v_range_end
      GROUP BY t.transaction_date
    ) tx ON tx.transaction_date = d.work_date
    LEFT JOIN public.staff_daily_salary sds
      ON sds.staff_id = p_staff_id
      AND sds.work_date = d.work_date
  ) dr;

  SELECT COALESCE(jsonb_agg(row_to_json(ch) ORDER BY ch.transaction_date DESC, ch.created_at DESC), '[]'::jsonb)
  INTO v_customers
  FROM (
    SELECT
      t.id,
      t.transaction_number,
      t.transaction_date,
      t.created_at,
      t.customer_name,
      t.customer_phone,
      c.name AS category_name,
      t.service_name,
      t.description,
      t.amount AS transaction_amount,
      ssa.assignment_role,
      ssa.allocation_percentage,
      ssa.attributed_amount,
      t.payment_method
    FROM public.staff_service_assignments ssa
    JOIN public.transactions t ON t.id = ssa.transaction_id
    JOIN public.categories c ON c.id = t.category_id
    WHERE ssa.staff_id = p_staff_id
      AND t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    ORDER BY t.transaction_date DESC, t.created_at DESC
    LIMIT 100
  ) ch;

  SELECT COALESCE(jsonb_agg(row_to_json(sh) ORDER BY sh.work_date DESC), '[]'::jsonb)
  INTO v_salaries
  FROM (
    SELECT
      sds.*,
      ssp.payment_method,
      ssp.payment_date,
      ssp.paid_amount,
      ssp.expense_transaction_id
    FROM public.staff_daily_salary sds
    LEFT JOIN public.staff_salary_payments ssp ON ssp.daily_salary_id = sds.id
    WHERE sds.staff_id = p_staff_id
    ORDER BY sds.work_date DESC
    LIMIT 60
  ) sh;

  RETURN jsonb_build_object(
    'staff', v_staff,
    'range_start', v_range_start,
    'range_end', v_range_end,
    'kpis', v_kpis,
    'service_breakdown', v_services,
    'date_rows', v_date_rows,
    'customer_history', v_customers,
    'salary_history', v_salaries
  );
END;
$$;

-- ============================================================================
-- Attendance, Salary Calculation, Approval, Payout & Correction RPCs
-- ============================================================================

CREATE OR REPLACE FUNCTION public.upsert_staff_daily_attendance(
  p_staff_id UUID,
  p_work_date DATE,
  p_status TEXT,
  p_notes TEXT DEFAULT NULL
)
RETURNS public.staff_daily_attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.staff_daily_attendance%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can mark staff attendance.';
  END IF;

  IF p_status NOT IN ('PRESENT', 'HALF_DAY', 'ABSENT', 'LEAVE') THEN
    RAISE EXCEPTION 'Invalid attendance status.';
  END IF;

  INSERT INTO public.staff_daily_attendance (
    staff_id, work_date, status, notes, confirmed_by
  ) VALUES (
    p_staff_id, p_work_date, p_status, NULLIF(trim(COALESCE(p_notes, '')), ''), auth.uid()
  )
  ON CONFLICT (staff_id, work_date) DO UPDATE
  SET status = EXCLUDED.status,
      notes = EXCLUDED.notes,
      confirmed_by = auth.uid(),
      updated_at = now()
  RETURNING * INTO v_row;

  -- Refresh unpaid PENDING salary if one exists for that date
  PERFORM public.recompute_single_staff_daily_salary(p_staff_id, p_work_date, false);

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.bulk_mark_staff_attendance(
  p_work_date DATE,
  p_staff_ids UUID[],
  p_status TEXT DEFAULT 'PRESENT'
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can bulk mark staff attendance.';
  END IF;

  FOREACH v_id IN ARRAY p_staff_ids
  LOOP
    PERFORM public.upsert_staff_daily_attendance(v_id, p_work_date, p_status, NULL);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.calculate_staff_daily_salaries(
  p_work_date DATE,
  p_staff_id UUID DEFAULT NULL
)
RETURNS SETOF public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff RECORD;
  v_sal public.staff_daily_salary%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can calculate staff salaries.';
  END IF;

  FOR v_staff IN
    SELECT DISTINCT sp.id
    FROM public.staff_profiles sp
    WHERE (p_staff_id IS NULL OR sp.id = p_staff_id)
      AND (
        sp.employment_status = 'ACTIVE'
        OR EXISTS (
          SELECT 1 FROM public.staff_service_assignments ssa
          JOIN public.transactions t ON t.id = ssa.transaction_id
          WHERE ssa.staff_id = sp.id AND t.transaction_date = p_work_date AND t.is_deleted = false
        )
        OR EXISTS (
          SELECT 1 FROM public.staff_daily_salary sds
          WHERE sds.staff_id = sp.id AND sds.work_date = p_work_date
        )
      )
  LOOP
    SELECT * INTO v_sal FROM public.recompute_single_staff_daily_salary(v_staff.id, p_work_date, true);
    IF v_sal.id IS NOT NULL THEN
      RETURN NEXT v_sal;
    END IF;
  END LOOP;
  RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_staff_daily_salary(
  p_daily_salary_id UUID,
  p_adjustment_amount NUMERIC,
  p_reason TEXT,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.staff_daily_salary%ROWTYPE;
  v_new public.staff_daily_salary%ROWTYPE;
  v_clean_reason TEXT;
  v_base NUMERIC(12, 2);
  v_final NUMERIC(12, 2);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can adjust daily salaries.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Mandatory reason (at least 3 characters) is required for salary adjustments.';
  END IF;

  SELECT * INTO v_old
  FROM public.staff_daily_salary
  WHERE id = p_daily_salary_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Daily salary record not found.';
  END IF;

  IF v_old.status = 'PAID' THEN
    RAISE EXCEPTION 'Already-paid salary cannot be edited directly. Use Paid Salary Correction instead.';
  END IF;

  v_base := v_old.fixed_salary + v_old.customer_earnings + v_old.commission_amount;
  v_final := round(v_base + COALESCE(p_adjustment_amount, 0), 2);
  IF v_final < 0 THEN
    RAISE EXCEPTION 'Final payable salary cannot be negative.';
  END IF;

  UPDATE public.staff_daily_salary
  SET adjustment_amount = round(COALESCE(p_adjustment_amount, 0), 2),
      adjustment_reason = v_clean_reason,
      final_payable_amount = v_final,
      admin_notes = NULLIF(trim(COALESCE(p_admin_notes, admin_notes, '')), ''),
      needs_review = false
  WHERE id = p_daily_salary_id
  RETURNING * INTO v_new;

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_SALARY_ADJUSTED',
    'STAFF_DAILY_SALARY',
    v_new.id::text,
    to_jsonb(v_old),
    to_jsonb(v_new),
    jsonb_build_object('staff_id', v_new.staff_id, 'work_date', v_new.work_date, 'reason', v_clean_reason)
  );

  RETURN v_new;
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_staff_daily_salaries(
  p_daily_salary_ids UUID[],
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS SETOF public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_old public.staff_daily_salary%ROWTYPE;
  v_new public.staff_daily_salary%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can approve salaries.';
  END IF;

  FOREACH v_id IN ARRAY p_daily_salary_ids
  LOOP
    SELECT * INTO v_old
    FROM public.staff_daily_salary
    WHERE id = v_id
    FOR UPDATE;

    IF v_old.id IS NULL THEN
      RAISE EXCEPTION 'Salary record (%) not found.', v_id;
    END IF;

    IF v_old.status = 'PAID' THEN
      CONTINUE;
    END IF;

    UPDATE public.staff_daily_salary
    SET status = 'APPROVED',
        needs_review = false,
        approved_by = COALESCE(approved_by, auth.uid()),
        approved_at = COALESCE(approved_at, now()),
        admin_notes = COALESCE(NULLIF(trim(COALESCE(p_admin_notes, '')), ''), admin_notes)
    WHERE id = v_id
    RETURNING * INTO v_new;

    PERFORM public.write_audit_log(
      auth.uid(),
      'STAFF_SALARY_APPROVED',
      'STAFF_DAILY_SALARY',
      v_new.id::text,
      to_jsonb(v_old),
      to_jsonb(v_new),
      jsonb_build_object('staff_id', v_new.staff_id, 'work_date', v_new.work_date)
    );

    RETURN NEXT v_new;
  END LOOP;
  RETURN;
END;
$$;

-- Mark Approved daily salaries as Paid + record linked 'Staff Salary' EXPENSE in transactions
CREATE OR REPLACE FUNCTION public.pay_staff_daily_salaries(
  p_daily_salary_ids UUID[],
  p_payment_method TEXT,
  p_payment_date DATE,
  p_notes TEXT DEFAULT NULL
)
RETURNS SETOF public.staff_salary_payments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_sal public.staff_daily_salary%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_salary_cat_id UUID;
  v_tx public.transactions%ROWTYPE;
  v_pay public.staff_salary_payments%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can pay staff salaries.';
  END IF;

  IF p_payment_method NOT IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER') THEN
    RAISE EXCEPTION 'Invalid payment method.';
  END IF;

  -- Locate active 'Staff Salary' expense category (create if absent)
  SELECT id INTO v_salary_cat_id
  FROM public.categories
  WHERE category_type = 'EXPENSE' AND lower(name) = 'staff salary'
  LIMIT 1;

  IF v_salary_cat_id IS NULL THEN
    INSERT INTO public.categories (name, category_type, is_active, created_by)
    VALUES ('Staff Salary', 'EXPENSE', true, auth.uid())
    ON CONFLICT (name, category_type) DO UPDATE SET is_active = true
    RETURNING id INTO v_salary_cat_id;
  ELSE
    UPDATE public.categories SET is_active = true WHERE id = v_salary_cat_id AND is_active = false;
  END IF;

  FOREACH v_id IN ARRAY p_daily_salary_ids
  LOOP
    SELECT * INTO v_sal
    FROM public.staff_daily_salary
    WHERE id = v_id
    FOR UPDATE;

    IF v_sal.id IS NULL THEN
      RAISE EXCEPTION 'Daily salary record (%) not found.', v_id;
    END IF;

    IF v_sal.status = 'PAID' THEN
      RAISE EXCEPTION 'Duplicate salary payment prevented for work date %.', v_sal.work_date;
    END IF;

    IF v_sal.status <> 'APPROVED' THEN
      RAISE EXCEPTION 'Salary must be approved before marking as Paid.';
    END IF;

    SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_sal.staff_id;

    v_tx.id := NULL;
    IF v_sal.final_payable_amount > 0 THEN
      INSERT INTO public.transactions (
        transaction_number,
        transaction_type,
        category_id,
        description,
        amount,
        payment_method,
        transaction_date,
        notes,
        idempotency_key,
        created_by
      ) VALUES (
        'PENDING',
        'EXPENSE',
        v_salary_cat_id,
        'Staff Salary - ' || v_staff.full_name || ' (' || v_staff.employee_code || ') - ' || to_char(v_sal.work_date, 'DD Mon YYYY'),
        v_sal.final_payable_amount,
        p_payment_method,
        p_payment_date,
        NULLIF(trim(COALESCE(p_notes, '')), ''),
        v_sal.id,
        auth.uid()
      )
      RETURNING * INTO v_tx;
    END IF;

    INSERT INTO public.staff_salary_payments (
      daily_salary_id,
      staff_id,
      work_date,
      paid_amount,
      payment_method,
      payment_date,
      expense_transaction_id,
      paid_by,
      notes
    ) VALUES (
      v_sal.id,
      v_sal.staff_id,
      v_sal.work_date,
      v_sal.final_payable_amount,
      p_payment_method,
      p_payment_date,
      v_tx.id,
      auth.uid(),
      NULLIF(trim(COALESCE(p_notes, '')), '')
    )
    RETURNING * INTO v_pay;

    UPDATE public.staff_daily_salary
    SET status = 'PAID',
        needs_review = false
    WHERE id = v_sal.id;

    PERFORM public.write_audit_log(
      auth.uid(),
      'STAFF_SALARY_PAID',
      'STAFF_SALARY_PAYMENT',
      v_pay.id::text,
      jsonb_build_object('status', 'APPROVED'),
      to_jsonb(v_pay),
      jsonb_build_object(
        'staff_name', v_staff.full_name,
        'employee_code', v_staff.employee_code,
        'expense_transaction_id', v_tx.id
      )
    );

    RETURN NEXT v_pay;
  END LOOP;
  RETURN;
END;
$$;

-- Separate Admin-authorized correction for already PAID salary (preserves original payout record)
CREATE OR REPLACE FUNCTION public.record_paid_salary_correction(
  p_daily_salary_id UUID,
  p_adjustment_amount NUMERIC,
  p_reason TEXT,
  p_payment_method TEXT DEFAULT NULL,
  p_payment_date DATE DEFAULT NULL
)
RETURNS public.staff_salary_adjustments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sal public.staff_daily_salary%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_salary_cat_id UUID;
  v_tx public.transactions%ROWTYPE;
  v_adj public.staff_salary_adjustments%ROWTYPE;
  v_clean_reason TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can record paid salary corrections.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Mandatory reason (at least 3 characters) is required.';
  END IF;

  IF COALESCE(p_adjustment_amount, 0) = 0 THEN
    RAISE EXCEPTION 'Correction amount cannot be zero.';
  END IF;

  SELECT * INTO v_sal
  FROM public.staff_daily_salary
  WHERE id = p_daily_salary_id
  FOR UPDATE;

  IF v_sal.id IS NULL OR v_sal.status <> 'PAID' THEN
    RAISE EXCEPTION 'Paid salary record not found.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_sal.staff_id;

  -- If positive additional payout, log linked expense transaction when payment method is given
  v_tx.id := NULL;
  IF p_adjustment_amount > 0 AND p_payment_method IS NOT NULL THEN
    SELECT id INTO v_salary_cat_id
    FROM public.categories
    WHERE category_type = 'EXPENSE' AND lower(name) = 'staff salary'
    LIMIT 1;

    IF v_salary_cat_id IS NOT NULL THEN
      INSERT INTO public.transactions (
        transaction_number,
        transaction_type,
        category_id,
        description,
        amount,
        payment_method,
        transaction_date,
        notes,
        created_by
      ) VALUES (
        'PENDING',
        'EXPENSE',
        v_salary_cat_id,
        'Salary Correction - ' || v_staff.full_name || ' (' || v_staff.employee_code || ') - ' || to_char(v_sal.work_date, 'DD Mon YYYY'),
        round(p_adjustment_amount, 2),
        p_payment_method,
        COALESCE(p_payment_date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
        v_clean_reason,
        auth.uid()
      )
      RETURNING * INTO v_tx;
    END IF;
  END IF;

  INSERT INTO public.staff_salary_adjustments (
    daily_salary_id,
    staff_id,
    work_date,
    adjustment_amount,
    payment_method,
    payment_date,
    expense_transaction_id,
    reason,
    adjusted_by
  ) VALUES (
    v_sal.id,
    v_sal.staff_id,
    v_sal.work_date,
    round(p_adjustment_amount, 2),
    p_payment_method,
    p_payment_date,
    v_tx.id,
    v_clean_reason,
    auth.uid()
  )
  RETURNING * INTO v_adj;

  UPDATE public.staff_daily_salary
  SET needs_review = false
  WHERE id = v_sal.id;

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_PAID_SALARY_CORRECTION',
    'STAFF_SALARY_ADJUSTMENT',
    v_adj.id::text,
    NULL,
    to_jsonb(v_adj),
    jsonb_build_object('staff_name', v_staff.full_name, 'reason', v_clean_reason)
  );

  RETURN v_adj;
END;
$$;

-- Admin Dashboard Staff Summary Card & Charts RPC
CREATE OR REPLACE FUNCTION public.admin_staff_dashboard_summary(
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_range_start DATE := COALESCE(p_start_date, date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date);
  v_range_end DATE := COALESCE(p_end_date, v_today);
  v_active_employees BIGINT := 0;
  v_today_customers BIGINT := 0;
  v_today_services BIGINT := 0;
  v_today_service_value NUMERIC(12, 2) := 0;
  v_today_salary_payable NUMERIC(12, 2) := 0;
  v_pending_salary_total NUMERIC(12, 2) := 0;
  v_top_staff JSONB;
  v_daily_contribution JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin privileges required.';
  END IF;

  SELECT COUNT(*) INTO v_active_employees
  FROM public.staff_profiles
  WHERE employment_status = 'ACTIVE';

  SELECT
    COUNT(DISTINCT COALESCE(NULLIF(public.normalize_phone(t.customer_phone), ''), NULLIF(lower(trim(t.customer_name)), ''), t.id::text)),
    COUNT(DISTINCT t.id),
    COALESCE(SUM(ssa.attributed_amount), 0)
  INTO v_today_customers, v_today_services, v_today_service_value
  FROM public.staff_service_assignments ssa
  JOIN public.transactions t ON t.id = ssa.transaction_id
  WHERE t.is_deleted = false
    AND t.transaction_type = 'INCOME'
    AND t.transaction_date = v_today;

  SELECT COALESCE(SUM(final_payable_amount), 0) INTO v_today_salary_payable
  FROM public.staff_daily_salary
  WHERE work_date = v_today;

  SELECT COALESCE(SUM(final_payable_amount), 0) INTO v_pending_salary_total
  FROM public.staff_daily_salary
  WHERE status IN ('PENDING', 'APPROVED');

  SELECT COALESCE(jsonb_agg(row_to_json(ts) ORDER BY ts.revenue DESC), '[]'::jsonb)
  INTO v_top_staff
  FROM (
    SELECT
      sp.id AS staff_id,
      sp.employee_code,
      sp.full_name,
      sp.designation,
      COUNT(DISTINCT COALESCE(
        NULLIF(public.normalize_phone(t.customer_phone), ''),
        NULLIF(lower(trim(t.customer_name)), ''),
        t.id::text
      )) FILTER (WHERE t.id IS NOT NULL) AS customers,
      COUNT(ssa.id) FILTER (WHERE t.id IS NOT NULL) AS services,
      COALESCE(SUM(ssa.attributed_amount) FILTER (WHERE t.id IS NOT NULL), 0) AS revenue
    FROM public.staff_profiles sp
    LEFT JOIN public.staff_service_assignments ssa ON ssa.staff_id = sp.id
    LEFT JOIN public.transactions t
      ON t.id = ssa.transaction_id
      AND t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    WHERE sp.employment_status = 'ACTIVE' OR t.id IS NOT NULL
    GROUP BY sp.id, sp.employee_code, sp.full_name, sp.designation
    ORDER BY revenue DESC
    LIMIT 6
  ) ts;

  SELECT COALESCE(jsonb_agg(row_to_json(dc) ORDER BY dc.date), '[]'::jsonb)
  INTO v_daily_contribution
  FROM (
    SELECT
      d::date AS date,
      COALESCE(SUM(ssa.attributed_amount), 0) AS attributed_revenue,
      COUNT(DISTINCT t.id) AS services
    FROM generate_series(v_range_start, v_range_end, interval '1 day') AS d
    LEFT JOIN public.transactions t
      ON t.transaction_date = d::date
      AND t.is_deleted = false
      AND t.transaction_type = 'INCOME'
    LEFT JOIN public.staff_service_assignments ssa
      ON ssa.transaction_id = t.id
    GROUP BY d::date
  ) dc;

  RETURN jsonb_build_object(
    'active_employees', v_active_employees,
    'today_customers', v_today_customers,
    'today_services', v_today_services,
    'today_service_value', v_today_service_value,
    'today_salary_payable', v_today_salary_payable,
    'pending_salary_total', v_pending_salary_total,
    'top_staff', v_top_staff,
    'daily_contribution', v_daily_contribution
  );
END;
$$;

-- Grants for Authenticated Role
GRANT EXECUTE ON FUNCTION public.get_active_staff_options() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_transaction_staff_attributions(UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_income_with_assignments(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, DATE, TEXT, UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_transaction_with_staff(UUID, UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, DATE, TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_performance_summary(DATE, DATE, UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_staff_profile_analytics(UUID, DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_staff_daily_attendance(UUID, DATE, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.bulk_mark_staff_attendance(DATE, UUID[], TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.calculate_staff_daily_salaries(DATE, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_staff_daily_salary(UUID, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.approve_staff_daily_salaries(UUID[], TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pay_staff_daily_salaries(UUID[], TEXT, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_paid_salary_correction(UUID, NUMERIC, TEXT, TEXT, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_staff_dashboard_summary(DATE, DATE) TO authenticated;
