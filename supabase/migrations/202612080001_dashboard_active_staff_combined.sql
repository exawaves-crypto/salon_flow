-- ============================================================================
-- SalonFlow ERP — Migration 202612080001: Combined Active Staff Count (Both Roles)
-- ============================================================================
-- Updates admin_dashboard_summary so the dashboard KPI counts both active
-- Receptionists and active Stylists / Staff together (avoiding double counting
-- linked profiles, while still including any unlinked active profiles).
-- Also exposes active_staff, active_receptionist_count, and active_stylist_count
-- while keeping active_receptionists populated for backward compatibility.
-- ============================================================================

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
    COUNT(*) FILTER (WHERE transaction_date BETWEEN v_range_start AND v_range_end)
  INTO v_today_income, v_today_expenses, v_month_income, v_month_expenses, v_total_transactions
  FROM public.transactions
  WHERE is_deleted = false;

  SELECT COUNT(*) INTO v_pending_requests
  FROM public.approval_requests
  WHERE status = 'PENDING';

  SELECT COALESCE(SUM(cash_difference), 0) INTO v_cash_difference
  FROM public.cash_closings
  WHERE is_superseded = false
    AND closing_date BETWEEN v_range_start AND v_range_end;

  -- Role 1: Active Receptionists (staff_profiles + any unlinked RECEPTIONIST login)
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

  -- Role 2: Active Stylists / Staff (staff_profiles + any unlinked STAFF login)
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

  -- Daily trend across filtered range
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

  -- Income by service category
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

  -- Expenses by category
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

  -- Payment method breakdown (income)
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

  -- Receptionist-wise income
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

REVOKE EXECUTE ON FUNCTION public.admin_dashboard_summary(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_summary(DATE, DATE) TO authenticated;
