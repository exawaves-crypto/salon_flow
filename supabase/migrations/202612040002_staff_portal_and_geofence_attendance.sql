-- ============================================================================
-- SalonFlow ERP — Migration 202612040002: Employee Login ('STAFF' Role),
-- Branch Location Geofencing, Customizable Working Hours & Clock-In/Out
-- ============================================================================

-- 1. Extend profiles.role to allow 'STAFF'
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  ALTER TABLE public.profiles
    ADD CONSTRAINT chk_profiles_role CHECK (role IN ('ADMIN', 'RECEPTIONIST', 'STAFF'));
END;
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'STAFF', false);
$$;

-- 2. Optional Link From staff_profiles -> profiles (only when Admin provisions Staff Login)
ALTER TABLE public.staff_profiles
  ADD COLUMN IF NOT EXISTS profile_id UUID UNIQUE REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_staff_profiles_profile_id
  ON public.staff_profiles(profile_id);

-- 3. Extend salon_settings with Branch Attendance Location & Customizable Hours Rules
ALTER TABLE public.salon_settings
  ADD COLUMN IF NOT EXISTS branch_latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS branch_longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS attendance_radius_meters INTEGER NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS geofence_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS full_day_min_hours NUMERIC(4, 2) NOT NULL DEFAULT 8.00,
  ADD COLUMN IF NOT EXISTS half_day_min_hours NUMERIC(4, 2) NOT NULL DEFAULT 4.00;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_salon_attendance_radius') THEN
    ALTER TABLE public.salon_settings
      ADD CONSTRAINT chk_salon_attendance_radius
      CHECK (attendance_radius_meters >= 20 AND attendance_radius_meters <= 5000);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_salon_full_day_hours') THEN
    ALTER TABLE public.salon_settings
      ADD CONSTRAINT chk_salon_full_day_hours
      CHECK (full_day_min_hours > 0 AND full_day_min_hours <= 24);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_salon_half_day_hours') THEN
    ALTER TABLE public.salon_settings
      ADD CONSTRAINT chk_salon_half_day_hours
      CHECK (half_day_min_hours > 0 AND half_day_min_hours <= 24);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_salon_hours_order') THEN
    ALTER TABLE public.salon_settings
      ADD CONSTRAINT chk_salon_hours_order
      CHECK (full_day_min_hours >= half_day_min_hours);
  END IF;
END;
$$;

-- 4. Extend staff_daily_attendance with Clock-In / Clock-Out & Geofence Verification Data
ALTER TABLE public.staff_daily_attendance
  ADD COLUMN IF NOT EXISTS clock_in_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS clock_out_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS clock_in_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_in_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_in_distance_m NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS clock_out_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_out_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS clock_out_distance_m NUMERIC(10, 2),
  ADD COLUMN IF NOT EXISTS worked_minutes INTEGER CHECK (worked_minutes IS NULL OR worked_minutes >= 0);

-- 5. Retire Previous Manual Admin Attendance Workflow
REVOKE EXECUTE ON FUNCTION public.upsert_staff_daily_attendance(UUID, DATE, TEXT, TEXT) FROM anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.bulk_mark_staff_attendance(DATE, UUID[], TEXT) FROM anon, authenticated;

REVOKE INSERT, UPDATE, DELETE ON public.staff_daily_attendance FROM anon, authenticated;

DROP POLICY IF EXISTS staff_attendance_admin_all ON public.staff_daily_attendance;
DROP POLICY IF EXISTS staff_attendance_select_policy ON public.staff_daily_attendance;
CREATE POLICY staff_attendance_select_policy ON public.staff_daily_attendance
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_staff()
      AND EXISTS (
        SELECT 1 FROM public.staff_profiles sp
        WHERE sp.id = staff_id
          AND sp.profile_id = auth.uid()
      )
    )
  );

-- Restrict direct table SELECT for 'STAFF' on assignments so Receptionist & Staff remain isolated
-- Note: staff_profiles / staff_daily_salary / staff_salary_payments remain Admin-only via RLS;
-- Employee Portal fetches its own scoped summary safely via get_my_staff_portal_summary().

