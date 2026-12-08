-- Fix pg_safeupdate "DELETE requires a WHERE clause" when applying/updating
-- transaction staff assignments (Add Income, Edit Transaction, Approve Edit).
-- Note: Supabase Postgres enables pg_safeupdate, which rejects unqualified DELETE
-- statements even on session-scoped TEMP tables.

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

  -- Ensure temp table starts clean even if called repeatedly in the same transaction
  DELETE FROM _affected_staff_dates
  WHERE staff_id IS NOT NULL OR work_date IS NOT NULL;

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

  -- Include explicit WHERE clause to satisfy pg_safeupdate on Supabase
  DELETE FROM _affected_staff_dates
  WHERE staff_id IS NOT NULL OR work_date IS NOT NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public._apply_transaction_staff_assignments(UUID, DATE, NUMERIC, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
