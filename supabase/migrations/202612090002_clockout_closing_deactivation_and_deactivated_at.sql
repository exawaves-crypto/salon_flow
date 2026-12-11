-- ============================================================================
-- SalonFlow ERP — Migration 202612090002:
--   1. Add missing profiles.deactivated_at column
--   2. Move automatic account deactivation strictly to MISSED CLOCK-OUT past
--      shop closing_time + clockout_grace_minutes (default 30 min).
--      Normal Login / Sign Out never triggers deactivation or alters attendance.
-- ============================================================================

-- 1. Fix missing column queried by Staff Directory & Edge Functions
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS deactivated_at TIMESTAMPTZ;

-- 2. Configurable missed clock-out grace period on salon_settings (default 30 mins)
ALTER TABLE public.salon_settings
  ADD COLUMN IF NOT EXISTS clockout_grace_minutes INTEGER NOT NULL DEFAULT 30
    CHECK (clockout_grace_minutes BETWEEN 0 AND 240),
  ADD COLUMN IF NOT EXISTS auto_deactivate_missed_clockout BOOLEAN NOT NULL DEFAULT true;

-- 3. Update active clocked-in check so overdue unclosed shifts after cutoff are excluded
CREATE OR REPLACE FUNCTION public.is_staff_currently_clocked_in(p_staff_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_salon public.salon_settings%ROWTYPE;
  v_closing TIME := '21:00:00'::time;
  v_grace INTEGER := 30;
BEGIN
  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;
  v_closing := COALESCE(v_salon.closing_time, '21:00:00'::time);
  v_grace := GREATEST(0, COALESCE(v_salon.clockout_grace_minutes, 30));

  RETURN EXISTS (
    SELECT 1
    FROM public.staff_profiles sp
    JOIN public.staff_daily_attendance a ON a.staff_id = sp.id
    WHERE sp.id = p_staff_id
      AND sp.employment_status = 'ACTIVE'
      AND lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
      AND a.work_date = v_today
      AND a.clock_in_at IS NOT NULL
      AND a.clock_out_at IS NULL
      AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN'
      AND (
        NOT COALESCE(v_salon.auto_deactivate_missed_clockout, true)
        OR a.clock_in_at > ((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata')
        OR now() < (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace))
      )
  );
END;
$$;

-- 4. Shared internal helper: check & deactivate missed clock-outs past (closing_time + grace)
CREATE OR REPLACE FUNCTION public._deactivate_if_missed_clockout_for_user(p_user_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_closing TIME := '21:00:00'::time;
  v_grace INTEGER := 30;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_missed RECORD;
  v_reason TEXT;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF v_profile.id IS NULL THEN
    RETURN jsonb_build_object('deactivated', false);
  END IF;

  IF NOT v_profile.is_active OR v_profile.account_status <> 'ACTIVE' THEN
    RETURN jsonb_build_object(
      'deactivated', true,
      'account_status', v_profile.account_status,
      'requires_admin_reactivation', v_profile.requires_admin_reactivation,
      'reason', COALESCE(v_profile.deactivated_reason, 'Your account is deactivated. Contact the salon administrator.')
    );
  END IF;

  IF v_profile.role NOT IN ('RECEPTIONIST', 'STAFF') THEN
    RETURN jsonb_build_object('deactivated', false);
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;
  IF NOT COALESCE(v_salon.auto_deactivate_missed_clockout, true) THEN
    RETURN jsonb_build_object('deactivated', false);
  END IF;

  v_closing := COALESCE(v_salon.closing_time, '21:00:00'::time);
  v_grace := GREATEST(0, COALESCE(v_salon.clockout_grace_minutes, 30));

  SELECT
    a.id AS attendance_id,
    a.work_date,
    a.clock_in_at,
    sp.id AS staff_id,
    sp.full_name AS staff_name,
    sp.employee_code,
    ((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') AS closing_ts,
    (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace)) AS cutoff_ts
  INTO v_missed
  FROM public.staff_profiles sp
  JOIN public.staff_daily_attendance a ON a.staff_id = sp.id
  WHERE sp.profile_id = p_user_id
    AND a.clock_in_at IS NOT NULL
    AND a.clock_out_at IS NULL
    AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN'
    AND (
      (a.work_date < v_today AND now() >= (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace)))
      OR (
        a.work_date = v_today
        AND a.clock_in_at < (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace))
        AND now() >= (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace))
      )
    )
  ORDER BY a.work_date DESC
  LIMIT 1;

  IF v_missed.attendance_id IS NULL THEN
    RETURN jsonb_build_object('deactivated', false);
  END IF;

  v_reason := format(
    'Missed Clock-Out on %s after shop closing time (%s + %sm grace)',
    to_char(v_missed.work_date, 'DD Mon YYYY'),
    to_char(v_closing, 'HH12:MI AM'),
    v_grace
  );

  UPDATE public.staff_daily_attendance
  SET session_status = 'ABANDONED',
      updated_at = now()
  WHERE id = v_missed.attendance_id;

  UPDATE public.user_sessions
  SET status = 'ABANDONED',
      abandoned_at = now()
  WHERE user_id = p_user_id
    AND status = 'ACTIVE';

  UPDATE public.profiles
  SET is_active = false,
      account_status = 'REQUIRES_ADMIN_REACTIVATION',
      requires_admin_reactivation = true,
      abandoned_at = now(),
      deactivated_at = now(),
      deactivated_reason = v_reason
  WHERE id = p_user_id;

  PERFORM public.write_audit_log(
    COALESCE(auth.uid(), p_user_id),
    'MISSED_CLOCKOUT_DEACTIVATED',
    'PROFILE',
    p_user_id::text,
    jsonb_build_object('is_active', true, 'account_status', 'ACTIVE'),
    jsonb_build_object('is_active', false, 'account_status', 'REQUIRES_ADMIN_REACTIVATION'),
    jsonb_build_object(
      'staff_id', v_missed.staff_id,
      'staff_name', v_missed.staff_name,
      'employee_code', v_missed.employee_code,
      'full_name', v_profile.full_name,
      'email', v_profile.email,
      'role', v_profile.role,
      'work_date', v_missed.work_date,
      'clock_in_at', v_missed.clock_in_at,
      'closing_time', v_closing,
      'grace_minutes', v_grace,
      'cutoff_at', v_missed.cutoff_ts
    )
  );

  RETURN jsonb_build_object(
    'deactivated', true,
    'account_status', 'REQUIRES_ADMIN_REACTIVATION',
    'requires_admin_reactivation', true,
    'reason', v_reason
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public._deactivate_if_missed_clockout_for_user(UUID) FROM PUBLIC, anon, authenticated;

-- 5. Update heartbeat_user_session: NEVER deactivate due to login inactivity;
--    ONLY check whether the user missed Clock-Out past closing time + grace.
CREATE OR REPLACE FUNCTION public.heartbeat_user_session(p_session_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_check JSONB;
  v_active public.user_sessions%ROWTYPE;
  v_new_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'deactivated', false, 'reason', 'Not authenticated');
  END IF;

  v_check := public._deactivate_if_missed_clockout_for_user(v_uid);
  IF COALESCE((v_check->>'deactivated')::boolean, false) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'deactivated', true,
      'account_status', v_check->>'account_status',
      'requires_admin_reactivation', COALESCE((v_check->>'requires_admin_reactivation')::boolean, true),
      'reason', v_check->>'reason'
    );
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;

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
    'session_id', v_new_id
  );
