-- ============================================================================
-- SalonFlow ERP — Migration 202612090001:
--   Strict-Scope Fixes & Enhancements (Requirements 1, 4, 5, 6, 9, 10)
-- ============================================================================
-- Additive & backward-compatible migration preserving all existing data,
-- transactions, salary payouts, audit logs, roles, and RLS policies.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Additive Schema Extensions (Profiles, Settings, Attendance, Salary, Sessions)
-- ----------------------------------------------------------------------------

-- 1A. Profiles account activation & password-change policy columns (Req 4 & 10)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (account_status IN ('ACTIVE', 'DEACTIVATED', 'REQUIRES_ADMIN_REACTIVATION')),
  ADD COLUMN IF NOT EXISTS requires_admin_reactivation BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deactivated_reason TEXT,
  ADD COLUMN IF NOT EXISTS abandoned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing disabled profiles consistently
UPDATE public.profiles
SET account_status = 'DEACTIVATED'
WHERE is_active = false
  AND account_status = 'ACTIVE'
  AND requires_admin_reactivation = false;

-- Harden profile update protection for non-admins
CREATE OR REPLACE FUNCTION public.protect_profile_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.is_admin() THEN
      -- Non-admins cannot mutate privilege, activation, or email fields directly via table update
      IF OLD.id <> auth.uid() THEN
        RAISE EXCEPTION 'Only an active Admin can modify other user profiles.';
      END IF;
      IF NEW.role IS DISTINCT FROM OLD.role
         OR NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.account_status IS DISTINCT FROM OLD.account_status
         OR NEW.requires_admin_reactivation IS DISTINCT FROM OLD.requires_admin_reactivation
         OR NEW.deactivated_reason IS DISTINCT FROM OLD.deactivated_reason
         OR NEW.abandoned_at IS DISTINCT FROM OLD.abandoned_at
         OR NEW.must_change_password IS DISTINCT FROM OLD.must_change_password
         OR NEW.email IS DISTINCT FROM OLD.email THEN
        RAISE EXCEPTION 'Protected profile attributes can only be updated by an Admin or via verified account endpoints.';
      END IF;
    ELSE
      IF OLD.id = auth.uid() AND (NEW.is_active = false OR NEW.role <> OLD.role) THEN
        RAISE EXCEPTION 'Admins cannot deactivate or change their own role.';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- 1B. Salon Settings inactivity / session-expiry policy (Req 10B: 120m Admin-confirmed default)
ALTER TABLE public.salon_settings
  ADD COLUMN IF NOT EXISTS inactivity_timeout_minutes INTEGER NOT NULL DEFAULT 120
    CHECK (inactivity_timeout_minutes BETWEEN 5 AND 1440),
  ADD COLUMN IF NOT EXISTS auto_deactivate_abandoned_sessions BOOLEAN NOT NULL DEFAULT true;

-- 1C. Separate attendance/session lifecycle columns on staff_daily_attendance (Req 10C)
ALTER TABLE public.staff_daily_attendance
  ADD COLUMN IF NOT EXISTS session_status TEXT
    CHECK (session_status IN ('CLOCKED_IN', 'CLOCKED_OUT', 'ABANDONED')),
  ADD COLUMN IF NOT EXISTS logout_at TIMESTAMPTZ;

UPDATE public.staff_daily_attendance
SET session_status = CASE
  WHEN clock_in_at IS NOT NULL AND clock_out_at IS NULL THEN 'CLOCKED_IN'
  WHEN clock_out_at IS NOT NULL THEN 'CLOCKED_OUT'
  ELSE NULL
END
WHERE session_status IS NULL AND clock_in_at IS NOT NULL;

-- 1D. Salary recalculation history columns on staff_daily_salary (Req 9)
ALTER TABLE public.staff_daily_salary
  ADD COLUMN IF NOT EXISTS previous_approved_amount NUMERIC(12, 2),
  ADD COLUMN IF NOT EXISTS recalculation_reason TEXT,
  ADD COLUMN IF NOT EXISTS last_recalculated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_recalculated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 1E. Server-side session tracking table for abandoned-session detection (Req 10B)
CREATE TABLE IF NOT EXISTS public.user_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'LOGGED_OUT', 'ABANDONED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  logged_out_at TIMESTAMPTZ,
  abandoned_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_status
  ON public.user_sessions(user_id, status, last_heartbeat_at DESC);

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own sessions or Admin views all" ON public.user_sessions;
CREATE POLICY "Users can view own sessions or Admin views all"
  ON public.user_sessions FOR SELECT
  TO authenticated
  USING (user_id = auth.uid() OR public.is_admin());

REVOKE INSERT, UPDATE, DELETE ON public.user_sessions FROM anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. Req 1 — Staff Clock-In Validation (Backend & Dropdown)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_staff_currently_clocked_in(p_staff_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM public.staff_profiles sp
    JOIN public.staff_daily_attendance a ON a.staff_id = sp.id
    WHERE sp.id = p_staff_id
      AND sp.employment_status = 'ACTIVE'
      AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
      AND a.work_date IN (v_today, (v_today - INTERVAL '1 day')::date)
      AND a.clock_in_at IS NOT NULL
      AND a.clock_out_at IS NULL
      AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN'
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.is_staff_currently_clocked_in(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff_currently_clocked_in(UUID) TO authenticated;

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
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Admin or Receptionist role required.';
  END IF;

  RETURN QUERY
  SELECT sp.id, sp.employee_code, sp.full_name, sp.designation
  FROM public.staff_profiles sp
  WHERE sp.employment_status = 'ACTIVE'
    AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
    AND public.is_staff_currently_clocked_in(sp.id)
  ORDER BY sp.full_name ASC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_active_staff_options() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_staff_options() TO authenticated;

-- Helper: enriched staff assignments JSON for Audit Logs (Req 6)
CREATE OR REPLACE FUNCTION public._get_tx_staff_assignments_json(p_transaction_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'staff_id', ssa.staff_id,
        'employee_code', sp.employee_code,
        'full_name', sp.full_name,
        'assignment_role', ssa.assignment_role,
        'allocation_percentage', ssa.allocation_percentage,
        'attributed_amount', ssa.attributed_amount
      )
      ORDER BY ssa.assignment_role DESC, ssa.created_at ASC
    ),
    '[]'::jsonb
  )
  FROM public.staff_service_assignments ssa
  JOIN public.staff_profiles sp ON sp.id = ssa.staff_id
  WHERE ssa.transaction_id = p_transaction_id;
$$;

REVOKE EXECUTE ON FUNCTION public._get_tx_staff_assignments_json(UUID) FROM PUBLIC, anon, authenticated;

-- Drop old 5-arg signature before creating 6-arg version with defaults
DROP FUNCTION IF EXISTS public._apply_transaction_staff_assignments(UUID, DATE, NUMERIC, JSONB, BOOLEAN);

