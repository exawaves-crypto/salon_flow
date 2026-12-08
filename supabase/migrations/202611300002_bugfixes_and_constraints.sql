-- ============================================================================
-- SalonFlow ERP — Migration 005: Bugfixes for Approval Requests, Cash Closing & Customer Sync
-- ============================================================================

-- 1. Allow unchanged (even if later deactivated) category_id in create_approval_request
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
  v_new_cat_id UUID;
  v_cat_type TEXT;
  v_cat_active BOOLEAN;
BEGIN
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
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

  IF public.is_receptionist() AND v_tx.created_by <> auth.uid() THEN
    RAISE EXCEPTION 'You can only submit requests for your own transactions.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.approval_requests
    WHERE transaction_id = p_transaction_id AND status = 'PENDING'
  ) THEN
    RAISE EXCEPTION 'A pending approval request already exists for this transaction.';
  END IF;

  IF p_request_type = 'EDIT' THEN
    IF p_requested_data IS NULL THEN
      RAISE EXCEPTION 'Proposed changes are required for edit requests.';
    END IF;

    IF p_requested_data ? 'amount' THEN
      v_new_amount := (p_requested_data->>'amount')::numeric;
      IF v_new_amount IS NULL OR v_new_amount <= 0 THEN
        RAISE EXCEPTION 'Amount must be greater than zero.';
      END IF;
    END IF;

    IF p_requested_data ? 'category_id' THEN
      v_new_cat_id := (p_requested_data->>'category_id')::uuid;
      SELECT category_type, is_active INTO v_cat_type, v_cat_active
      FROM public.categories WHERE id = v_new_cat_id;

      IF v_cat_type IS NULL OR v_cat_type <> v_tx.transaction_type THEN
        RAISE EXCEPTION 'Selected category is invalid or incompatible.';
      END IF;

      -- Only require active status if the receptionist is changing to a different category
      IF v_new_cat_id <> v_tx.category_id AND NOT v_cat_active THEN
        RAISE EXCEPTION 'Selected category is inactive.';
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

-- 2. Align carry-forward logic between get_cash_closing_preview and submit_cash_closing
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
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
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
    SELECT actual_cash_available, closing_date, false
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
    AND is_superseded = false;

  SELECT EXISTS (
    SELECT 1 FROM public.cash_closing_corrections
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
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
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

  -- Match carry-forward lookup order with get_cash_closing_preview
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

-- 3. Atomic Admin Customer Update RPC (keeps customer profile & transaction history linked)
CREATE OR REPLACE FUNCTION public.audit_customer_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.audit_handled', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL AND public.is_admin() THEN
    IF OLD.full_name IS DISTINCT FROM NEW.full_name OR OLD.phone_display IS DISTINCT FROM NEW.phone_display THEN
      PERFORM public.write_audit_log(
        auth.uid(),
        'CUSTOMER_UPDATED',
        'CUSTOMER',
        NEW.id::text,
        jsonb_build_object('full_name', OLD.full_name, 'phone_display', OLD.phone_display),
        jsonb_build_object('full_name', NEW.full_name, 'phone_display', NEW.phone_display)
      );
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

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

  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_existing_other_id IS NOT NULL THEN
    -- Merge old customer into existing target customer
    DELETE FROM public.customers WHERE id = p_customer_id;

    UPDATE public.transactions
    SET customer_phone = v_clean_phone,
        customer_name = COALESCE(v_clean_name, customer_name),
        updated_by = auth.uid(),
        updated_at = now()
    WHERE transaction_type = 'INCOME'
      AND public.normalize_phone(customer_phone) = v_old.phone_normalized;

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

  -- Update in-place and propagate to linked income transactions
  UPDATE public.customers
  SET phone_normalized = v_new_norm,
      phone_display = v_clean_phone,
      full_name = v_clean_name
  WHERE id = p_customer_id;

  UPDATE public.transactions
  SET customer_phone = v_clean_phone,
      customer_name = COALESCE(v_clean_name, customer_name),
      updated_by = auth.uid(),
      updated_at = now()
  WHERE transaction_type = 'INCOME'
    AND public.normalize_phone(customer_phone) = v_old.phone_normalized;

  PERFORM public.recalculate_customer_stats(v_new_norm);

  SELECT * INTO v_target FROM public.customers WHERE id = p_customer_id;

  PERFORM public.write_audit_log(
    auth.uid(),
    'CUSTOMER_UPDATED',
    'CUSTOMER',
    v_target.id::text,
    jsonb_build_object('full_name', v_old.full_name, 'phone_display', v_old.phone_display),
    jsonb_build_object('full_name', v_target.full_name, 'phone_display', v_target.phone_display)
  );

  RETURN v_target;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_update_customer(UUID, TEXT, TEXT) TO authenticated;