-- 6. Haversine Distance Helper (Meters)
CREATE OR REPLACE FUNCTION public.calculate_distance_meters(
  p_lat1 DOUBLE PRECISION,
  p_lng1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lng2 DOUBLE PRECISION
)
RETURNS NUMERIC
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_earth_radius DOUBLE PRECISION := 6371000.0;
  v_dlat DOUBLE PRECISION;
  v_dlng DOUBLE PRECISION;
  v_a DOUBLE PRECISION;
  v_c DOUBLE PRECISION;
BEGIN
  IF p_lat1 IS NULL OR p_lng1 IS NULL OR p_lat2 IS NULL OR p_lng2 IS NULL THEN
    RETURN NULL;
  END IF;

  v_dlat := radians(p_lat2 - p_lat1);
  v_dlng := radians(p_lng2 - p_lng1);

  v_a := sin(v_dlat / 2.0) * sin(v_dlat / 2.0)
       + cos(radians(p_lat1)) * cos(radians(p_lat2))
       * sin(v_dlng / 2.0) * sin(v_dlng / 2.0);
  v_c := 2.0 * atan2(sqrt(v_a), sqrt(GREATEST(0.0, 1.0 - v_a)));

  RETURN round((v_earth_radius * v_c)::numeric, 2);
END;
$$;

-- 7. Derive Attendance Status From Clock-In / Clock-Out & Admin Hours Rules
CREATE OR REPLACE FUNCTION public.resolve_attendance_status_from_hours(
  p_clock_in TIMESTAMPTZ,
  p_clock_out TIMESTAMPTZ,
  p_worked_minutes INTEGER,
  p_full_hours NUMERIC,
  p_half_hours NUMERIC
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_full_mins INTEGER := GREATEST(1, round(COALESCE(p_full_hours, 8.0) * 60)::integer);
  v_half_mins INTEGER := GREATEST(1, round(COALESCE(p_half_hours, 4.0) * 60)::integer);
BEGIN
  IF p_clock_in IS NULL THEN
    RETURN 'ABSENT';
  END IF;

  -- Active shift (clocked in today, not clocked out yet)
  IF p_clock_out IS NULL THEN
    RETURN 'PRESENT';
  END IF;

  IF COALESCE(p_worked_minutes, 0) >= v_full_mins THEN
    RETURN 'PRESENT';
  ELSIF COALESCE(p_worked_minutes, 0) >= v_half_mins THEN
    RETURN 'HALF_DAY';
  ELSE
    RETURN 'ABSENT';
  END IF;
END;
$$;

-- 8. Update Daily Salary Recomputation to Derive Attendance From Clock-In/Out + Hours Rules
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

-- 9. Geofenced Staff Clock-In RPC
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

  IF COALESCE(v_salon.geofence_enabled, true) THEN
    IF v_salon.branch_latitude IS NULL OR v_salon.branch_longitude IS NULL THEN
      RAISE EXCEPTION 'Branch attendance location has not been configured by the Admin yet.';
    END IF;

    IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
      RAISE EXCEPTION 'Valid GPS location coordinates are required to clock in.';
    END IF;

    IF p_accuracy_m IS NOT NULL AND p_accuracy_m > 500 THEN
      RAISE EXCEPTION 'Location signal accuracy is too low (%m). Please enable precise GPS and try again.', round(p_accuracy_m);
    END IF;

    v_distance_m := public.calculate_distance_meters(
      p_lat,
      p_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );

    IF v_distance_m > v_salon.attendance_radius_meters THEN
      RAISE EXCEPTION 'Clock-In blocked: You are %m away from the salon branch (allowed radius: %m).',
        round(v_distance_m), v_salon.attendance_radius_meters;
    END IF;
  ELSE
    v_distance_m := public.calculate_distance_meters(
      p_lat,
      p_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );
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
    clock_in_at,
    clock_in_lat,
    clock_in_lng,
    clock_in_distance_m,
    confirmed_by
  ) VALUES (
    v_staff.id,
    v_today,
    'PRESENT',
    now(),
    p_lat,
    p_lng,
    v_distance_m,
    auth.uid()
  )
  ON CONFLICT (staff_id, work_date) DO UPDATE
  SET status = 'PRESENT',
      clock_in_at = now(),
      clock_in_lat = EXCLUDED.clock_in_lat,
      clock_in_lng = EXCLUDED.clock_in_lng,
      clock_in_distance_m = EXCLUDED.clock_in_distance_m,
      confirmed_by = auth.uid(),
      updated_at = now()
  RETURNING * INTO v_saved;

  PERFORM public.recompute_single_staff_daily_salary(v_staff.id, v_today, false);

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_CLOCK_IN',
    'STAFF_ATTENDANCE',
    v_saved.id::text,
    NULL,
    to_jsonb(v_saved),
    jsonb_build_object(
      'staff_id', v_staff.id,
      'employee_code', v_staff.employee_code,
      'distance_m', v_distance_m
    )
  );

  RETURN v_saved;