CREATE OR REPLACE FUNCTION public._apply_transaction_staff_assignments(
  p_transaction_id UUID,
  p_work_date DATE,
  p_net_amount NUMERIC,
  p_assignments JSONB,
  p_require_active_staff BOOLEAN DEFAULT true,
  p_require_clocked_in BOOLEAN DEFAULT true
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
  v_staff_rec public.staff_profiles%ROWTYPE;
  v_was_already_assigned BOOLEAN;
  v_old_staff RECORD;
BEGIN
  IF p_assignments IS NULL OR jsonb_typeof(p_assignments) <> 'array' OR jsonb_array_length(p_assignments) = 0 THEN
    RETURN;
  END IF;

  v_count := jsonb_array_length(p_assignments);

  CREATE TEMP TABLE IF NOT EXISTS _affected_staff_dates (
    staff_id UUID,
    work_date DATE
  ) ON COMMIT DROP;

  DELETE FROM _affected_staff_dates
  WHERE staff_id IS NOT NULL OR work_date IS NOT NULL;

  INSERT INTO _affected_staff_dates (staff_id, work_date)
  SELECT staff_id, work_date
  FROM public.staff_service_assignments
  WHERE transaction_id = p_transaction_id;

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

    SELECT * INTO v_staff_rec
    FROM public.staff_profiles
    WHERE id = v_staff_id;

    IF v_staff_rec.id IS NULL THEN
      RAISE EXCEPTION 'Selected staff member does not exist.';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM _affected_staff_dates a WHERE a.staff_id = v_staff_id
    ) INTO v_was_already_assigned;

    IF NOT v_was_already_assigned THEN
      IF lower(trim(COALESCE(v_staff_rec.designation, ''))) = 'receptionist' THEN
        RAISE EXCEPTION 'Receptionists cannot be assigned as service stylists.';
      END IF;

      IF p_require_active_staff AND v_staff_rec.employment_status <> 'ACTIVE' THEN
        RAISE EXCEPTION 'Only active staff members can be newly assigned to transactions.';
      END IF;

      IF p_require_clocked_in AND NOT public.is_staff_currently_clocked_in(v_staff_id) THEN
        RAISE EXCEPTION 'Staff member % (%) is not currently clocked in and cannot be assigned.',
          v_staff_rec.full_name, v_staff_rec.employee_code;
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

  FOR v_old_staff IN SELECT DISTINCT staff_id, work_date FROM _affected_staff_dates
  LOOP
    PERFORM public.recompute_single_staff_daily_salary(v_old_staff.staff_id, v_old_staff.work_date, false, false);
  END LOOP;

  DELETE FROM _affected_staff_dates
  WHERE staff_id IS NOT NULL OR work_date IS NOT NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._apply_transaction_staff_assignments(UUID, DATE, NUMERIC, JSONB, BOOLEAN, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- Update create_income_with_assignments (Req 1 clock-in check + Req 6 complete staff/customer audit log)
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
  p_staff_assignments JSONB DEFAULT '[]'::jsonb,
  p_coupon_code TEXT DEFAULT NULL
)
RETURNS public.transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clocked_in_stylist_count INTEGER;
  v_gross NUMERIC(12, 2);
  v_discount NUMERIC(12, 2);
  v_net_amount NUMERIC(12, 2);
  v_coupon_code TEXT;
  v_coupon public.discount_coupons%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
  v_cat_name TEXT;
  v_staff_json JSONB;
  v_staff_names TEXT;
  v_staff_codes TEXT;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Admins or Receptionists can create income entries.';
  END IF;

  v_gross := round(COALESCE(p_gross_amount, 0), 2);
  IF v_gross <= 0 THEN
    RAISE EXCEPTION 'Service amount must be greater than zero.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE idempotency_key = p_idempotency_key;
    IF v_tx.id IS NOT NULL THEN
      RETURN v_tx;
    END IF;
  END IF;

  v_coupon_code := NULLIF(upper(trim(COALESCE(p_coupon_code, ''))), '');

  IF v_coupon_code IS NOT NULL THEN
    SELECT * INTO v_coupon
    FROM public.discount_coupons
    WHERE upper(trim(code)) = v_coupon_code
    FOR UPDATE;

    IF v_coupon.id IS NULL THEN
      RAISE EXCEPTION 'Invalid coupon code (%).', v_coupon_code;
    END IF;
    IF NOT v_coupon.is_active THEN
      RAISE EXCEPTION 'Coupon % is currently disabled by Admin.', v_coupon_code;
    END IF;
    IF v_coupon.valid_until IS NOT NULL AND v_coupon.valid_until < p_transaction_date THEN
      RAISE EXCEPTION 'Coupon % is expired for transaction date %.', v_coupon_code, p_transaction_date;
    END IF;
    IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'Coupon % has reached its maximum usage limit.', v_coupon_code;
    END IF;
    IF v_gross < v_coupon.min_bill_amount THEN
      RAISE EXCEPTION 'Minimum service amount for coupon % is ₹%.', v_coupon_code, trim(to_char(v_coupon.min_bill_amount, 'FM999999990.00'));
    END IF;

    IF v_coupon.discount_type = 'FIXED' THEN
      v_discount := round(v_coupon.discount_value, 2);
    ELSE
      v_discount := round(v_gross * v_coupon.discount_value / 100.0, 2);
      IF v_coupon.max_discount_amount IS NOT NULL THEN
        v_discount := LEAST(v_discount, round(v_coupon.max_discount_amount, 2));
      END IF;
    END IF;

    IF v_discount <= 0 OR v_discount >= v_gross THEN
      RAISE EXCEPTION 'Coupon discount must be greater than zero and less than service amount.';
    END IF;

    UPDATE public.discount_coupons
    SET used_count = used_count + 1
    WHERE id = v_coupon.id;
  ELSE
    IF round(COALESCE(p_discount_amount, 0), 2) > 0 THEN
      RAISE EXCEPTION 'Direct discount entry is disabled. Please apply an Admin-generated coupon code.';
    END IF;
    v_discount := 0;
  END IF;

  v_net_amount := round(v_gross - v_discount, 2);
  IF v_net_amount <= 0 THEN
    RAISE EXCEPTION 'Final payable amount must be greater than zero.';
  END IF;

  SELECT COUNT(*) INTO v_clocked_in_stylist_count
  FROM public.staff_profiles sp
  WHERE sp.employment_status = 'ACTIVE'
    AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
    AND public.is_staff_currently_clocked_in(sp.id);

  IF v_clocked_in_stylist_count > 0 THEN
    IF p_staff_assignments IS NULL
       OR jsonb_typeof(p_staff_assignments) <> 'array'
       OR jsonb_array_length(p_staff_assignments) = 0 THEN
      RAISE EXCEPTION 'Assign at least one clocked-in stylist to this service.';
    END IF;
  END IF;

  -- Write complete audit entry AFTER staff assignments are saved
  PERFORM set_config('app.audit_handled', 'true', true);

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
    coupon_id,
    coupon_code,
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
    v_coupon.id,
    v_coupon.code,
    p_payment_method,
    p_transaction_date,
    NULLIF(trim(COALESCE(p_notes, '')), ''),
    p_idempotency_key,
    auth.uid()
  )
  RETURNING * INTO v_tx;

  IF p_staff_assignments IS NOT NULL
     AND jsonb_typeof(p_staff_assignments) = 'array'
     AND jsonb_array_length(p_staff_assignments) > 0 THEN
    PERFORM public._apply_transaction_staff_assignments(
      v_tx.id,
      v_tx.transaction_date,
      v_tx.amount,
      p_staff_assignments,
      true,
      true
    );
  END IF;

  SELECT name INTO v_cat_name FROM public.categories WHERE id = v_tx.category_id;
  v_staff_json := public._get_tx_staff_assignments_json(v_tx.id);

  SELECT
    string_agg(elem->>'full_name', ', '),
    string_agg(elem->>'employee_code', ', ')
  INTO v_staff_names, v_staff_codes
  FROM jsonb_array_elements(v_staff_json) elem;

  PERFORM public.write_audit_log(
    v_tx.created_by,
    'INCOME_CREATED',
    'TRANSACTION',
    v_tx.id::text,
    NULL,
    to_jsonb(v_tx) || jsonb_build_object('staff_assignments', v_staff_json),
    jsonb_build_object(
      'transaction_number', v_tx.transaction_number,
      'customer_name', v_tx.customer_name,
      'customer_phone', v_tx.customer_phone,
      'service_name', v_tx.service_name,
      'category_name', v_cat_name,
      'staff_names', v_staff_names,
      'staff_codes', v_staff_codes,
      'coupon_code', v_tx.coupon_code
    )
  );

  RETURN v_tx;
END;
$$;

-- Keep after_insert_transaction respectful of app.audit_handled
CREATE OR REPLACE FUNCTION public.after_insert_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_name TEXT;
BEGIN
  IF current_setting('app.audit_handled', true) = 'true' THEN
    RETURN NEW;
  END IF;

  SELECT name INTO v_cat_name FROM public.categories WHERE id = NEW.category_id;

  PERFORM public.write_audit_log(
    NEW.created_by,
    CASE WHEN NEW.transaction_type = 'INCOME' THEN 'INCOME_CREATED' ELSE 'EXPENSE_CREATED' END,
    'TRANSACTION',
    NEW.id::text,
    NULL,
    to_jsonb(NEW),
    jsonb_build_object(
      'transaction_number', NEW.transaction_number,
      'customer_name', NEW.customer_name,
      'customer_phone', NEW.customer_phone,
      'service_name', NEW.service_name,
      'category_name', v_cat_name
    )
  );
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Req 9 — Fix Salary Recalculation, Approval Protection & Payout Guards
-- ----------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.recompute_single_staff_daily_salary(UUID, DATE, BOOLEAN);

CREATE OR REPLACE FUNCTION public.recompute_single_staff_daily_salary(
  p_staff_id UUID,
  p_work_date DATE,
  p_allow_create BOOLEAN DEFAULT false,
  p_recompute_approved BOOLEAN DEFAULT false
)
RETURNS public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.staff_daily_salary%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_setting public.staff_salary_settings%ROWTYPE;
  v_att public.staff_daily_attendance%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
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
  v_metrics_changed BOOLEAN := false;
  v_result public.staff_daily_salary%ROWTYPE;