END;
$$;

-- 6. Update record_normal_logout: Signing out NEVER changes Clock-In/Out attendance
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

  PERFORM public.write_audit_log(
    v_uid,
    'LOGOUT',
    'PROFILE',
    v_uid::text,
    NULL,
    NULL,
    jsonb_build_object(
      'source', 'web_client_signout',
      'full_name', v_profile.full_name,
      'email', v_profile.email
    )
  );

  RETURN jsonb_build_object('ok', true);
END;
$$;

-- 7. Update sweep_abandoned_sessions: sweep strictly for MISSED CLOCK-OUT past closing_time + grace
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
  v_closing TIME := '21:00:00'::time;
  v_grace INTEGER := 30;
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_rec RECORD;
  v_res JSONB;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Forbidden: Admin or server context required.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;
  IF NOT COALESCE(v_salon.auto_deactivate_missed_clockout, true) THEN
    RETURN;
  END IF;

  v_closing := COALESCE(v_salon.closing_time, '21:00:00'::time);
  v_grace := GREATEST(0, COALESCE(v_salon.clockout_grace_minutes, 30));

  FOR v_rec IN
    SELECT DISTINCT p.id, p.email, p.full_name, p.role
    FROM public.profiles p
    JOIN public.staff_profiles sp ON sp.profile_id = p.id
    JOIN public.staff_daily_attendance a ON a.staff_id = sp.id
    WHERE p.role IN ('RECEPTIONIST', 'STAFF')
      AND p.is_active = true
      AND p.account_status = 'ACTIVE'
      AND a.clock_in_at IS NOT NULL
      AND a.clock_out_at IS NULL
      AND COALESCE(a.session_status, 'CLOCKED_IN') = 'CLOCKED_IN'
      AND (
        (a.work_date < v_today AND now() >= (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace)))
        OR (
          a.work_date = v_today
          AND a.clock_in_at < (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace))
          AND now() >= (((a.work_date::timestamp + v_closing) AT TIME ZONE 'Asia/Kolkata') + make_interval(mins => v_grace))
        )
      )
  LOOP
    v_res := public._deactivate_if_missed_clockout_for_user(v_rec.id);
    IF COALESCE((v_res->>'deactivated')::boolean, false) THEN
      user_id := v_rec.id;
      email := v_rec.email;
      full_name := v_rec.full_name;
      role := v_rec.role;
      RETURN NEXT;
    END IF;
  END LOOP;
  RETURN;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sweep_abandoned_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sweep_abandoned_sessions() TO authenticated;

