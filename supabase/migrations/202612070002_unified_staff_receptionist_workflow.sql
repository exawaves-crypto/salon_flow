-- ============================================================================
-- SalonFlow ERP — Migration 202612070002: Unified Staff & Receptionist
-- Workflow (Stylist & Receptionist Roles, Attendance, Salary & Billing Isolation)
-- ============================================================================

-- 1. Allow both STAFF and linked RECEPTIONIST accounts to read their own attendance rows
DROP POLICY IF EXISTS staff_attendance_select_policy ON public.staff_daily_attendance;
CREATE POLICY staff_attendance_select_policy ON public.staff_daily_attendance
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.current_user_role() IN ('STAFF', 'RECEPTIONIST')
      AND EXISTS (
        SELECT 1
        FROM public.staff_profiles sp
        WHERE sp.id = staff_id
          AND sp.profile_id = auth.uid()
          AND sp.employment_status <> 'INACTIVE'
      )
    )
  );

-- 2. Backfill any existing RECEPTIONIST profiles into staff_profiles + default salary rule
DO $$
DECLARE
  v_rec RECORD;
  v_seq INTEGER := 1;
  v_code TEXT;
  v_staff_id UUID;
  v_join_date DATE;
BEGIN
  FOR v_rec IN
    SELECT p.*
    FROM public.profiles p
    WHERE p.role = 'RECEPTIONIST'
      AND NOT EXISTS (
        SELECT 1 FROM public.staff_profiles sp WHERE sp.profile_id = p.id
      )
    ORDER BY p.created_at ASC
  LOOP
    LOOP
      v_code := 'REC-' || lpad(v_seq::text, 3, '0');
      EXIT WHEN NOT EXISTS (
        SELECT 1 FROM public.staff_profiles WHERE upper(employee_code) = v_code
      );
      v_seq := v_seq + 1;
    END LOOP;

    v_join_date := COALESCE((v_rec.created_at AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date);

    INSERT INTO public.staff_profiles (
      profile_id,
      employee_code,
      full_name,
      phone,
      email,
      designation,
      joining_date,
      employment_status,
      notes,
      created_by
    ) VALUES (
      v_rec.id,
      v_code,
      v_rec.full_name,
      COALESCE(NULLIF(trim(COALESCE(v_rec.phone, '')), ''), '0000000000'),
      v_rec.email,
      'Receptionist',
      v_join_date,
      CASE WHEN v_rec.is_active THEN 'ACTIVE' ELSE 'INACTIVE' END,
      'Auto-linked from existing Receptionist login account',
      v_rec.id
    )
    RETURNING id INTO v_staff_id;

    INSERT INTO public.staff_salary_settings (
      staff_id,
      salary_method,
      fixed_daily_amount,
      per_customer_amount,
      commission_percentage,
      effective_from,
      notes,
      created_by
    ) VALUES (
      v_staff_id,
      'CUSTOM_DAILY',
      0,
      0,
      0,
      v_join_date,
      'Default salary configuration for Receptionist account',
      v_rec.id
    )
    ON CONFLICT (staff_id, effective_from) DO NOTHING;

    v_seq := v_seq + 1;
  END LOOP;
END;
$$;

-- 3. Keep linked profiles.role & profiles.is_active synchronized with staff_profiles
CREATE OR REPLACE FUNCTION public.sync_staff_profile_login_active()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_target_role TEXT;
BEGIN
  IF NEW.profile_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.employment_status = 'INACTIVE'
     AND (OLD.employment_status IS DISTINCT FROM NEW.employment_status OR OLD.profile_id IS DISTINCT FROM NEW.profile_id) THEN
    UPDATE public.profiles
    SET is_active = false
    WHERE id = NEW.profile_id
      AND role IN ('STAFF', 'RECEPTIONIST')
      AND is_active = true;
  END IF;

  IF OLD.designation IS DISTINCT FROM NEW.designation OR OLD.profile_id IS DISTINCT FROM NEW.profile_id THEN
    v_target_role := CASE
      WHEN lower(trim(COALESCE(NEW.designation, ''))) = 'receptionist' THEN 'RECEPTIONIST'
      ELSE 'STAFF'
    END;
    UPDATE public.profiles
    SET role = v_target_role
    WHERE id = NEW.profile_id
      AND role IN ('STAFF', 'RECEPTIONIST')
      AND role IS DISTINCT FROM v_target_role;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_staff_profile_login_active ON public.staff_profiles;
CREATE TRIGGER trg_sync_staff_profile_login_active
  AFTER UPDATE OF employment_status, designation, profile_id ON public.staff_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_staff_profile_login_active();

-- 4. Exclude Receptionists from service-performed staff selection in Income Entry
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
  ORDER BY sp.full_name ASC;
END;
$$;

-- Only require service-stylist attribution when active non-Receptionist Stylists exist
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
  v_active_stylist_count INTEGER;
  v_gross NUMERIC(12, 2);
  v_discount NUMERIC(12, 2);
  v_net_amount NUMERIC(12, 2);
  v_tx public.transactions%ROWTYPE;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Admins or Receptionists can create income entries.';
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
  IF v_net_amount <= 0 THEN
    RAISE EXCEPTION 'Final payable amount must be greater than zero.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE idempotency_key = p_idempotency_key;
    IF v_tx.id IS NOT NULL THEN
      RETURN v_tx;
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_active_stylist_count
  FROM public.staff_profiles
  WHERE employment_status = 'ACTIVE'
    AND lower(trim(COALESCE(designation, ''))) <> 'receptionist';

  IF v_active_stylist_count > 0 THEN
    IF p_staff_assignments IS NULL
       OR jsonb_typeof(p_staff_assignments) <> 'array'
       OR jsonb_array_length(p_staff_assignments) = 0 THEN
      RAISE EXCEPTION 'Assign at least one stylist to this service.';
    END IF;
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

  IF p_staff_assignments IS NOT NULL
     AND jsonb_typeof(p_staff_assignments) = 'array'
     AND jsonb_array_length(p_staff_assignments) > 0 THEN
    PERFORM public._apply_transaction_staff_assignments(
      v_tx.id,
      v_tx.transaction_date,
      v_tx.amount,
      p_staff_assignments,
      false
    );
  END IF;

  RETURN v_tx;
END;
$$;

-- 5. Focus Service Performance & Top Stylists on non-Receptionist service staff (unless historically attributed)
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
    'active_staff_count', (
      SELECT COUNT(*)
      FROM public.staff_profiles
      WHERE employment_status = 'ACTIVE'
        AND lower(trim(COALESCE(designation, ''))) <> 'receptionist'
    )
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
      AND (
        lower(trim(COALESCE(sp.designation, ''))) <> 'receptionist'
        OR ft.tx_id IS NOT NULL
      )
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