BEGIN
  SELECT * INTO v_existing
  FROM public.staff_daily_salary
  WHERE staff_id = p_staff_id
    AND work_date = p_work_date
  FOR UPDATE;

  IF v_existing.id IS NULL AND NOT p_allow_create THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = p_staff_id;
  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  SELECT * INTO v_setting
  FROM public.staff_salary_settings
  WHERE staff_id = p_staff_id
    AND effective_from <= p_work_date
  ORDER BY effective_from DESC
  LIMIT 1;

  IF v_setting.id IS NULL THEN
    SELECT * INTO v_setting
    FROM public.staff_salary_settings
    WHERE staff_id = p_staff_id
    ORDER BY effective_from ASC
    LIMIT 1;
  END IF;

  SELECT * INTO v_att
  FROM public.staff_daily_attendance
  WHERE staff_id = p_staff_id
    AND work_date = p_work_date;

  IF v_att.id IS NULL THEN
    v_attendance_status := 'UNMARKED';
  ELSIF v_att.clock_in_at IS NOT NULL THEN
    v_attendance_status := public.resolve_attendance_status_from_hours(
      v_att.clock_in_at,
      v_att.clock_out_at,
      v_att.worked_minutes,
      COALESCE(v_salon.full_day_min_hours, 8.0),
      COALESCE(v_salon.half_day_min_hours, 4.0)
    );
  ELSE
    v_attendance_status := COALESCE(v_att.status, 'UNMARKED');
  END IF;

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

  IF v_existing.id IS NOT NULL THEN
    v_metrics_changed :=
      v_existing.salary_setting_id IS DISTINCT FROM v_setting.id
      OR v_existing.salary_method IS DISTINCT FROM COALESCE(v_setting.salary_method, 'CUSTOM_DAILY')
      OR v_existing.attendance_status IS DISTINCT FROM v_attendance_status
      OR v_existing.eligible_customer_count IS DISTINCT FROM v_cust_count
      OR v_existing.completed_service_count IS DISTINCT FROM v_svc_count
      OR COALESCE(v_existing.eligible_service_value, 0) IS DISTINCT FROM COALESCE(v_svc_value, 0)
      OR COALESCE(v_existing.fixed_salary, 0) IS DISTINCT FROM COALESCE(v_fixed, 0)
      OR COALESCE(v_existing.customer_earnings, 0) IS DISTINCT FROM COALESCE(v_cust_earn, 0)
      OR COALESCE(v_existing.commission_percentage, 0) IS DISTINCT FROM COALESCE(v_comm_pct, 0)
      OR COALESCE(v_existing.commission_amount, 0) IS DISTINCT FROM COALESCE(v_comm_amt, 0);

    -- PAID salaries must NEVER change automatically
    IF v_existing.status = 'PAID' THEN
      IF v_metrics_changed AND NOT v_existing.needs_review THEN
        UPDATE public.staff_daily_salary
        SET needs_review = true
        WHERE id = v_existing.id
        RETURNING * INTO v_result;
        RETURN v_result;
      END IF;
      RETURN v_existing;
    END IF;

    -- APPROVED (unpaid) salaries:
    -- 1. Background auto-sync (p_recompute_approved = false): NEVER silently overwrite; flag needs_review
    -- 2. Controlled Admin recalculation (p_recompute_approved = true): update metrics, store previous_approved_amount,
    --    revert status to PENDING so Admin must review and explicitly re-approve, and write Audit Log.
    IF v_existing.status = 'APPROVED' THEN
      IF NOT p_recompute_approved THEN
        IF v_metrics_changed AND NOT v_existing.needs_review THEN
          UPDATE public.staff_daily_salary
          SET needs_review = true
          WHERE id = v_existing.id
          RETURNING * INTO v_result;
          RETURN v_result;
        END IF;
        RETURN v_existing;
      END IF;

      IF NOT v_metrics_changed AND NOT v_existing.needs_review THEN
        RETURN v_existing;
      END IF;

      v_adj := COALESCE(v_existing.adjustment_amount, 0);
      v_final := GREATEST(0, round(v_fixed + v_cust_earn + v_comm_amt + v_adj, 2));

      UPDATE public.staff_daily_salary
      SET salary_setting_id = v_setting.id,
          salary_method = COALESCE(v_setting.salary_method, 'CUSTOM_DAILY'),
          attendance_status = v_attendance_status,
          eligible_customer_count = v_cust_count,
          completed_service_count = v_svc_count,
          eligible_service_value = v_svc_value,
          fixed_salary = v_fixed,
          customer_earnings = v_cust_earn,
          commission_percentage = v_comm_pct,
          commission_amount = v_comm_amt,
          final_payable_amount = v_final,
          previous_approved_amount = COALESCE(v_existing.previous_approved_amount, v_existing.final_payable_amount),
          recalculation_reason = 'Recalculated from updated attendance/services — Admin re-approval required',
          last_recalculated_at = now(),
          last_recalculated_by = auth.uid(),
          status = 'PENDING',
          approved_by = NULL,
          approved_at = NULL,
          needs_review = false
      WHERE id = v_existing.id
      RETURNING * INTO v_result;

      PERFORM public.write_audit_log(
        auth.uid(),
        'STAFF_SALARY_RECALCULATED',
        'STAFF_DAILY_SALARY',
        v_result.id::text,
        to_jsonb(v_existing),
        to_jsonb(v_result),
        jsonb_build_object(
          'staff_id', v_result.staff_id,
          'staff_name', v_staff.full_name,
          'employee_code', v_staff.employee_code,
          'work_date', v_result.work_date,
          'previous_amount', v_existing.final_payable_amount,
          'revised_amount', v_result.final_payable_amount,
          'reason', v_result.recalculation_reason
        )
      );

      RETURN v_result;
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
      last_recalculated_at = CASE WHEN v_existing.id IS NOT NULL THEN now() ELSE public.staff_daily_salary.last_recalculated_at END,
      last_recalculated_by = CASE WHEN v_existing.id IS NOT NULL THEN auth.uid() ELSE public.staff_daily_salary.last_recalculated_by END,
      needs_review = false
  RETURNING * INTO v_result;

  IF v_existing.id IS NOT NULL AND v_metrics_changed THEN
    PERFORM public.write_audit_log(
      auth.uid(),
      'STAFF_SALARY_RECALCULATED',
      'STAFF_DAILY_SALARY',
      v_result.id::text,
      to_jsonb(v_existing),
      to_jsonb(v_result),
      jsonb_build_object(
        'staff_id', v_result.staff_id,
        'staff_name', v_staff.full_name,
        'employee_code', v_staff.employee_code,
        'work_date', v_result.work_date,
        'previous_amount', v_existing.final_payable_amount,
        'revised_amount', v_result.final_payable_amount,
        'reason', 'Pending salary recalculated from updated attendance/services'
      )
    );
  END IF;

  RETURN v_result;
END;
$$;

DROP FUNCTION IF EXISTS public.calculate_staff_daily_salaries(DATE, UUID);