-- 8. Block Clock-In before shop opening_time or at/after shop closing_time (IST)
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
  v_now_ist_time TIME := (now() AT TIME ZONE 'Asia/Kolkata')::time;
  v_staff public.staff_profiles%ROWTYPE;
  v_salon public.salon_settings%ROWTYPE;
  v_open TIME := '09:00:00'::time;
  v_close TIME := '21:00:00'::time;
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
  v_open := COALESCE(v_salon.opening_time, '09:00:00'::time);
  v_close := COALESCE(v_salon.closing_time, '21:00:00'::time);

  IF v_now_ist_time < v_open THEN
    RAISE EXCEPTION 'Clock-In is not open yet. Salon opening time is % (IST).',
      to_char(v_open, 'HH12:MI AM');
  END IF;

  IF v_now_ist_time >= v_close THEN
    RAISE EXCEPTION 'Clock-In is closed after shop closing time (% IST).',
      to_char(v_close, 'HH12:MI AM');
  END IF;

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

-- 9. Expose opening_time & closing_time in get_my_staff_portal_summary branch payload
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

  IF v_staff.employment_status = 'INACTIVE' THEN
    RAISE EXCEPTION 'Your staff profile has been marked inactive. Contact the salon administrator.';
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
      AND (
        work_date = v_today
        OR (work_date = (v_today - INTERVAL '1 day')::date AND clock_in_at IS NOT NULL AND clock_out_at IS NULL)
      )
    ORDER BY (work_date = v_today) DESC, work_date DESC
    LIMIT 1
  ) a;

  SELECT
    COALESCE(SUM(GREATEST(0, ssp.paid_amount + COALESCE((
      SELECT SUM(adj.adjustment_amount)
      FROM public.staff_salary_adjustments adj
      WHERE adj.daily_salary_id = ssp.daily_salary_id
    ), 0))), 0),
    COUNT(*)
  INTO v_settled_total, v_settled_days
  FROM public.staff_salary_payments ssp
  WHERE ssp.staff_id = v_staff.id;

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
      'half_day_min_hours', v_salon.half_day_min_hours,
      'opening_time', to_char(COALESCE(v_salon.opening_time, '09:00:00'::time), 'HH24:MI:SS'),
      'closing_time', to_char(COALESCE(v_salon.closing_time, '21:00:00'::time), 'HH24:MI:SS')
    ),
    'today_attendance', v_today_att,
    'settled_total', GREATEST(0, v_settled_total),
    'settled_days_count', v_settled_days,
    'last_payment', v_last_payment,
    'salary_history', v_history
  );
END;
$$;
