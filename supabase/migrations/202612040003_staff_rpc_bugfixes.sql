-- ============================================================================
-- SalonFlow ERP — Migration 202612040003: Staff RPC & Analytics Bugfixes
-- ============================================================================
-- Ensures clean idempotent patches for environments that already executed
-- 202612040001 and 202612040002 before the bugfix pass:
--   1. Clear any accidentally saved (0, 0) Null-Island branch coordinates
--   2. admin_update_transaction_with_staff (preserve vs clear staff assignments)
--   3. get_staff_performance_summary (v_daily_trend unattributed sales leak)
--   4. admin_staff_dashboard_summary (v_top_staff date-range filtering)
--   5. get_my_staff_portal_summary (add post-payment salary adjustments to history)
-- ============================================================================

UPDATE public.salon_settings
SET branch_latitude = NULL,
    branch_longitude = NULL
WHERE branch_latitude = 0
  AND branch_longitude = 0;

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
    ELSIF jsonb_typeof(p_staff_assignments) = 'array' AND jsonb_array_length(p_staff_assignments) = 0 THEN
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