CREATE OR REPLACE FUNCTION public.calculate_staff_daily_salaries(
  p_work_date DATE,
  p_staff_id UUID DEFAULT NULL,
  p_recalculate_approved BOOLEAN DEFAULT false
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
    SELECT * INTO v_sal
    FROM public.recompute_single_staff_daily_salary(
      v_staff.id,
      p_work_date,
      true,
      COALESCE(p_recalculate_approved, false)
    );
    IF v_sal.id IS NOT NULL THEN
      RETURN NEXT v_sal;
    END IF;
  END LOOP;
  RETURN;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.calculate_staff_daily_salaries(DATE, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.calculate_staff_daily_salaries(DATE, UUID, BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.recalculate_staff_daily_salary_row(
  p_daily_salary_id UUID,
  p_reason TEXT DEFAULT NULL
)
RETURNS public.staff_daily_salary
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing public.staff_daily_salary%ROWTYPE;
  v_staff public.staff_profiles%ROWTYPE;
  v_updated public.staff_daily_salary%ROWTYPE;
  v_clean_reason TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can recalculate salaries.';
  END IF;

  SELECT * INTO v_existing
  FROM public.staff_daily_salary
  WHERE id = p_daily_salary_id
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
    RAISE EXCEPTION 'Daily salary record not found.';
  END IF;

  IF v_existing.status = 'PAID' THEN
    RAISE EXCEPTION 'Paid salaries are locked and cannot be recalculated. Use Paid Salary Correction if needed.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_existing.staff_id;
  v_clean_reason := NULLIF(trim(COALESCE(p_reason, '')), '');

  SELECT * INTO v_updated
  FROM public.recompute_single_staff_daily_salary(v_existing.staff_id, v_existing.work_date, false, true);

  IF v_updated.id IS NOT NULL AND v_clean_reason IS NOT NULL THEN
    UPDATE public.staff_daily_salary
    SET recalculation_reason = v_clean_reason
    WHERE id = v_updated.id
    RETURNING * INTO v_updated;
  END IF;

  RETURN COALESCE(v_updated, v_existing);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recalculate_staff_daily_salary_row(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recalculate_staff_daily_salary_row(UUID, TEXT) TO authenticated;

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
  v_staff public.staff_profiles%ROWTYPE;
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

  IF v_old.status = 'APPROVED' AND v_old.needs_review THEN
    RAISE EXCEPTION 'Recalculate this salary first because underlying attendance or transactions changed.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_old.staff_id;

  v_base := v_old.fixed_salary + v_old.customer_earnings + v_old.commission_amount;
  v_final := round(v_base + COALESCE(p_adjustment_amount, 0), 2);
  IF v_final < 0 THEN
    RAISE EXCEPTION 'Final payable salary cannot be negative.';
  END IF;

  UPDATE public.staff_daily_salary
  SET adjustment_amount = round(COALESCE(p_adjustment_amount, 0), 2),
      adjustment_reason = v_clean_reason,
      final_payable_amount = v_final,
      admin_notes = NULLIF(trim(COALESCE(p_admin_notes, '')), ''),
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
    jsonb_build_object(
      'staff_id', v_new.staff_id,
      'staff_name', v_staff.full_name,
      'employee_code', v_staff.employee_code,
      'work_date', v_new.work_date,
      'previous_amount', v_old.final_payable_amount,
      'revised_amount', v_new.final_payable_amount,
      'reason', v_clean_reason
    )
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
  v_staff public.staff_profiles%ROWTYPE;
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

    SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_old.staff_id;

    IF v_old.status = 'PAID' THEN
      RAISE EXCEPTION 'Salary for % (%) on % is already PAID.', v_staff.full_name, v_staff.employee_code, v_old.work_date;
    END IF;

    IF v_old.status = 'APPROVED' AND v_old.needs_review THEN
      RAISE EXCEPTION 'Salary for % requires recalculation before re-approval.', v_staff.full_name;
    END IF;

    IF v_old.status = 'PENDING' THEN
      SELECT * INTO v_old
      FROM public.recompute_single_staff_daily_salary(v_old.staff_id, v_old.work_date, false, false);
    END IF;

    UPDATE public.staff_daily_salary
    SET status = 'APPROVED',
        needs_review = false,
        approved_by = auth.uid(),
        approved_at = now(),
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
      jsonb_build_object(
        'staff_id', v_new.staff_id,
        'staff_name', v_staff.full_name,
        'employee_code', v_staff.employee_code,
        'work_date', v_new.work_date,
        'previous_amount', v_new.previous_approved_amount,
        'approved_amount', v_new.final_payable_amount
      )
    );

    RETURN NEXT v_new;
  END LOOP;
  RETURN;
END;
$$;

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

    SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_sal.staff_id;

    IF v_sal.status = 'PAID' THEN
      RAISE EXCEPTION 'Duplicate salary payment prevented for % on %.', v_staff.full_name, v_sal.work_date;
    END IF;

    IF v_sal.status <> 'APPROVED' THEN
      RAISE EXCEPTION 'Salary for % must be approved before marking as Paid.', v_staff.full_name;
    END IF;

    IF v_sal.needs_review THEN
      RAISE EXCEPTION 'Recalculation required for % (%) before payment — please recalculate and re-approve first.',
        v_staff.full_name, v_staff.employee_code;
    END IF;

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
      jsonb_build_object('status', 'APPROVED', 'final_payable_amount', v_sal.final_payable_amount),
      to_jsonb(v_pay),
      jsonb_build_object(
        'staff_id', v_staff.id,
        'staff_name', v_staff.full_name,
        'employee_code', v_staff.employee_code,
        'work_date', v_sal.work_date,
        'expense_transaction_id', v_tx.id
      )
    );

    RETURN NEXT v_pay;
  END LOOP;
  RETURN;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Req 6 — Enrich Audit Logging Across Edits, Approvals, Settings, Closings
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.audit_staff_salary_settings_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff public.staff_profiles%ROWTYPE;
BEGIN
  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = NEW.staff_id;

  PERFORM public.write_audit_log(
    COALESCE(NEW.created_by, auth.uid()),
    'STAFF_SALARY_SETTING_SAVED',
    'STAFF_SALARY_SETTING',
    NEW.id::text,
    CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE NULL END,
    to_jsonb(NEW),
    jsonb_build_object(
      'staff_id', NEW.staff_id,
      'staff_name', v_staff.full_name,
      'employee_code', v_staff.employee_code,
      'effective_from', NEW.effective_from
    )
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.after_insert_approval_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_cat_name TEXT;
  v_staff_json JSONB;
  v_staff_names TEXT;
BEGIN
  SELECT * INTO v_tx FROM public.transactions WHERE id = NEW.transaction_id;
  SELECT name INTO v_cat_name FROM public.categories WHERE id = v_tx.category_id;
  v_staff_json := public._get_tx_staff_assignments_json(v_tx.id);
  SELECT string_agg(elem->>'full_name', ', ') INTO v_staff_names
  FROM jsonb_array_elements(v_staff_json) elem;

  PERFORM public.write_audit_log(
    NEW.requested_by,
    'APPROVAL_REQUEST_CREATED',
    'APPROVAL_REQUEST',
    NEW.id::text,
    NEW.original_data,
    NEW.requested_data,
    jsonb_build_object(
      'transaction_id', NEW.transaction_id,
      'transaction_number', v_tx.transaction_number,
      'customer_name', v_tx.customer_name,
      'customer_phone', v_tx.customer_phone,
      'service_name', v_tx.service_name,
      'category_name', v_cat_name,
      'staff_names', v_staff_names,
      'request_type', NEW.request_type,
      'reason', NEW.reason
    )
  );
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
  v_cat_name_old TEXT;
  v_cat_name_new TEXT;
  v_old_staff JSONB;
  v_new_staff JSONB;
  v_staff_names TEXT;
  v_req_user_name TEXT;
  v_amount NUMERIC;
  v_gross NUMERIC;
  v_discount NUMERIC;
  v_has_gross BOOLEAN;
  v_has_discount BOOLEAN;
  v_has_amount BOOLEAN;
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

  SELECT full_name INTO v_req_user_name FROM public.profiles WHERE id = v_req.requested_by;
  SELECT name INTO v_cat_name_old FROM public.categories WHERE id = v_tx.category_id;
  v_old_staff := public._get_tx_staff_assignments_json(v_tx.id);
  SELECT string_agg(elem->>'full_name', ', ') INTO v_staff_names
  FROM jsonb_array_elements(v_old_staff) elem;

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
      jsonb_build_object(
        'transaction_id', v_tx.id,
        'transaction_number', v_tx.transaction_number,
        'customer_name', v_tx.customer_name,
        'service_name', v_tx.service_name,
        'category_name', v_cat_name_old,
        'staff_names', v_staff_names,
        'requested_by_name', v_req_user_name
      )
    );

    RETURN v_updated_req;
  END IF;

  IF v_tx.is_deleted THEN
    RAISE EXCEPTION 'Target transaction is already deleted.';
  END IF;

  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_req.request_type = 'EDIT' THEN
    v_cat_id := COALESCE((v_req.requested_data->>'category_id')::uuid, v_tx.category_id);

    v_has_gross := v_req.requested_data ? 'gross_amount' AND NULLIF(v_req.requested_data->>'gross_amount', '') IS NOT NULL;
    v_has_discount := v_req.requested_data ? 'discount_amount' AND NULLIF(v_req.requested_data->>'discount_amount', '') IS NOT NULL;
    v_has_amount := v_req.requested_data ? 'amount' AND NULLIF(v_req.requested_data->>'amount', '') IS NOT NULL;

    v_discount := CASE WHEN v_has_discount THEN round((v_req.requested_data->>'discount_amount')::numeric, 2) ELSE v_tx.discount_amount END;

    IF v_has_gross THEN
      v_gross := round((v_req.requested_data->>'gross_amount')::numeric, 2);
      v_amount := round(v_gross - COALESCE(v_discount, 0), 2);
    ELSIF v_has_amount THEN
      v_amount := round((v_req.requested_data->>'amount')::numeric, 2);
      IF v_tx.gross_amount IS NOT NULL THEN
        v_gross := round(v_amount + COALESCE(v_discount, 0), 2);
      ELSE
        v_gross := NULL;
      END IF;
    ELSIF v_has_discount AND v_tx.gross_amount IS NOT NULL THEN
      v_gross := v_tx.gross_amount;
      v_amount := round(v_gross - COALESCE(v_discount, 0), 2);
    ELSE
      v_gross := v_tx.gross_amount;
      v_amount := v_tx.amount;
    END IF;

    IF v_gross IS NOT NULL AND (v_gross <= 0 OR COALESCE(v_discount, 0) < 0 OR COALESCE(v_discount, 0) >= v_gross) THEN
      RAISE EXCEPTION 'Invalid proposed service amount or discount.';
    END IF;

    v_payment_method := COALESCE(v_req.requested_data->>'payment_method', v_tx.payment_method);
    v_tx_date := COALESCE((v_req.requested_data->>'transaction_date')::date, v_tx.transaction_date);
    v_description := COALESCE(NULLIF(trim(v_req.requested_data->>'description'), ''), v_tx.description);

    IF v_amount IS NULL OR v_amount <= 0 THEN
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
        coupon_id = CASE WHEN COALESCE(v_discount, 0) = 0 THEN NULL ELSE coupon_id END,
        coupon_code = CASE WHEN COALESCE(v_discount, 0) = 0 THEN NULL ELSE coupon_code END,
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

    IF v_tx_updated.transaction_type = 'INCOME' THEN
      IF v_req.requested_data ? 'staff_assignments'
         AND jsonb_typeof(v_req.requested_data->'staff_assignments') = 'array'
         AND jsonb_array_length(v_req.requested_data->'staff_assignments') = 0 THEN
        FOR v_assign_rec IN
          SELECT DISTINCT staff_id, work_date
          FROM public.staff_service_assignments
          WHERE transaction_id = v_tx_updated.id
        LOOP
          DELETE FROM public.staff_service_assignments
          WHERE transaction_id = v_tx_updated.id AND staff_id = v_assign_rec.staff_id;
          PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_assign_rec.work_date, false, false);
        END LOOP;
      ELSIF v_req.requested_data ? 'staff_assignments'
         AND jsonb_typeof(v_req.requested_data->'staff_assignments') = 'array'
         AND jsonb_array_length(v_req.requested_data->'staff_assignments') > 0 THEN
        IF v_tx.transaction_date <> v_tx_updated.transaction_date THEN
          FOR v_assign_rec IN
            SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_tx.id
          LOOP
            PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false, false);
          END LOOP;
        END IF;

        PERFORM public._apply_transaction_staff_assignments(
          v_tx_updated.id,
          v_tx_updated.transaction_date,
          v_tx_updated.amount,
          v_req.requested_data->'staff_assignments',
          true,
          true
        );
      ELSE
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
              PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false, false);
            END IF;
            PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx_updated.transaction_date, false, false);
          END LOOP;
        END IF;
      END IF;
    END IF;

    SELECT name INTO v_cat_name_new FROM public.categories WHERE id = v_tx_updated.category_id;
    v_new_staff := public._get_tx_staff_assignments_json(v_tx_updated.id);
    SELECT string_agg(elem->>'full_name', ', ') INTO v_staff_names
    FROM jsonb_array_elements(v_new_staff) elem;

    PERFORM public.write_audit_log(
      auth.uid(),
      'TRANSACTION_EDITED_BY_APPROVAL',
      'TRANSACTION',
      v_tx.id::text,
      to_jsonb(v_tx) || jsonb_build_object('staff_assignments', v_old_staff),
      to_jsonb(v_tx_updated) || jsonb_build_object('staff_assignments', v_new_staff),
      jsonb_build_object(
        'approval_request_id', v_req.id,
        'requested_by', v_req.requested_by,
        'requested_by_name', v_req_user_name,
        'transaction_number', v_tx_updated.transaction_number,
        'customer_name', v_tx_updated.customer_name,
        'customer_phone', v_tx_updated.customer_phone,
        'service_name', v_tx_updated.service_name,
        'category_name', v_cat_name_new,
        'staff_names', v_staff_names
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

    IF v_tx.coupon_id IS NOT NULL THEN
      UPDATE public.discount_coupons
      SET used_count = GREATEST(0, used_count - 1)
      WHERE id = v_tx.coupon_id;
    END IF;

    FOR v_assign_rec IN
      SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_tx.id
    LOOP
      PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_tx.transaction_date, false, false);
    END LOOP;

    PERFORM public.write_audit_log(
      auth.uid(),
      'TRANSACTION_DELETED_BY_APPROVAL',
      'TRANSACTION',
      v_tx.id::text,
      to_jsonb(v_tx) || jsonb_build_object('staff_assignments', v_old_staff),
      to_jsonb(v_tx_updated) || jsonb_build_object('staff_assignments', v_old_staff),
      jsonb_build_object(
        'approval_request_id', v_req.id,
        'requested_by', v_req.requested_by,
        'requested_by_name', v_req_user_name,
        'transaction_number', v_tx.transaction_number,
        'customer_name', v_tx.customer_name,
        'customer_phone', v_tx.customer_phone,
        'service_name', v_tx.service_name,
        'category_name', v_cat_name_old,
        'staff_names', v_staff_names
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
    jsonb_build_object(
      'transaction_id', v_tx.id,
      'transaction_number', v_tx.transaction_number,
      'customer_name', COALESCE(v_tx_updated.customer_name, v_tx.customer_name),
      'service_name', COALESCE(v_tx_updated.service_name, v_tx.service_name),
      'category_name', COALESCE(v_cat_name_new, v_cat_name_old),
      'staff_names', v_staff_names,
      'requested_by_name', v_req_user_name
    )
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
  v_cat_name TEXT;
  v_old_staff JSONB;
  v_staff_names TEXT;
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

  SELECT name INTO v_cat_name FROM public.categories WHERE id = v_old.category_id;
  v_old_staff := public._get_tx_staff_assignments_json(v_old.id);
  SELECT string_agg(elem->>'full_name', ', ') INTO v_staff_names
  FROM jsonb_array_elements(v_old_staff) elem;

  PERFORM set_config('app.audit_handled', 'true', true);

  UPDATE public.transactions
  SET is_deleted = true,
      deleted_by = auth.uid(),
      deleted_at = now(),
      updated_by = auth.uid(),
      updated_at = now()
  WHERE id = p_transaction_id
  RETURNING * INTO v_new;

  IF v_old.coupon_id IS NOT NULL THEN
    UPDATE public.discount_coupons
    SET used_count = GREATEST(0, used_count - 1)
    WHERE id = v_old.coupon_id;
  END IF;

  FOR v_assign IN
    SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = p_transaction_id
  LOOP
    PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false, false);
  END LOOP;

  PERFORM public.write_audit_log(
    auth.uid(),
    'TRANSACTION_SOFT_DELETED',
    'TRANSACTION',
    v_new.id::text,
    to_jsonb(v_old) || jsonb_build_object('staff_assignments', v_old_staff),
    to_jsonb(v_new) || jsonb_build_object('staff_assignments', v_old_staff),
    jsonb_build_object(
      'transaction_number', v_new.transaction_number,
      'customer_name', v_old.customer_name,
      'customer_phone', v_old.customer_phone,
      'service_name', v_old.service_name,
      'category_name', v_cat_name,
      'staff_names', v_staff_names,
      'reason', COALESCE(NULLIF(trim(p_reason), ''), 'Direct Admin deletion')
    )
  );

  RETURN v_new;
END;
$$;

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
  v_assign_total INTEGER;
  v_idx INTEGER := 0;
  v_running NUMERIC(12, 2) := 0;
  v_attr NUMERIC(12, 2);
  v_old_staff JSONB;
  v_new_staff JSONB;
  v_cat_name TEXT;
  v_staff_names TEXT;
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

  v_old_staff := public._get_tx_staff_assignments_json(v_old.id);
  PERFORM set_config('app.audit_handled', 'true', true);

  UPDATE public.transactions
  SET category_id = p_category_id,
      customer_name = NULLIF(trim(COALESCE(p_customer_name, '')), ''),
      customer_phone = NULLIF(trim(COALESCE(p_customer_phone, '')), ''),
      service_name = NULLIF(trim(COALESCE(p_service_name, '')), ''),
      description = trim(p_description),
      gross_amount = CASE WHEN p_gross_amount IS NOT NULL THEN round(p_gross_amount, 2) ELSE NULL END,
      discount_amount = round(COALESCE(p_discount_amount, 0), 2),
      coupon_id = CASE WHEN COALESCE(p_discount_amount, 0) = 0 THEN NULL ELSE coupon_id END,
      coupon_code = CASE WHEN COALESCE(p_discount_amount, 0) = 0 THEN NULL ELSE coupon_code END,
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
            PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false, false);
          END IF;
          PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_new.transaction_date, false, false);
        END LOOP;
      END IF;
    ELSIF jsonb_typeof(p_staff_assignments) = 'array' AND jsonb_array_length(p_staff_assignments) = 0 THEN
      FOR v_assign IN
        SELECT DISTINCT staff_id, work_date
        FROM public.staff_service_assignments
        WHERE transaction_id = v_new.id
      LOOP
        DELETE FROM public.staff_service_assignments
        WHERE transaction_id = v_new.id AND staff_id = v_assign.staff_id;
        PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_assign.work_date, false, false);
      END LOOP;
    ELSE
      IF v_old.transaction_date <> v_new.transaction_date THEN
        FOR v_assign IN
          SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = v_new.id
        LOOP
          PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false, false);
        END LOOP;
      END IF;

      PERFORM public._apply_transaction_staff_assignments(
        v_new.id,
        v_new.transaction_date,
        v_new.amount,
        p_staff_assignments,
        true,
        true
      );
    END IF;
  END IF;

  SELECT name INTO v_cat_name FROM public.categories WHERE id = v_new.category_id;
  v_new_staff := public._get_tx_staff_assignments_json(v_new.id);
  SELECT string_agg(elem->>'full_name', ', ') INTO v_staff_names
  FROM jsonb_array_elements(v_new_staff) elem;

  PERFORM public.write_audit_log(
    auth.uid(),
    'TRANSACTION_UPDATED',
    'TRANSACTION',
    v_new.id::text,
    to_jsonb(v_old) || jsonb_build_object('staff_assignments', v_old_staff),
    to_jsonb(v_new) || jsonb_build_object('staff_assignments', v_new_staff),
    jsonb_build_object(
      'transaction_number', v_new.transaction_number,
      'customer_name', v_new.customer_name,
      'customer_phone', v_new.customer_phone,
      'service_name', v_new.service_name,
      'category_name', v_cat_name,
      'staff_names', v_staff_names
    )
  );

  RETURN v_new;