END;
$$;

-- 10. Geofenced Staff Clock-Out RPC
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

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  IF COALESCE(v_salon.geofence_enabled, true) THEN
    IF v_salon.branch_latitude IS NULL OR v_salon.branch_longitude IS NULL THEN
      RAISE EXCEPTION 'Branch attendance location has not been configured by the Admin yet.';
    END IF;

    IF p_lat IS NULL OR p_lng IS NULL OR p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180 THEN
      RAISE EXCEPTION 'Valid GPS location coordinates are required to clock out.';
    END IF;

    IF p_accuracy_m IS NOT NULL AND p_accuracy_m > 500 THEN
      RAISE EXCEPTION 'Location signal accuracy is too low (%m). Please enable precise GPS and try again.', round(p_accuracy_m);
    END IF;

    v_distance_m := public.calculate_distance_meters(
      p_lat,
      p_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );

    IF v_distance_m > v_salon.attendance_radius_meters THEN
      RAISE EXCEPTION 'Clock-Out blocked: You are %m away from the salon branch (allowed radius: %m).',
        round(v_distance_m), v_salon.attendance_radius_meters;
    END IF;
  ELSE
    v_distance_m := public.calculate_distance_meters(
      p_lat,
      p_lng,
      v_salon.branch_latitude,
      v_salon.branch_longitude
    );
  END IF;

  SELECT * INTO v_existing
  FROM public.staff_daily_attendance
  WHERE staff_id = v_staff.id
    AND work_date = v_today
  FOR UPDATE;

  IF v_existing.id IS NULL OR v_existing.clock_in_at IS NULL THEN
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
      clock_out_lat = p_lat,
      clock_out_lng = p_lng,
      clock_out_distance_m = v_distance_m,
      worked_minutes = v_worked_mins,
      status = v_status,
      updated_at = now()
  WHERE id = v_existing.id
  RETURNING * INTO v_saved;

  PERFORM public.recompute_single_staff_daily_salary(v_staff.id, v_today, false);

  PERFORM public.write_audit_log(
    auth.uid(),
    'STAFF_CLOCK_OUT',
    'STAFF_ATTENDANCE',
    v_saved.id::text,
    to_jsonb(v_existing),
    to_jsonb(v_saved),
    jsonb_build_object(
      'staff_id', v_staff.id,
      'employee_code', v_staff.employee_code,
      'worked_minutes', v_worked_mins,
      'derived_status', v_status,
      'distance_m', v_distance_m
    )
  );

  RETURN v_saved;
END;
$$;

