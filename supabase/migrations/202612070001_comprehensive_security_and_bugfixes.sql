-- ============================================================================
-- SalonFlow ERP — Migration 202612070001: Comprehensive Security, RLS,
-- Staff Portal, Attendance, Salary & Transaction Bugfixes
-- ============================================================================
-- Safe & idempotent forward patch designed for live environments that have
-- already executed 20261129*, 20261130*, 202612040001..0003.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Strict Role Helper (Blocks 'STAFF' from Receptionist/Admin operations)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin_or_receptionist()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    public.current_user_is_active()
    AND public.current_user_role() IN ('ADMIN', 'RECEPTIONIST'),
    false
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. RLS Policy Fixes
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS transactions_insert_policy ON public.transactions;
CREATE POLICY transactions_insert_policy ON public.transactions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_or_receptionist()
    AND created_by = auth.uid()
    AND is_deleted = false
  );

DROP POLICY IF EXISTS receipts_insert_policy ON storage.objects;
CREATE POLICY receipts_insert_policy ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'receipts'
    AND public.is_admin_or_receptionist()
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS staff_attendance_select_policy ON public.staff_daily_attendance;
CREATE POLICY staff_attendance_select_policy ON public.staff_daily_attendance
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_staff()
      AND EXISTS (
        SELECT 1
        FROM public.staff_profiles sp
        WHERE sp.id = staff_id
          AND sp.profile_id = auth.uid()
          AND sp.employment_status <> 'INACTIVE'
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Revoke Direct Execution on Internal & Retired SECURITY DEFINER RPCs
-- ----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.upsert_staff_daily_attendance(UUID, DATE, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.bulk_mark_staff_attendance(DATE, UUID[], TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recompute_single_staff_daily_salary(UUID, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public._apply_transaction_staff_assignments(UUID, DATE, NUMERIC, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.write_audit_log(UUID, TEXT, TEXT, TEXT, JSONB, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.recalculate_customer_stats(TEXT) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 4. Salon Settings Coordinate Constraints & Null-Island Cleanup
-- ----------------------------------------------------------------------------
UPDATE public.salon_settings
SET branch_latitude = NULL,
    branch_longitude = NULL
WHERE (branch_latitude = 0 AND branch_longitude = 0)
   OR (branch_latitude IS NULL AND branch_longitude IS NOT NULL)
   OR (branch_latitude IS NOT NULL AND branch_longitude IS NULL)
   OR (branch_latitude IS NOT NULL AND (branch_latitude = 'NaN'::double precision OR branch_latitude < -90 OR branch_latitude > 90))
   OR (branch_longitude IS NOT NULL AND (branch_longitude = 'NaN'::double precision OR branch_longitude < -180 OR branch_longitude > 180));

ALTER TABLE public.salon_settings
  DROP CONSTRAINT IF EXISTS chk_salon_coords_pair;

ALTER TABLE public.salon_settings
  ADD CONSTRAINT chk_salon_coords_pair CHECK (
    (branch_latitude IS NULL AND branch_longitude IS NULL)
    OR (
      branch_latitude IS NOT NULL
      AND branch_longitude IS NOT NULL
      AND branch_latitude <> 'NaN'::double precision
      AND branch_longitude <> 'NaN'::double precision
      AND branch_latitude BETWEEN -90 AND 90
      AND branch_longitude BETWEEN -180 AND 180
      AND NOT (branch_latitude = 0 AND branch_longitude = 0)
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Sync Deactivated Staff Profile -> Login Profile Inactive Flag
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_staff_profile_login_active()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.employment_status = 'INACTIVE'
     AND NEW.profile_id IS NOT NULL
     AND (OLD.employment_status IS DISTINCT FROM NEW.employment_status OR OLD.profile_id IS DISTINCT FROM NEW.profile_id) THEN
    UPDATE public.profiles
    SET is_active = false
    WHERE id = NEW.profile_id
      AND role = 'STAFF'
      AND is_active = true;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_staff_profile_login_active ON public.staff_profiles;
CREATE TRIGGER trg_sync_staff_profile_login_active
  AFTER UPDATE OF employment_status, profile_id ON public.staff_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_staff_profile_login_active();

-- ----------------------------------------------------------------------------
-- 6. Gate Billing / Lookup / Cash-Closing / Approval RPCs to Admin/Receptionist
-- ----------------------------------------------------------------------------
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
  ORDER BY sp.full_name ASC;
END;
$$;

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
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Admin or Receptionist role required.';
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

  SELECT COUNT(*) INTO v_active_staff_count
  FROM public.staff_profiles
  WHERE employment_status = 'ACTIVE';

  IF v_active_staff_count > 0 THEN
    IF p_staff_assignments IS NULL
       OR jsonb_typeof(p_staff_assignments) <> 'array'
       OR jsonb_array_length(p_staff_assignments) = 0 THEN
      RAISE EXCEPTION 'Assign at least one staff member to this service.';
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
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Receptionists or Admins can create approval requests.';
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

CREATE OR REPLACE FUNCTION public.create_approval_request(
  p_transaction_id UUID,
  p_request_type TEXT,
  p_requested_data JSONB,
  p_reason TEXT
)
RETURNS public.approval_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
  v_req public.approval_requests%ROWTYPE;
  v_clean_reason TEXT;
  v_new_amount NUMERIC;
  v_new_gross NUMERIC;
  v_new_discount NUMERIC;
  v_new_cat_id UUID;
  v_cat_type TEXT;
  v_cat_active BOOLEAN;
  v_pm TEXT;
  v_assign_sum NUMERIC;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Receptionists or Admins can submit requests.';
  END IF;

  IF p_request_type NOT IN ('EDIT', 'DELETE') THEN
    RAISE EXCEPTION 'Invalid request type.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'A detailed reason (at least 3 characters) is required.';
  END IF;

  SELECT * INTO v_tx
  FROM public.transactions
  WHERE id = p_transaction_id
  FOR UPDATE;

  IF v_tx.id IS NULL OR v_tx.is_deleted THEN
    RAISE EXCEPTION 'Active transaction not found.';
  END IF;

  IF NOT public.is_admin() AND v_tx.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'You can only submit requests for your own transactions.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.approval_requests
    WHERE transaction_id = p_transaction_id AND status = 'PENDING'
  ) THEN
    RAISE EXCEPTION 'A pending approval request already exists for this transaction.';
  END IF;

  IF p_request_type = 'EDIT' THEN
    IF p_requested_data IS NULL OR jsonb_typeof(p_requested_data) <> 'object' THEN
      RAISE EXCEPTION 'Proposed changes are required for edit requests.';
    END IF;

    IF p_requested_data ? 'gross_amount' AND NULLIF(p_requested_data->>'gross_amount', '') IS NOT NULL THEN
      v_new_gross := (p_requested_data->>'gross_amount')::numeric;
      IF v_new_gross IS NULL OR v_new_gross <= 0 THEN
        RAISE EXCEPTION 'Service amount must be greater than zero.';
      END IF;
    ELSE
      v_new_gross := NULL;
    END IF;

    IF p_requested_data ? 'discount_amount' AND NULLIF(p_requested_data->>'discount_amount', '') IS NOT NULL THEN
      v_new_discount := (p_requested_data->>'discount_amount')::numeric;
      IF v_new_discount IS NULL OR v_new_discount < 0 THEN
        RAISE EXCEPTION 'Discount amount cannot be negative.';
      END IF;
      IF v_new_gross IS NOT NULL AND v_new_discount >= v_new_gross THEN
        RAISE EXCEPTION 'Discount must be less than service amount.';
      END IF;
    END IF;

    IF p_requested_data ? 'amount' THEN
      v_new_amount := (p_requested_data->>'amount')::numeric;
      IF v_new_amount IS NULL OR v_new_amount <= 0 THEN
        RAISE EXCEPTION 'Amount must be greater than zero.';
      END IF;
    END IF;

    IF p_requested_data ? 'payment_method' THEN
      v_pm := p_requested_data->>'payment_method';
      IF v_pm NOT IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER') THEN
        RAISE EXCEPTION 'Invalid payment method.';
      END IF;
    END IF;

    IF p_requested_data ? 'category_id' THEN
      v_new_cat_id := (p_requested_data->>'category_id')::uuid;
      SELECT category_type, is_active INTO v_cat_type, v_cat_active
      FROM public.categories WHERE id = v_new_cat_id;

      IF v_cat_type IS NULL OR v_cat_type <> v_tx.transaction_type THEN
        RAISE EXCEPTION 'Selected category is invalid or incompatible.';
      END IF;

      IF v_new_cat_id <> v_tx.category_id AND NOT v_cat_active THEN
        RAISE EXCEPTION 'Selected category is inactive.';
      END IF;
    END IF;

    IF p_requested_data ? 'staff_assignments' THEN
      IF jsonb_typeof(p_requested_data->'staff_assignments') <> 'array' THEN
        RAISE EXCEPTION 'staff_assignments must be a JSON array.';
      END IF;
      IF jsonb_array_length(p_requested_data->'staff_assignments') > 0 THEN
        SELECT COALESCE(SUM((elem->>'allocation_percentage')::numeric), 0)
        INTO v_assign_sum
        FROM jsonb_array_elements(p_requested_data->'staff_assignments') AS elem;

        IF abs(v_assign_sum - 100.0) > 0.01 THEN
          RAISE EXCEPTION 'Staff allocation percentages must sum to 100.';
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.approval_requests (
    transaction_id,
    request_type,
    requested_by,
    original_data,
    requested_data,
    reason
  ) VALUES (
    p_transaction_id,
    p_request_type,
    auth.uid(),
    '{}'::jsonb,
    CASE WHEN p_request_type = 'EDIT' THEN p_requested_data ELSE NULL END,
    v_clean_reason
  )
  RETURNING * INTO v_req;

  RETURN v_req;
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

  -- Allow rejecting stale pending requests even if transaction was deleted directly by Admin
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

  IF v_tx.is_deleted THEN
    RAISE EXCEPTION 'Target transaction is already deleted.';
  END IF;

  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_req.request_type = 'EDIT' THEN
    v_cat_id := COALESCE((v_req.requested_data->>'category_id')::uuid, v_tx.category_id);

    v_has_gross := v_req.requested_data ? 'gross_amount' AND NULLIF(v_req.requested_data->>'gross_amount', '') IS NOT NULL;
    v_has_discount := v_req.requested_data ? 'discount_amount' AND NULLIF(v_req.requested_data->>'discount_amount', '') IS NOT NULL;
    v_has_amount := v_req.requested_data ? 'amount' AND NULLIF(v_req.requested_data->>'amount', '') IS NOT NULL;

    v_discount := CASE WHEN v_has_discount THEN (v_req.requested_data->>'discount_amount')::numeric ELSE v_tx.discount_amount END;

    IF v_has_gross THEN
      v_gross := (v_req.requested_data->>'gross_amount')::numeric;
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
        -- Clear existing staff assignments & refresh affected salaries
        FOR v_assign_rec IN
          SELECT DISTINCT staff_id, work_date
          FROM public.staff_service_assignments
          WHERE transaction_id = v_tx_updated.id
        LOOP
          DELETE FROM public.staff_service_assignments
          WHERE transaction_id = v_tx_updated.id AND staff_id = v_assign_rec.staff_id;
          PERFORM public.recompute_single_staff_daily_salary(v_assign_rec.staff_id, v_assign_rec.work_date, false);
        END LOOP;
      ELSIF v_req.requested_data ? 'staff_assignments'
         AND jsonb_typeof(v_req.requested_data->'staff_assignments') = 'array'
         AND jsonb_array_length(v_req.requested_data->'staff_assignments') > 0 THEN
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

CREATE OR REPLACE FUNCTION public.get_cash_closing_preview(
  p_closing_date DATE,
  p_receptionist_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec_id UUID;
  v_cash_income NUMERIC(12, 2);
  v_cash_expenses NUMERIC(12, 2);
  v_carry_forward NUMERIC(12, 2);
  v_carry_date DATE;
  v_carry_is_approved BOOLEAN := false;
  v_existing_id UUID;
  v_existing_status TEXT;
  v_has_correction BOOLEAN;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Admin or Receptionist role required.';
  END IF;

  IF public.is_admin() THEN
    v_rec_id := COALESCE(p_receptionist_id, auth.uid());
  ELSE
    v_rec_id := auth.uid();
  END IF;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0)
  INTO v_cash_income, v_cash_expenses
  FROM public.transactions
  WHERE created_by = v_rec_id
    AND transaction_date = p_closing_date
    AND payment_method = 'CASH'
    AND is_deleted = false;

  SELECT actual_cash_available, closing_date, true
  INTO v_carry_forward, v_carry_date, v_carry_is_approved
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date < p_closing_date
    AND is_superseded = false
    AND status = 'APPROVED'
  ORDER BY closing_date DESC
  LIMIT 1;

  IF v_carry_forward IS NULL THEN
    SELECT actual_cash_available, closing_date, (status = 'APPROVED')
    INTO v_carry_forward, v_carry_date, v_carry_is_approved
    FROM public.cash_closings
    WHERE receptionist_id = v_rec_id
      AND closing_date < p_closing_date
      AND is_superseded = false
    ORDER BY closing_date DESC
    LIMIT 1;
  END IF;

  SELECT id, status
  INTO v_existing_id, v_existing_status
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date = p_closing_date
    AND is_superseded = false
  LIMIT 1;

  SELECT EXISTS (
    SELECT 1
    FROM public.cash_closing_corrections
    WHERE receptionist_id = v_rec_id
      AND closing_date = p_closing_date
      AND used = false
  ) INTO v_has_correction;

  RETURN jsonb_build_object(
    'receptionist_id', v_rec_id,
    'closing_date', p_closing_date,
    'suggested_opening_balance', COALESCE(v_carry_forward, 0),
    'carry_forward_from_date', v_carry_date,
    'carry_forward_is_approved', v_carry_is_approved,
    'total_cash_income', v_cash_income,
    'total_cash_expenses', v_cash_expenses,
    'already_submitted', v_existing_id IS NOT NULL,
    'existing_closing_id', v_existing_id,
    'existing_closing_status', v_existing_status,
    'correction_authorized', v_has_correction
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_cash_closing(
  p_closing_date DATE,
  p_opening_cash_balance NUMERIC,
  p_actual_cash_available NUMERIC,
  p_closing_notes TEXT DEFAULT NULL,
  p_opening_adjustment_reason TEXT DEFAULT NULL
)
RETURNS public.cash_closings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rec_id UUID := auth.uid();
  v_existing public.cash_closings%ROWTYPE;
  v_correction_id UUID;
  v_carry_forward NUMERIC(12, 2);
  v_adjusted BOOLEAN := false;
  v_cash_income NUMERIC(12, 2);
  v_cash_expenses NUMERIC(12, 2);
  v_expected NUMERIC(12, 2);
  v_diff NUMERIC(12, 2);
  v_inserted public.cash_closings%ROWTYPE;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Receptionist or Admin role required.';
  END IF;

  IF p_opening_cash_balance < 0 OR p_actual_cash_available < 0 THEN
    RAISE EXCEPTION 'Cash balances cannot be negative.';
  END IF;

  SELECT * INTO v_existing
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date = p_closing_date
    AND is_superseded = false
  FOR UPDATE;

  IF v_existing.id IS NOT NULL THEN
    SELECT id INTO v_correction_id
    FROM public.cash_closing_corrections
    WHERE receptionist_id = v_rec_id
      AND closing_date = p_closing_date
      AND used = false
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF v_correction_id IS NULL THEN
      RAISE EXCEPTION 'Daily cash closing has already been submitted for %. Ask an Admin to authorize a correction if needed.', p_closing_date;
    END IF;

    UPDATE public.cash_closings
    SET is_superseded = true
    WHERE id = v_existing.id;

    UPDATE public.cash_closing_corrections
    SET used = true,
        used_at = now()
    WHERE id = v_correction_id;
  END IF;

  SELECT actual_cash_available
  INTO v_carry_forward
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date < p_closing_date
    AND is_superseded = false
    AND status = 'APPROVED'
  ORDER BY closing_date DESC
  LIMIT 1;

  IF v_carry_forward IS NULL THEN
    SELECT actual_cash_available
    INTO v_carry_forward
    FROM public.cash_closings
    WHERE receptionist_id = v_rec_id
      AND closing_date < p_closing_date
      AND is_superseded = false
    ORDER BY closing_date DESC
    LIMIT 1;
  END IF;

  IF v_carry_forward IS NOT NULL AND abs(p_opening_cash_balance - v_carry_forward) >= 0.01 THEN
    v_adjusted := true;
    IF trim(COALESCE(p_opening_adjustment_reason, '')) = '' THEN
      RAISE EXCEPTION 'Opening balance differs from previous closing (₹%). Please enter an adjustment reason.', v_carry_forward;
    END IF;
  END IF;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0)
  INTO v_cash_income, v_cash_expenses
  FROM public.transactions
  WHERE created_by = v_rec_id
    AND transaction_date = p_closing_date
    AND payment_method = 'CASH'
    AND is_deleted = false;

  v_expected := p_opening_cash_balance + v_cash_income - v_cash_expenses;
  v_diff := p_actual_cash_available - v_expected;

  INSERT INTO public.cash_closings (
    receptionist_id,
    closing_date,
    opening_cash_balance,
    opening_balance_adjusted,
    opening_adjustment_reason,
    total_cash_income,
    total_cash_expenses,
    expected_closing_cash,
    actual_cash_available,
    cash_difference,
    closing_notes,
    status
  ) VALUES (
    v_rec_id,
    p_closing_date,
    p_opening_cash_balance,
    v_adjusted,
    NULLIF(trim(COALESCE(p_opening_adjustment_reason, '')), ''),
    v_cash_income,
    v_cash_expenses,
    v_expected,
    p_actual_cash_available,
    v_diff,
    NULLIF(trim(COALESCE(p_closing_notes, '')), ''),
    'SUBMITTED'
  )
  RETURNING * INTO v_inserted;

  PERFORM public.write_audit_log(
    v_rec_id,
    'CASH_CLOSING_SUBMITTED',
    'CASH_CLOSING',
    v_inserted.id::text,
    CASE WHEN v_existing.id IS NOT NULL THEN to_jsonb(v_existing) ELSE NULL END,
    to_jsonb(v_inserted),
    jsonb_build_object(
      'closing_date', p_closing_date,
      'cash_difference', v_diff,
      'is_correction', v_existing.id IS NOT NULL
    )
  );

  RETURN v_inserted;
END;
$$;

CREATE OR REPLACE FUNCTION public.authorize_cash_closing_correction(
  p_receptionist_id UUID,
  p_closing_date DATE,
  p_reason TEXT
)
RETURNS public.cash_closing_corrections
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_corr public.cash_closing_corrections%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can authorize cash closing corrections.';
  END IF;

  IF char_length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Authorization reason is required.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_receptionist_id AND role = 'RECEPTIONIST' AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Target active receptionist not found.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.cash_closings
    WHERE receptionist_id = p_receptionist_id
      AND closing_date = p_closing_date
      AND is_superseded = false
  ) THEN
    RAISE EXCEPTION 'No submitted closing exists for this receptionist on %.', p_closing_date;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.cash_closing_corrections
    WHERE receptionist_id = p_receptionist_id
      AND closing_date = p_closing_date
      AND used = false
  ) THEN
    RAISE EXCEPTION 'An unused correction authorization already exists for this date.';
  END IF;

  INSERT INTO public.cash_closing_corrections (
    receptionist_id,
    closing_date,
    authorized_by,
    reason
  ) VALUES (
    p_receptionist_id,
    p_closing_date,
    auth.uid(),
    trim(p_reason)
  )
  RETURNING * INTO v_corr;

  PERFORM public.write_audit_log(
    auth.uid(),
    'CASH_CLOSING_CORRECTION_AUTHORIZED',
    'CASH_CLOSING_CORRECTION',
    v_corr.id::text,
    NULL,
    to_jsonb(v_corr)
  );

  RETURN v_corr;
END;
$$;

CREATE OR REPLACE FUNCTION public.lookup_customer_by_phone(p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT;
  v_cust RECORD;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Admin or Receptionist role required.';
  END IF;

  v_norm := public.normalize_phone(p_phone);
  IF v_norm IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    c.id,
    c.phone_normalized,
    c.phone_display,
    c.full_name,
    c.visit_count,
    c.last_visit_date,
    c.last_category_id,
    cat.name AS last_category_name,
    c.last_payment_method,
    c.last_description
  INTO v_cust
  FROM public.customers c
  LEFT JOIN public.categories cat ON cat.id = c.last_category_id
  WHERE c.phone_normalized = v_norm
  LIMIT 1;

  IF v_cust.id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_cust.id,
    'phone_normalized', v_cust.phone_normalized,
    'phone_display', v_cust.phone_display,
    'full_name', v_cust.full_name,
    'visit_count', v_cust.visit_count,
    'last_visit_date', v_cust.last_visit_date,
    'last_category_id', v_cust.last_category_id,
    'last_category_name', v_cust.last_category_name,
    'last_payment_method', v_cust.last_payment_method,
    'last_description', v_cust.last_description
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.receptionist_dashboard_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_uid UUID := auth.uid();
  v_today_income NUMERIC(12, 2);
  v_today_expenses NUMERIC(12, 2);
  v_entry_count BIGINT;
  v_pending BIGINT;
  v_approved BIGINT;
  v_rejected BIGINT;
  v_closing JSONB;
  v_recent JSONB;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: active Receptionist or Admin role required.';
  END IF;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0),
    COUNT(*)
  INTO v_today_income, v_today_expenses, v_entry_count
  FROM public.transactions
  WHERE created_by = v_uid
    AND transaction_date = v_today
    AND is_deleted = false;

  SELECT
    COUNT(*) FILTER (WHERE status = 'PENDING'),
    COUNT(*) FILTER (WHERE status = 'APPROVED'),
    COUNT(*) FILTER (WHERE status = 'REJECTED')
  INTO v_pending, v_approved, v_rejected
  FROM public.approval_requests
  WHERE requested_by = v_uid;

  SELECT row_to_json(c)::jsonb INTO v_closing
  FROM (
    SELECT id, status, expected_closing_cash, actual_cash_available, cash_difference, created_at
    FROM public.cash_closings
    WHERE receptionist_id = v_uid
      AND closing_date = v_today
      AND is_superseded = false
    LIMIT 1
  ) c;

  SELECT COALESCE(jsonb_agg(row_to_json(tx)), '[]'::jsonb)
  INTO v_recent
  FROM (
    SELECT
      t.id,
      t.transaction_number,
      t.transaction_type,
      c.name AS category_name,
      t.customer_name,
      t.description,
      t.amount,
      t.payment_method,
      t.transaction_date,
      t.created_at
    FROM public.transactions t
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.created_by = v_uid
      AND t.is_deleted = false
    ORDER BY t.created_at DESC
    LIMIT 8
  ) tx;

  RETURN jsonb_build_object(
    'today_date', v_today,
    'today_income', v_today_income,
    'today_expenses', v_today_expenses,
    'entry_count', v_entry_count,
    'pending_requests', v_pending,
    'approved_requests', v_approved,
    'rejected_requests', v_rejected,
    'today_closing', v_closing,
    'recent_transactions', v_recent
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Fix Customer Update Audit Suppression & Cleared Name Revert + Summary RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_update_customer(
  p_customer_id UUID,
  p_full_name TEXT,
  p_phone_display TEXT
)
RETURNS public.customers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old public.customers%ROWTYPE;
  v_new_norm TEXT;
  v_clean_name TEXT;
  v_clean_phone TEXT;
  v_target public.customers%ROWTYPE;
  v_existing_other_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only active Admins can edit customer profiles.';
  END IF;

  v_clean_name := NULLIF(trim(COALESCE(p_full_name, '')), '');
  v_clean_phone := trim(COALESCE(p_phone_display, ''));
  v_new_norm := public.normalize_phone(v_clean_phone);

  IF v_new_norm IS NULL THEN
    RAISE EXCEPTION 'A valid 10-digit phone number is required.';
  END IF;

  SELECT * INTO v_old
  FROM public.customers
  WHERE id = p_customer_id
  FOR UPDATE;

  IF v_old.id IS NULL THEN
    RAISE EXCEPTION 'Customer record not found.';
  END IF;

  SELECT id INTO v_existing_other_id
  FROM public.customers
  WHERE phone_normalized = v_new_norm
    AND id <> p_customer_id
  FOR UPDATE;

  -- Suppress duplicate audit_customer_updates, then re-enable before updating transactions
  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_existing_other_id IS NOT NULL THEN
    DELETE FROM public.customers WHERE id = p_customer_id;

    PERFORM set_config('app.audit_handled', 'false', true);
    UPDATE public.transactions
    SET customer_phone = v_clean_phone,
        customer_name = COALESCE(v_clean_name, customer_name),
        updated_by = auth.uid(),
        updated_at = now()
    WHERE transaction_type = 'INCOME'
      AND public.normalize_phone(customer_phone) = v_old.phone_normalized;

    PERFORM set_config('app.audit_handled', 'true', true);
    PERFORM public.recalculate_customer_stats(v_new_norm);

    SELECT * INTO v_target FROM public.customers WHERE id = v_existing_other_id;

    PERFORM public.write_audit_log(
      auth.uid(),
      'CUSTOMER_MERGED',
      'CUSTOMER',
      v_target.id::text,
      to_jsonb(v_old),
      to_jsonb(v_target),
      jsonb_build_object('merged_from_id', p_customer_id)
    );

    RETURN v_target;
  END IF;

  UPDATE public.customers
  SET phone_normalized = v_new_norm,
      phone_display = v_clean_phone,
      full_name = v_clean_name
  WHERE id = p_customer_id;

  PERFORM set_config('app.audit_handled', 'false', true);
  UPDATE public.transactions
  SET customer_phone = v_clean_phone,
      customer_name = v_clean_name,
      updated_by = auth.uid(),
      updated_at = now()
  WHERE transaction_type = 'INCOME'
    AND public.normalize_phone(customer_phone) = v_old.phone_normalized;

  PERFORM set_config('app.audit_handled', 'true', true);
  PERFORM public.recalculate_customer_stats(v_new_norm);

  -- Explicitly preserve intentional cleared name (NULL) on customer record
  IF v_clean_name IS NULL THEN
    UPDATE public.customers
    SET full_name = NULL
    WHERE id = p_customer_id;
  END IF;

  SELECT * INTO v_target FROM public.customers WHERE id = p_customer_id;

  PERFORM public.write_audit_log(
    auth.uid(),
    'CUSTOMER_UPDATED',
    'CUSTOMER',
    v_target.id::text,
    to_jsonb(v_old),
    to_jsonb(v_target)
  );

  RETURN v_target;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_customer_summary_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_customers BIGINT := 0;
  v_repeat_customers BIGINT := 0;
  v_tracked_revenue NUMERIC(12, 2) := 0;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only active Admins can inspect customer summary statistics.';
  END IF;

  SELECT
    COUNT(*),
    COUNT(*) FILTER (WHERE visit_count > 1),
    COALESCE(SUM(total_spent), 0)
  INTO v_total_customers, v_repeat_customers, v_tracked_revenue
  FROM public.customers;

  RETURN jsonb_build_object(
    'total_customers', v_total_customers,
    'repeat_customers', v_repeat_customers,
    'tracked_revenue', v_tracked_revenue
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Fix recompute_single_staff_daily_salary (Avoid False 'Tx Changed' Flags)
-- ----------------------------------------------------------------------------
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

  -- Only flag APPROVED or PAID rows for review when underlying metrics actually differ
  IF v_existing.id IS NOT NULL AND v_existing.status IN ('APPROVED', 'PAID') THEN
    IF v_existing.attendance_status IS DISTINCT FROM v_attendance_status
       OR v_existing.eligible_customer_count IS DISTINCT FROM v_cust_count
       OR v_existing.completed_service_count IS DISTINCT FROM v_svc_count
       OR COALESCE(v_existing.eligible_service_value, 0) IS DISTINCT FROM COALESCE(v_svc_value, 0)
       OR COALESCE(v_existing.fixed_salary, 0) IS DISTINCT FROM COALESCE(v_fixed, 0)
       OR COALESCE(v_existing.customer_earnings, 0) IS DISTINCT FROM COALESCE(v_cust_earn, 0)
       OR COALESCE(v_existing.commission_amount, 0) IS DISTINCT FROM COALESCE(v_comm_amt, 0) THEN
      UPDATE public.staff_daily_salary
      SET needs_review = true
      WHERE id = v_existing.id
      RETURNING * INTO v_result;
      RETURN v_result;
    END IF;
    RETURN v_existing;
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

-- ----------------------------------------------------------------------------
-- 9. Fix adjust_staff_daily_salary (Allow Clearing admin_notes) &
--    record_paid_salary_correction (Category, Dates, Negative Floor)
-- ----------------------------------------------------------------------------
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
    jsonb_build_object('staff_id', v_new.staff_id, 'work_date', v_new.work_date, 'reason', v_clean_reason)
  );

  RETURN v_new;
END;
$$;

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
  v_paid_so_far NUMERIC(12, 2);
  v_adj_rounded NUMERIC(12, 2);
  v_eff_payment_date DATE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can record paid salary corrections.';
  END IF;

  v_clean_reason := trim(COALESCE(p_reason, ''));
  IF char_length(v_clean_reason) < 3 THEN
    RAISE EXCEPTION 'Mandatory reason (at least 3 characters) is required.';
  END IF;

  v_adj_rounded := round(COALESCE(p_adjustment_amount, 0), 2);
  IF v_adj_rounded = 0 THEN
    RAISE EXCEPTION 'Correction amount cannot be zero.';
  END IF;

  SELECT * INTO v_sal
  FROM public.staff_daily_salary
  WHERE id = p_daily_salary_id
  FOR UPDATE;

  IF v_sal.id IS NULL OR v_sal.status <> 'PAID' THEN
    RAISE EXCEPTION 'Paid salary record not found.';
  END IF;

  SELECT
    COALESCE((SELECT paid_amount FROM public.staff_salary_payments WHERE daily_salary_id = v_sal.id LIMIT 1), v_sal.final_payable_amount)
    + COALESCE((SELECT SUM(adjustment_amount) FROM public.staff_salary_adjustments WHERE daily_salary_id = v_sal.id), 0)
  INTO v_paid_so_far;

  IF v_paid_so_far + v_adj_rounded < 0 THEN
    RAISE EXCEPTION 'Correction would reduce net settled pay for this day below zero (current settled: ₹%).', v_paid_so_far;
  END IF;

  SELECT * INTO v_staff FROM public.staff_profiles WHERE id = v_sal.staff_id;

  v_eff_payment_date := CASE
    WHEN v_adj_rounded > 0 AND p_payment_method IS NOT NULL
      THEN COALESCE(p_payment_date, (now() AT TIME ZONE 'Asia/Kolkata')::date)
    ELSE p_payment_date
  END;

  v_tx.id := NULL;
  IF v_adj_rounded > 0 AND p_payment_method IS NOT NULL THEN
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
      v_adj_rounded,
      p_payment_method,
      v_eff_payment_date,
      v_clean_reason,
      auth.uid()
    )
    RETURNING * INTO v_tx;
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
    v_adj_rounded,
    CASE WHEN v_adj_rounded > 0 THEN p_payment_method ELSE NULL END,
    v_eff_payment_date,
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

-- ----------------------------------------------------------------------------
-- 10. Fix Staff Clock-In / Clock-Out & Portal Summary (Midnight Shifts, Inactive Status, Coordinates)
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
    v_lat,
    v_lng,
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

  -- Prefer open shift from today or yesterday (supports post-midnight IST clock-out)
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
      updated_at = now()
  WHERE id = v_existing.id
  RETURNING * INTO v_saved;

  PERFORM public.recompute_single_staff_daily_salary(v_staff.id, v_existing.work_date, false);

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
      'work_date', v_existing.work_date,
      'worked_minutes', v_worked_mins,
      'derived_status', v_status,
      'distance_m', v_distance_m
    )
  );

  RETURN v_saved;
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

  IF v_staff.employment_status = 'INACTIVE' THEN
    RAISE EXCEPTION 'Your staff profile has been marked inactive. Contact the salon administrator.';
  END IF;

  SELECT * INTO v_salon FROM public.salon_settings LIMIT 1;

  -- Load today's attendance, or an open shift from yesterday (post-midnight IST)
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

-- ----------------------------------------------------------------------------
-- 11. Fix Staff Analytics & Dashboard Contributions + Day Drilldown RPC
-- ----------------------------------------------------------------------------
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
      GREATEST(0, COALESCE(ssp.paid_amount, sds.final_payable_amount, 0) + COALESCE((
        SELECT SUM(adj.adjustment_amount)
        FROM public.staff_salary_adjustments adj
        WHERE adj.daily_salary_id = sds.id
      ), 0)) AS earnings,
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
    LEFT JOIN public.staff_salary_payments ssp
      ON ssp.daily_salary_id = sds.id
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
    LIMIT 1000
  ) ch;

  SELECT COALESCE(jsonb_agg(row_to_json(sh) ORDER BY sh.work_date DESC), '[]'::jsonb)
  INTO v_salaries
  FROM (
    SELECT
      sds.*,
      ssp.payment_method,
      ssp.payment_date,
      ssp.paid_amount,
      ssp.expense_transaction_id,
      COALESCE((
        SELECT SUM(adj.adjustment_amount)
        FROM public.staff_salary_adjustments adj
        WHERE adj.daily_salary_id = sds.id
      ), 0) AS paid_correction_total,
      GREATEST(0, COALESCE(ssp.paid_amount, sds.final_payable_amount, 0) + COALESCE((
        SELECT SUM(adj.adjustment_amount)
        FROM public.staff_salary_adjustments adj
        WHERE adj.daily_salary_id = sds.id
      ), 0)) AS effective_settled_amount
    FROM public.staff_daily_salary sds
    LEFT JOIN public.staff_salary_payments ssp ON ssp.daily_salary_id = sds.id
    WHERE sds.staff_id = p_staff_id
    ORDER BY sds.work_date DESC
    LIMIT 90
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

CREATE OR REPLACE FUNCTION public.get_staff_day_transactions(
  p_staff_id UUID,
  p_work_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can inspect staff transactions.';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(tx) ORDER BY tx.created_at DESC), '[]'::jsonb)
  INTO v_rows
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
      AND t.transaction_date = p_work_date
    ORDER BY t.created_at DESC
  ) tx;

  RETURN v_rows;
END;
$$;