END;
$$;

-- Enrich Cash Closing audit logs with receptionist_name
CREATE OR REPLACE FUNCTION public.review_cash_closing(
  p_closing_id UUID,
  p_status TEXT,
  p_admin_notes TEXT DEFAULT NULL
)
RETURNS public.cash_closings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.cash_closings%ROWTYPE;
  v_new public.cash_closings%ROWTYPE;
  v_rec_name TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can review cash closings.';
  END IF;

  IF p_status NOT IN ('APPROVED', 'FLAGGED') THEN
    RAISE EXCEPTION 'Status must be APPROVED or FLAGGED.';
  END IF;

  SELECT * INTO v_old
  FROM public.cash_closings
  WHERE id = p_closing_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Cash closing record not found.';
  END IF;

  IF v_old.is_superseded THEN
    RAISE EXCEPTION 'Cannot review a superseded cash closing.';
  END IF;

  UPDATE public.cash_closings
  SET status = p_status,
      reviewed_by = auth.uid(),
      reviewed_at = now(),
      admin_notes = NULLIF(trim(COALESCE(p_admin_notes, '')), '')
  WHERE id = p_closing_id
  RETURNING * INTO v_new;

  SELECT full_name INTO v_rec_name FROM public.profiles WHERE id = v_new.receptionist_id;

  PERFORM public.write_audit_log(
    auth.uid(),
    CASE WHEN p_status = 'APPROVED' THEN 'CASH_CLOSING_APPROVED' ELSE 'CASH_CLOSING_FLAGGED' END,
    'CASH_CLOSING',
    v_new.id::text,
    to_jsonb(v_old),
    to_jsonb(v_new),
    jsonb_build_object(
      'closing_date', v_new.closing_date,
      'receptionist_name', v_rec_name,
      'cash_difference', v_new.cash_difference
    )
  );

  RETURN v_new;
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Req 5 — Admin Dashboard Range-Filtered KPIs & Staff Metrics
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_dashboard_summary(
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
  v_month_start DATE := date_trunc('month', (now() AT TIME ZONE 'Asia/Kolkata'))::date;
  v_range_start DATE := COALESCE(p_start_date, v_month_start);
  v_range_end DATE := COALESCE(p_end_date, v_today);

  v_today_income NUMERIC(12, 2);
  v_today_expenses NUMERIC(12, 2);
  v_month_income NUMERIC(12, 2);
  v_month_expenses NUMERIC(12, 2);
  v_range_income NUMERIC(12, 2);
  v_range_expenses NUMERIC(12, 2);
  v_range_income_count BIGINT;
  v_range_expense_count BIGINT;
  v_total_transactions BIGINT;
  v_pending_requests BIGINT;
  v_cash_difference NUMERIC(12, 2);
  v_active_receptionist_count BIGINT := 0;
  v_active_stylist_count BIGINT := 0;
  v_active_staff_total BIGINT := 0;

  v_trend JSONB;
  v_income_by_service JSONB;
  v_expenses_by_category JSONB;
  v_payment_breakdown JSONB;
  v_receptionist_income JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin privileges required.';
  END IF;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME' AND transaction_date = v_today), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE' AND transaction_date = v_today), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME' AND transaction_date >= v_month_start AND transaction_date <= v_today), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE' AND transaction_date >= v_month_start AND transaction_date <= v_today), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME' AND transaction_date BETWEEN v_range_start AND v_range_end), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE' AND transaction_date BETWEEN v_range_start AND v_range_end), 0),
    COUNT(*) FILTER (WHERE transaction_type = 'INCOME' AND transaction_date BETWEEN v_range_start AND v_range_end),
    COUNT(*) FILTER (WHERE transaction_type = 'EXPENSE' AND transaction_date BETWEEN v_range_start AND v_range_end),
    COUNT(*) FILTER (WHERE transaction_date BETWEEN v_range_start AND v_range_end)
  INTO
    v_today_income,
    v_today_expenses,
    v_month_income,
    v_month_expenses,
    v_range_income,
    v_range_expenses,
    v_range_income_count,
    v_range_expense_count,
    v_total_transactions
  FROM public.transactions
  WHERE is_deleted = false;

  SELECT COUNT(*) INTO v_pending_requests
  FROM public.approval_requests
  WHERE status = 'PENDING';

  SELECT COALESCE(SUM(cash_difference), 0) INTO v_cash_difference
  FROM public.cash_closings
  WHERE is_superseded = false
    AND closing_date BETWEEN v_range_start AND v_range_end;

  SELECT (
    (
      SELECT COUNT(*)
      FROM public.staff_profiles sp
      WHERE sp.employment_status = 'ACTIVE'
        AND lower(trim(COALESCE(sp.designation, ''))) = 'receptionist'
    )
    +
    (
      SELECT COUNT(*)
      FROM public.profiles p
      WHERE p.role = 'RECEPTIONIST'
        AND p.is_active = true
        AND NOT EXISTS (
          SELECT 1 FROM public.staff_profiles sp WHERE sp.profile_id = p.id
        )
    )
  ) INTO v_active_receptionist_count;

  SELECT (
    (
      SELECT COUNT(*)
      FROM public.staff_profiles sp
      WHERE sp.employment_status = 'ACTIVE'
        AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
    )
    +
    (
      SELECT COUNT(*)
      FROM public.profiles p
      WHERE p.role = 'STAFF'
        AND p.is_active = true
        AND NOT EXISTS (
          SELECT 1 FROM public.staff_profiles sp WHERE sp.profile_id = p.id
        )
    )
  ) INTO v_active_stylist_count;

  v_active_staff_total := v_active_receptionist_count + v_active_stylist_count;

  SELECT COALESCE(jsonb_agg(row_to_json(t) ORDER BY t.date), '[]'::jsonb)
  INTO v_trend
  FROM (
    SELECT
      d::date AS date,
      COALESCE(SUM(tx.amount) FILTER (WHERE tx.transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(tx.amount) FILTER (WHERE tx.transaction_type = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(tx.amount) FILTER (WHERE tx.transaction_type = 'INCOME'), 0)
        - COALESCE(SUM(tx.amount) FILTER (WHERE tx.transaction_type = 'EXPENSE'), 0) AS profit
    FROM generate_series(v_range_start, v_range_end, interval '1 day') AS d
    LEFT JOIN public.transactions tx
      ON tx.transaction_date = d::date AND tx.is_deleted = false
    GROUP BY d::date
  ) t;

  SELECT COALESCE(jsonb_agg(row_to_json(s) ORDER BY s.total DESC), '[]'::jsonb)
  INTO v_income_by_service
  FROM (
    SELECT c.name, COALESCE(SUM(t.amount), 0) AS total, COUNT(*) AS count
    FROM public.transactions t
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    GROUP BY c.name
  ) s;

  SELECT COALESCE(jsonb_agg(row_to_json(e) ORDER BY e.total DESC), '[]'::jsonb)
  INTO v_expenses_by_category
  FROM (
    SELECT c.name, COALESCE(SUM(t.amount), 0) AS total, COUNT(*) AS count
    FROM public.transactions t
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'EXPENSE'
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    GROUP BY c.name
  ) e;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.total DESC), '[]'::jsonb)
  INTO v_payment_breakdown
  FROM (
    SELECT
      t.payment_method AS method,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(t.amount), 0) AS total,
      COUNT(*) AS count
    FROM public.transactions t
    WHERE t.is_deleted = false
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    GROUP BY t.payment_method
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.income DESC), '[]'::jsonb)
  INTO v_receptionist_income
  FROM (
    SELECT
      pr.id,
      pr.full_name AS name,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'EXPENSE'), 0) AS expenses,
      COUNT(t.id) AS count
    FROM public.profiles pr
    LEFT JOIN public.transactions t
      ON t.created_by = pr.id
      AND t.is_deleted = false
      AND t.transaction_date BETWEEN v_range_start AND v_range_end
    WHERE pr.role = 'RECEPTIONIST' OR t.id IS NOT NULL
    GROUP BY pr.id, pr.full_name
  ) r;

  RETURN jsonb_build_object(
    'today_date', v_today,
    'range_start', v_range_start,
    'range_end', v_range_end,
    'range_income', v_range_income,
    'range_expenses', v_range_expenses,
    'range_profit', v_range_income - v_range_expenses,
    'range_income_count', v_range_income_count,
    'range_expense_count', v_range_expense_count,
    'today_income', v_today_income,
    'today_expenses', v_today_expenses,
    'today_profit', v_today_income - v_today_expenses,
    'month_income', v_month_income,
    'month_expenses', v_month_expenses,
    'month_profit', v_month_income - v_month_expenses,
    'total_transactions', v_total_transactions,
    'pending_requests', v_pending_requests,
    'cash_difference', v_cash_difference,
    'active_receptionists', v_active_staff_total,
    'active_staff', v_active_staff_total,
    'active_receptionist_count', v_active_receptionist_count,
    'active_stylist_count', v_active_stylist_count,
    'trend', v_trend,
    'income_by_service', v_income_by_service,
    'expenses_by_category', v_expenses_by_category,
    'payment_breakdown', v_payment_breakdown,
    'receptionist_income', v_receptionist_income
  );