-- 11. Scoped Employee Portal Summary RPC (Strictly Own Settled Pay, Salary History & Attendance)
CREATE OR REPLACE FUNCTION public.get_my_staff_portal_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_staff public.staff_profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_today_att JSONB;
  v_settled_total NUMERIC(12, 2) := 0;
  v_settled_days BIGINT := 0;
  v_last_payment JSONB;
  v_history JSONB;
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
  END IF;

  SELECT * INTO v_staff
  FROM public.staff_profiles
  WHERE profile_id = auth.uid();

  IF v_staff.id IS NULL THEN
    RAISE EXCEPTION 'Staff profile not found for your account.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  SELECT to_jsonb(a) INTO v_today_att
  FROM (
    SELECT
      id,
      work_date,
      status,
      clock_in_at,
      clock_out_at,
      worked_minutes,
      clock_in_distance_m,
      clock_out_distance_m
    FROM public.staff_daily_attendance
    WHERE staff_id = v_staff.id
      AND work_date = v_today
  ) a;

  SELECT
    COALESCE(SUM(paid_amount), 0) + COALESCE((
      SELECT SUM(adjustment_amount)
      FROM public.staff_salary_adjustments
      WHERE staff_id = v_staff.id
    ), 0),
    COUNT(*)
  INTO v_settled_total, v_settled_days
  FROM public.staff_salary_payments
  WHERE staff_id = v_staff.id;

  SELECT to_jsonb(lp) INTO v_last_payment
  FROM (
    SELECT paid_amount, payment_method, payment_date, work_date
    FROM public.staff_salary_payments
    WHERE staff_id = v_staff.id
    ORDER BY payment_date DESC, created_at DESC
    LIMIT 1
  ) lp;

  SELECT COALESCE(jsonb_agg(row_to_json(h) ORDER BY h.work_date DESC), '[]'::jsonb)
  INTO v_history
  FROM (
    SELECT
      d.work_date,
      COALESCE(sds.status, 'NOT_CALCULATED') AS salary_status,
      GREATEST(0, COALESCE(ssp.paid_amount, sds.final_payable_amount, 0) + COALESCE((
        SELECT SUM(adj.adjustment_amount)
        FROM public.staff_salary_adjustments adj
        WHERE adj.daily_salary_id = sds.id
      ), 0)) AS amount,
      ssp.payment_method,
      ssp.payment_date,
      att.status AS attendance_status,
      att.clock_in_at,
      att.clock_out_at,
      att.worked_minutes
    FROM (
      SELECT work_date FROM public.staff_daily_salary WHERE staff_id = v_staff.id
      UNION
      SELECT work_date FROM public.staff_daily_attendance WHERE staff_id = v_staff.id
    ) d
    LEFT JOIN public.staff_daily_salary sds
      ON sds.staff_id = v_staff.id AND sds.work_date = d.work_date
    LEFT JOIN public.staff_salary_payments ssp
      ON ssp.daily_salary_id = sds.id
    LEFT JOIN public.staff_daily_attendance att
      ON att.staff_id = v_staff.id AND att.work_date = d.work_date
    ORDER BY d.work_date DESC
    LIMIT 90
  ) h;

  RETURN jsonb_build_object(
    'today_date', v_today,
    'staff', jsonb_build_object(
      'id', v_staff.id,
      'employee_code', v_staff.employee_code,
      'full_name', v_staff.full_name,
      'designation', v_staff.designation,
      'employment_status', v_staff.employment_status,
      'joining_date', v_staff.joining_date
    ),
    'branch', jsonb_build_object(
      'salon_name', v_salon.salon_name,
      'branch_latitude', v_salon.branch_latitude,
      'branch_longitude', v_salon.branch_longitude,
      'attendance_radius_meters', v_salon.attendance_radius_meters,
      'geofence_enabled', v_salon.geofence_enabled,
      'full_day_min_hours', v_salon.full_day_min_hours,
      'half_day_min_hours', v_salon.half_day_min_hours
    ),
    'today_attendance', v_today_att,
    'settled_total', GREATEST(0, v_settled_total),
    'settled_days_count', v_settled_days,
    'last_payment', v_last_payment,
    'salary_history', v_history
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.calculate_distance_meters(DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_clock_in(DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.staff_clock_out(DOUBLE PRECISION, DOUBLE PRECISION, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_staff_portal_summary() TO authenticated;