END;
$$;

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
  v_range_customers BIGINT := 0;
  v_range_services BIGINT := 0;
  v_range_service_value NUMERIC(12, 2) := 0;
  v_range_salary_payable NUMERIC(12, 2) := 0;
  v_range_pending_salary_total NUMERIC(12, 2) := 0;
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
  INTO v_range_customers, v_range_services, v_range_service_value
  FROM public.staff_service_assignments ssa
  JOIN public.transactions t ON t.id = ssa.transaction_id
  WHERE t.is_deleted = false
    AND t.transaction_type = 'INCOME'
    AND t.transaction_date BETWEEN v_range_start AND v_range_end;

  SELECT COALESCE(SUM(final_payable_amount), 0) INTO v_range_salary_payable
  FROM public.staff_daily_salary
  WHERE work_date BETWEEN v_range_start AND v_range_end;

  SELECT COALESCE(SUM(final_payable_amount), 0) INTO v_range_pending_salary_total
  FROM public.staff_daily_salary
  WHERE status IN ('PENDING', 'APPROVED')
    AND work_date BETWEEN v_range_start AND v_range_end;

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
    WHERE (sp.employment_status = 'ACTIVE' AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist')
       OR t.id IS NOT NULL
    GROUP BY sp.id, sp.employee_code, sp.full_name, sp.designation
    ORDER BY revenue DESC
    LIMIT 6
  ) ts;

  SELECT COALESCE(jsonb_agg(row_to_json(dc) ORDER BY dc.date), '[]'::jsonb)
  INTO v_daily_contribution
  FROM (
    SELECT
      d::date AS date,
      COALESCE(SUM(sa.attributed_amount), 0) AS attributed_revenue,
      COUNT(DISTINCT sa.tx_id) AS services
    FROM generate_series(v_range_start, v_range_end, interval '1 day') AS d
    LEFT JOIN (
      SELECT
        t.id AS tx_id,
        t.transaction_date,
        ssa.attributed_amount
      FROM public.staff_service_assignments ssa
      JOIN public.transactions t ON t.id = ssa.transaction_id
      WHERE t.is_deleted = false
        AND t.transaction_type = 'INCOME'
        AND t.transaction_date BETWEEN v_range_start AND v_range_end
    ) sa ON sa.transaction_date = d::date
    GROUP BY d::date
  ) dc;

  RETURN jsonb_build_object(
    'active_employees', v_active_employees,
    'range_customers', v_range_customers,
    'range_services', v_range_services,
    'range_service_value', v_range_service_value,
    'range_salary_payable', v_range_salary_payable,
    'range_pending_salary_total', v_range_pending_salary_total,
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

-- ----------------------------------------------------------------------------
-- 6. Req 10 — Attendance Session Status, Logout Tracking & Abandoned Sweeper
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.staff_clock_in(
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_accuracy_m NUMERIC DEFAULT NULL
)
RETURNS public.staff_daily_attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_staff public.staff_profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_distance_m NUMERIC(10, 2);
  v_existing public.staff_daily_attendance%ROWTYPE;
  v_saved public.staff_daily_attendance%ROWTYPE;
  v_has_branch_coords BOOLEAN;
  v_lat DOUBLE PRECISION;
  v_lng DOUBLE PRECISION;
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE profile_id = auth.uid();

  IF v_staff.id IS NULL THEN
    RAISE EXCEPTION 'No staff profile is linked to this login account.';
  END IF;

  IF v_staff.employment_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Only active employees can record attendance.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  v_has_branch_coords :=
    v_salon.branch_latitude IS NOT NULL
    AND v_salon.branch_longitude IS NOT NULL
    AND NOT (v_salon.branch_latitude = 0 AND v_salon.branch_longitude = 0);

  IF COALESCE(v_salon.geofence_enabled, true) THEN
    IF NOT v_has_branch_coords THEN
      RAISE EXCEPTION 'Branch attendance location has not been configured by the Admin yet.';
    END IF;

    IF p_lat IS NULL OR p_lng IS NULL
       OR p_lat = 'NaN'::double precision OR p_lng = 'NaN'::double precision
       OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180
       OR (p_lat = 0 AND p_lng = 0) THEN
      RAISE EXCEPTION 'Valid GPS location coordinates are required to clock in.';
    END IF;

    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
      RAISE EXCEPTION 'Valid GPS accuracy measurement is required to clock in.';
    END IF;

    IF p_accuracy_m > 500 THEN
      RAISE EXCEPTION 'Location signal accuracy is too low (%m). Please enable precise GPS and try again.', round(p_accuracy_m);
    END IF;

    v_lat := p_lat;
    v_lng := p_lng;
    v_distance_m := public.calculate_distance_meters(
      v_lat,
      v_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );

    IF v_distance_m > v_salon.attendance_radius_meters THEN
      RAISE EXCEPTION 'Clock-In blocked: You are %m away from the salon branch (allowed radius: %m).',
        round(v_distance_m), v_salon.attendance_radius_meters;
    END IF;
  ELSE
    IF p_lat IS NOT NULL AND p_lng IS NOT NULL
       AND p_lat <> 'NaN'::double precision AND p_lng <> 'NaN'::double precision
       AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180
       AND NOT (p_lat = 0 AND p_lng = 0) THEN
      v_lat := p_lat;
      v_lng := p_lng;
      v_distance_m := CASE
        WHEN v_has_branch_coords THEN public.calculate_distance_meters(v_lat, v_lng, v_salon.branch_latitude, v_salon.branch_longitude)
        ELSE NULL
      END;
    ELSE
      v_lat := NULL;
      v_lng := NULL;
      v_distance_m := NULL;
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.staff_daily_attendance
  WHERE staff_id = v_staff.id
    AND work_date = v_today
  FOR UPDATE;

  IF v_existing.id IS NOT NULL AND v_existing.clock_in_at IS NOT NULL THEN
    RAISE EXCEPTION 'You have already clocked in today.';
  END IF;

  INSERT INTO public.staff_daily_attendance (
    staff_id,
    work_date,
    status,
    session_status,
    clock_in_at,
    clock_in_lat,
    clock_in_lng,
    clock_in_distance_m,
    confirmed_by
  ) VALUES (
    v_staff.id,
    v_today,
    'PRESENT',
    'CLOCKED_IN',
    now(),
    v_lat,
    v_lng,
    v_distance_m,
    auth.uid()
  )
  ON CONFLICT (staff_id, work_date) DO UPDATE
  SET status = 'PRESENT',
      session_status = 'CLOCKED_IN',
      logout_at = NULL,
      clock_in_at = now(),
      clock_in_lat = EXCLUDED.clock_in_lat,
      clock_in_lng = EXCLUDED.clock_in_lng,
      clock_in_distance_m = EXCLUDED.clock_in_distance_m,
      confirmed_by = auth.uid(),
      updated_at = now()
  RETURNING * INTO v_saved;

  PERFORM public.recompute_single_staff_daily_salary(v_staff.id, v_today, false, false);

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_CLOCK_IN',
    'STAFF_ATTENDANCE',
    v_saved.id::text,
    NULL,
    to_jsonb(v_saved),
    jsonb_build_object(
      'staff_id', v_staff.id,
      'staff_name', v_staff.full_name,
      'employee_code', v_staff.employee_code,
      'distance_m', v_distance_m
    )
  );

  RETURN v_saved;
END;
$$;

CREATE OR REPLACE FUNCTION public.staff_clock_out(
  p_lat DOUBLE PRECISION,
  p_lng DOUBLE PRECISION,
  p_accuracy_m NUMERIC DEFAULT NULL
)
RETURNS public.staff_daily_attendance
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_staff public.staff_profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_distance_m NUMERIC(10, 2);
  v_existing public.staff_daily_attendance%ROWTYPE;
  v_worked_mins INTEGER;
  v_status TEXT;
  v_saved public.staff_daily_attendance%ROWTYPE;
  v_has_branch_coords BOOLEAN;
  v_lat DOUBLE PRECISION;
  v_lng DOUBLE PRECISION;
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE profile_id = auth.uid();

  IF v_staff.id IS NULL THEN
    RAISE EXCEPTION 'No staff profile is linked to this login account.';
  END IF;

  IF v_staff.employment_status <> 'ACTIVE' THEN
    RAISE EXCEPTION 'Only active employees can record attendance.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  v_has_branch_coords :=
    v_salon.branch_latitude IS NOT NULL
    AND v_salon.branch_longitude IS NOT NULL
    AND NOT (v_salon.branch_latitude = 0 AND v_salon.branch_longitude = 0);

  IF COALESCE(v_salon.geofence_enabled, true) THEN
    IF NOT v_has_branch_coords THEN
      RAISE EXCEPTION 'Branch attendance location has not been configured by the Admin yet.';
    END IF;

    IF p_lat IS NULL OR p_lng IS NULL
       OR p_lat = 'NaN'::double precision OR p_lng = 'NaN'::double precision
       OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180
       OR (p_lat = 0 AND p_lng = 0) THEN
      RAISE EXCEPTION 'Valid GPS location coordinates are required to clock out.';
    END IF;

    IF p_accuracy_m IS NULL OR p_accuracy_m < 0 THEN
      RAISE EXCEPTION 'Valid GPS accuracy measurement is required to clock out.';
    END IF;

    IF p_accuracy_m > 500 THEN
      RAISE EXCEPTION 'Location signal accuracy is too low (%m). Please enable precise GPS and try again.', round(p_accuracy_m);
    END IF;

    v_lat := p_lat;
    v_lng := p_lng;
    v_distance_m := public.calculate_distance_meters(
      v_lat,
      v_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );

    IF v_distance_m > v_salon.attendance_radius_meters THEN
      RAISE EXCEPTION 'Clock-Out blocked: You are %m away from the salon branch (allowed radius: %m).',
        round(v_distance_m), v_salon.attendance_radius_meters;
    END IF;
  ELSE
    IF p_lat IS NOT NULL AND p_lng IS NOT NULL
       AND p_lat <> 'NaN'::double precision AND p_lng <> 'NaN'::double precision
       AND p_lat BETWEEN -90 AND 90 AND p_lng BETWEEN -180 AND 180
       AND NOT (p_lat = 0 AND p_lng = 0) THEN
      v_lat := p_lat;
      v_lng := p_lng;
      v_distance_m := CASE
        WHEN v_has_branch_coords THEN public.calculate_distance_meters(v_lat, v_lng, v_salon.branch_latitude, v_salon.branch_longitude)
        ELSE NULL
      END;
    ELSE
      v_lat := NULL;
      v_lng := NULL;
      v_distance_m := NULL;
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.staff_daily_attendance
  WHERE staff_id = v_staff.id
    AND work_date IN (v_today, (v_today - INTERVAL '1 day')::date)
    AND clock_in_at IS NOT NULL
  ORDER BY (clock_out_at IS NULL) DESC, work_date DESC
  LIMIT 1
  FOR UPDATE;

  IF v_existing.id IS NULL THEN
    RAISE EXCEPTION 'You must clock in before clocking out.';
  END IF;

  IF v_existing.clock_out_at IS NOT NULL THEN
    RAISE EXCEPTION 'You have already clocked out today.';
  END IF;

  v_worked_mins := GREATEST(0, floor(extract(epoch FROM (now() - v_existing.clock_in_at)) / 60.0)::integer);
  v_status := public.resolve_attendance_status_from_hours(
    v_existing.clock_in_at,
    now(),
    v_worked_mins,
    COALESCE(v_salon.full_day_min_hours, 8.0),
    COALESCE(v_salon.half_day_min_hours, 4.0)
  );

  UPDATE public.staff_daily_attendance
  SET clock_out_at = now(),
      clock_out_lat = v_lat,
      clock_out_lng = v_lng,
      clock_out_distance_m = v_distance_m,
      worked_minutes = v_worked_mins,
      status = v_status,
      session_status = 'CLOCKED_OUT',
      updated_at = now()
  WHERE id = v_existing.id
  RETURNING * INTO v_saved;

  PERFORM public.recompute_single_staff_daily_salary(v_staff.id, v_existing.work_date, false, false);

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_CLOCK_OUT',
    'STAFF_ATTENDANCE',
    v_saved.id::text,
    to_jsonb(v_existing),
    to_jsonb(v_saved),
    jsonb_build_object(
      'staff_id', v_staff.id,
      'staff_name', v_staff.full_name,
      'employee_code', v_staff.employee_code,
      'work_date', v_existing.work_date,
      'worked_minutes', v_worked_mins,
      'derived_status', v_status,
      'distance_m', v_distance_m
    )
  );

  RETURN v_saved;
END;
$$;

-- Server-side session heartbeat (handles reconnection/refresh safely; detects abandoned sessions)
CREATE OR REPLACE FUNCTION public.heartbeat_user_session(p_session_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_timeout INTEGER := 120;
  v_auto_deact BOOLEAN := true;
  v_stale public.user_sessions%ROWTYPE;
  v_active public.user_sessions%ROWTYPE;
  v_new_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'deactivated', false, 'reason', 'Not authenticated');
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF v_profile.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'deactivated', false, 'reason', 'Profile not found');
  END IF;

  IF NOT v_profile.is_active OR v_profile.account_status <> 'ACTIVE' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'deactivated', true,
      'account_status', v_profile.account_status,
      'requires_admin_reactivation', v_profile.requires_admin_reactivation,
      'reason', COALESCE(v_profile.deactivated_reason, 'Your account has been deactivated. Contact Admin.')
    );
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;
  v_timeout := GREATEST(5, COALESCE(v_salon.inactivity_timeout_minutes, 120));
  v_auto_deact := COALESCE(v_salon.auto_deactivate_abandoned_sessions, true);

  IF v_profile.role IN ('RECEPTIONIST', 'STAFF') AND v_auto_deact THEN
    SELECT * INTO v_stale
    FROM public.user_sessions
    WHERE user_id = v_uid
      AND status = 'ACTIVE'
      AND last_heartbeat_at < (now() - make_interval(mins => v_timeout))
    ORDER BY last_heartbeat_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_stale.id IS NOT NULL THEN
      UPDATE public.user_sessions
      SET status = 'ABANDONED',
          abandoned_at = now()
      WHERE user_id = v_uid
        AND status = 'ACTIVE'
        AND last_heartbeat_at < (now() - make_interval(mins => v_timeout));

      UPDATE public.staff_daily_attendance a
      SET session_status = 'ABANDONED',
          updated_at = now()
      FROM public.staff_profiles sp
      WHERE sp.profile_id = v_uid
        AND a.staff_id = sp.id
        AND a.clock_out_at IS NULL
        AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN';

      UPDATE public.profiles
      SET is_active = false,
          account_status = 'REQUIRES_ADMIN_REACTIVATION',
          requires_admin_reactivation = true,
          abandoned_at = now(),
          deactivated_reason = 'Abandoned session without logout (' || v_timeout || 'm inactivity limit exceeded)'
      WHERE id = v_uid;

      PERFORM public.write_audit_log(
        v_uid,
        'SESSION_ABANDONED_DEACTIVATED',
        'PROFILE',
        v_uid::text,
        jsonb_build_object('is_active', true, 'account_status', 'ACTIVE'),
        jsonb_build_object('is_active', false, 'account_status', 'REQUIRES_ADMIN_REACTIVATION'),
        jsonb_build_object(
          'full_name', v_profile.full_name,
          'email', v_profile.email,
          'role', v_profile.role,
          'timeout_minutes', v_timeout,
          'last_heartbeat_at', v_stale.last_heartbeat_at
        )
      );

      RETURN jsonb_build_object(
        'ok', false,
        'deactivated', true,
        'account_status', 'REQUIRES_ADMIN_REACTIVATION',
        'requires_admin_reactivation', true,
        'reason', 'Your session expired without logging out. Contact Admin to reactivate your account.'
      );
    END IF;
  END IF;

  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_active
    FROM public.user_sessions
    WHERE id = p_session_id
      AND user_id = v_uid
      AND status = 'ACTIVE'
    FOR UPDATE;
  END IF;

  IF v_active.id IS NOT NULL THEN
    UPDATE public.user_sessions
    SET last_heartbeat_at = now()
    WHERE id = v_active.id;
    v_new_id := v_active.id;
  ELSE
    -- Close any overlapping active rows cleanly on new active browser session
    UPDATE public.user_sessions
    SET status = 'LOGGED_OUT',
        logged_out_at = COALESCE(logged_out_at, now())
    WHERE user_id = v_uid
      AND status = 'ACTIVE';

    INSERT INTO public.user_sessions (user_id, user_role, status, started_at, last_heartbeat_at)
    VALUES (v_uid, v_profile.role, 'ACTIVE', now(), now())
    RETURNING id INTO v_new_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'deactivated', false,
    'session_id', v_new_id,
    'timeout_minutes', v_timeout
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.heartbeat_user_session(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_user_session(UUID) TO authenticated;

-- Normal logout RPC (marks session LOGGED_OUT and attendance/session CLOCKED_OUT without deactivating)
CREATE OR REPLACE FUNCTION public.record_normal_logout(p_session_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;

  UPDATE public.user_sessions
  SET status = 'LOGGED_OUT',
      logged_out_at = now()
  WHERE user_id = v_uid
    AND status = 'ACTIVE'
    AND (p_session_id IS NULL OR id = p_session_id);

  UPDATE public.staff_daily_attendance a
  SET logout_at = now(),
      session_status = CASE
        WHEN COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN' THEN 'CLOCKED_OUT'
        ELSE a.session_status
      END,
      updated_at = now()
  FROM public.staff_profiles sp
  WHERE sp.profile_id = v_uid
    AND a.staff_id = sp.id
    AND a.work_date IN ((now() AT TIME ZONE 'Asia/Kolkata')::date, ((now() AT TIME ZONE 'Asia/Kolkata')::date - INTERVAL '1 day')::date)
    AND a.clock_out_at IS NULL;

  PERFORM public.write_audit_log(
    v_uid,
    'LOGOUT',
    'PROFILE',
    v_uid::text,
    NULL,
    NULL,
    jsonb_build_object(
      'source', 'confirmed_logout',
      'full_name', v_profile.full_name,
      'email', v_profile.email
    )
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_normal_logout(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_normal_logout(UUID) TO authenticated;

-- Global sweep RPC for Admin / Edge Function watchdog (handles closed-browser abandonment)
CREATE OR REPLACE FUNCTION public.sweep_abandoned_sessions()
RETURNS TABLE (
  user_id UUID,
  email TEXT,
  full_name TEXT,
  role TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_salon public.salon_settings%ROWTYPE;
  v_timeout INTEGER := 120;
  v_rec RECORD;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: Admin or server context required.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;
  IF NOT COALESCE(v_salon.auto_deactivate_abandoned_sessions, true) THEN
    RETURN;
  END IF;

  v_timeout := GREATEST(5, COALESCE(v_salon.inactivity_timeout_minutes, 120));

  FOR v_rec IN
    SELECT DISTINCT ON (s.user_id)
      s.user_id,
      s.last_heartbeat_at,
      p.email,
      p.full_name,
      p.role
    FROM public.user_sessions s
    JOIN public.profiles p ON p.id = s.user_id
    WHERE s.status = 'ACTIVE'
      AND s.user_role IN ('RECEPTIONIST', 'STAFF')
      AND p.role IN ('RECEPTIONIST', 'STAFF')
      AND p.is_active = true
      AND s.last_heartbeat_at < (now() - make_interval(mins => v_timeout))
    ORDER BY s.user_id, s.last_heartbeat_at DESC
  LOOP
    UPDATE public.user_sessions
    SET status = 'ABANDONED',
        abandoned_at = now()
    WHERE user_sessions.user_id = v_rec.user_id
      AND status = 'ACTIVE';

    UPDATE public.staff_daily_attendance a
    SET session_status = 'ABANDONED',
        updated_at = now()
    FROM public.staff_profiles sp
    WHERE sp.profile_id = v_rec.user_id
      AND a.staff_id = sp.id
      AND a.clock_out_at IS NULL
      AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN';

    UPDATE public.profiles
    SET is_active = false,
        account_status = 'REQUIRES_ADMIN_REACTIVATION',
        requires_admin_reactivation = true,
        abandoned_at = now(),
        deactivated_reason = 'Abandoned session without logout (' || v_timeout || 'm inactivity limit exceeded)'
    WHERE id = v_rec.user_id;

    PERFORM public.write_audit_log(
      COALESCE(auth.uid(), v_rec.user_id),
      'SESSION_ABANDONED_DEACTIVATED',
      'PROFILE',
      v_rec.user_id::text,
      jsonb_build_object('is_active', true, 'account_status', 'ACTIVE'),
      jsonb_build_object('is_active', false, 'account_status', 'REQUIRES_ADMIN_REACTIVATION'),
      jsonb_build_object(
        'full_name', v_rec.full_name,
        'email', v_rec.email,
        'role', v_rec.role,
        'timeout_minutes', v_timeout,
        'last_heartbeat_at', v_rec.last_heartbeat_at
      )
    );

    user_id := v_rec.user_id;
    email := v_rec.email;
    full_name := v_rec.full_name;
    role := v_rec.role;
    RETURN NEXT;
  END LOOP;
  RETURN;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sweep_abandoned_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sweep_abandoned_sessions() TO authenticated;
