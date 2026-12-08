-- ============================================================================
-- SalonFlow ERP — Migration 003: Atomic RPCs, Reports & Seed Data
-- ============================================================================

-- 1. Log Auth Events (LOGIN / LOGOUT only)
CREATE OR REPLACE FUNCTION public.log_auth_event(
  p_action TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN;
  END IF;

  IF p_action NOT IN ('LOGIN', 'LOGOUT') THEN
    RAISE EXCEPTION 'Invalid auth audit action.';
  END IF;

  PERFORM public.write_audit_log(
    auth.uid(),
    p_action,
    'AUTH',
    auth.uid()::text,
    NULL,
    NULL,
    p_metadata
  );
END;
$$;

-- 2. Admin Soft-Delete Transaction RPC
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

-- 3. Create Approval Request RPC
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
      IF v_cat_type IS NULL OR NOT v_cat_active OR v_cat_type <> v_tx.transaction_type THEN
        RAISE EXCEPTION 'Selected category is invalid or incompatible.';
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
    '{}'::jsonb, -- populated authoritatively by trigger
    CASE WHEN p_request_type = 'EDIT' THEN p_requested_data ELSE NULL END,
    v_clean_reason
  )
  RETURNING * INTO v_req;

  RETURN v_req;
END;
$$;

-- 4. Atomic Admin Approval / Rejection RPC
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
  v_payment_method TEXT;
  v_tx_date DATE;
  v_description TEXT;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only active Admins can review approval requests.';
  END IF;

  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'Decision must be APPROVED or REJECTED.';
  END IF;

  -- Lock request row for concurrency protection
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

  -- Lock target transaction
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

  -- APPROVED path
  PERFORM set_config('app.audit_handled', 'true', true);

  IF v_req.request_type = 'EDIT' THEN
    v_cat_id := COALESCE((v_req.requested_data->>'category_id')::uuid, v_tx.category_id);
    v_amount := COALESCE((v_req.requested_data->>'amount')::numeric, v_tx.amount);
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
        description = v_description,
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

-- 5. Cash Closing Preview & Submission RPCs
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

  -- Carry forward most recent prior APPROVED closing balance, else latest non-superseded closing
  SELECT actual_cash_available, closing_date
  INTO v_carry_forward, v_carry_date
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date < p_closing_date
    AND is_superseded = false
    AND status = 'APPROVED'
  ORDER BY closing_date DESC
  LIMIT 1;

  IF v_carry_forward IS NULL THEN
    SELECT actual_cash_available, closing_date
    INTO v_carry_forward, v_carry_date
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

  -- Check duplicate submission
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

  -- Check carry-forward opening balance adjustment
  SELECT actual_cash_available
  INTO v_carry_forward
  FROM public.cash_closings
  WHERE receptionist_id = v_rec_id
    AND closing_date < p_closing_date
    AND is_superseded = false
    AND status = 'APPROVED'
  ORDER BY closing_date DESC
  LIMIT 1;

  IF v_carry_forward IS NOT NULL AND p_opening_cash_balance <> v_carry_forward THEN
    v_adjusted := true;
    IF trim(COALESCE(p_opening_adjustment_reason, '')) = '' THEN
      RAISE EXCEPTION 'Opening balance differs from previous approved closing (₹%). Please enter an adjustment reason.', v_carry_forward;
    END IF;
  END IF;

  -- Calculate authoritative cash totals from active CASH transactions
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

  PERFORM public.write_audit_log(
    auth.uid(),
    CASE WHEN p_status = 'APPROVED' THEN 'CASH_CLOSING_APPROVED' ELSE 'CASH_CLOSING_FLAGGED' END,
    'CASH_CLOSING',
    v_new.id::text,
    to_jsonb(v_old),
    to_jsonb(v_new)
  );

  RETURN v_new;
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

-- 6. Dashboard & Financial Reporting Aggregations (Asia/Kolkata boundaries)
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
  v_active_receptionists BIGINT;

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

  SELECT COUNT(*) INTO v_active_receptionists
  FROM public.profiles
  WHERE role = 'RECEPTIONIST' AND is_active = true;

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
    'active_receptionists', v_active_receptionists,
    'trend', v_trend,
    'income_by_service', v_income_by_service,
    'expenses_by_category', v_expenses_by_category,
    'payment_breakdown', v_payment_breakdown,
    'receptionist_income', v_receptionist_income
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
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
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

CREATE OR REPLACE FUNCTION public.financial_report_summary(
  p_start_date DATE,
  p_end_date DATE,
  p_transaction_type TEXT DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_payment_method TEXT DEFAULT NULL,
  p_receptionist_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_income NUMERIC(12, 2);
  v_total_expenses NUMERIC(12, 2);
  v_tx_count BIGINT;
  v_daily JSONB;
  v_monthly JSONB;
  v_services JSONB;
  v_expenses JSONB;
  v_payments JSONB;
  v_receptionists JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can access financial reports.';
  END IF;

  SELECT
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0),
    COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0),
    COUNT(*)
  INTO v_total_income, v_total_expenses, v_tx_count
  FROM public.transactions
  WHERE is_deleted = false
    AND transaction_date BETWEEN p_start_date AND p_end_date
    AND (p_transaction_type IS NULL OR transaction_type = p_transaction_type)
    AND (p_category_id IS NULL OR category_id = p_category_id)
    AND (p_payment_method IS NULL OR payment_method = p_payment_method)
    AND (p_receptionist_id IS NULL OR created_by = p_receptionist_id);

  SELECT COALESCE(jsonb_agg(row_to_json(d) ORDER BY d.date), '[]'::jsonb)
  INTO v_daily
  FROM (
    SELECT
      transaction_date AS date,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0)
        - COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0) AS profit,
      COUNT(*) AS count
    FROM public.transactions
    WHERE is_deleted = false
      AND transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR category_id = p_category_id)
      AND (p_payment_method IS NULL OR payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR created_by = p_receptionist_id)
    GROUP BY transaction_date
  ) d;

  SELECT COALESCE(jsonb_agg(row_to_json(m) ORDER BY m.month), '[]'::jsonb)
  INTO v_monthly
  FROM (
    SELECT
      to_char(date_trunc('month', transaction_date), 'YYYY-MM') AS month,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0)
        - COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0) AS profit,
      COUNT(*) AS count
    FROM public.transactions
    WHERE is_deleted = false
      AND transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR category_id = p_category_id)
      AND (p_payment_method IS NULL OR payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR created_by = p_receptionist_id)
    GROUP BY date_trunc('month', transaction_date)
  ) m;

  SELECT COALESCE(jsonb_agg(row_to_json(s) ORDER BY s.total DESC), '[]'::jsonb)
  INTO v_services
  FROM (
    SELECT c.name, COALESCE(SUM(t.amount), 0) AS total, COUNT(*) AS count
    FROM public.transactions t
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'INCOME'
      AND t.transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR t.transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
      AND (p_payment_method IS NULL OR t.payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR t.created_by = p_receptionist_id)
    GROUP BY c.name
  ) s;

  SELECT COALESCE(jsonb_agg(row_to_json(e) ORDER BY e.total DESC), '[]'::jsonb)
  INTO v_expenses
  FROM (
    SELECT c.name, COALESCE(SUM(t.amount), 0) AS total, COUNT(*) AS count
    FROM public.transactions t
    JOIN public.categories c ON c.id = t.category_id
    WHERE t.is_deleted = false
      AND t.transaction_type = 'EXPENSE'
      AND t.transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR t.transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
      AND (p_payment_method IS NULL OR t.payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR t.created_by = p_receptionist_id)
    GROUP BY c.name
  ) e;

  SELECT COALESCE(jsonb_agg(row_to_json(p) ORDER BY p.total DESC), '[]'::jsonb)
  INTO v_payments
  FROM (
    SELECT
      payment_method AS method,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(amount) FILTER (WHERE transaction_type = 'EXPENSE'), 0) AS expenses,
      COALESCE(SUM(amount), 0) AS total,
      COUNT(*) AS count
    FROM public.transactions
    WHERE is_deleted = false
      AND transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR category_id = p_category_id)
      AND (p_payment_method IS NULL OR payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR created_by = p_receptionist_id)
    GROUP BY payment_method
  ) p;

  SELECT COALESCE(jsonb_agg(row_to_json(r) ORDER BY r.income DESC), '[]'::jsonb)
  INTO v_receptionists
  FROM (
    SELECT
      pr.id,
      pr.full_name AS name,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'INCOME'), 0) AS income,
      COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_type = 'EXPENSE'), 0) AS expenses,
      COUNT(*) AS count
    FROM public.transactions t
    JOIN public.profiles pr ON pr.id = t.created_by
    WHERE t.is_deleted = false
      AND t.transaction_date BETWEEN p_start_date AND p_end_date
      AND (p_transaction_type IS NULL OR t.transaction_type = p_transaction_type)
      AND (p_category_id IS NULL OR t.category_id = p_category_id)
      AND (p_payment_method IS NULL OR t.payment_method = p_payment_method)
      AND (p_receptionist_id IS NULL OR t.created_by = p_receptionist_id)
    GROUP BY pr.id, pr.full_name
  ) r;

  RETURN jsonb_build_object(
    'start_date', p_start_date,
    'end_date', p_end_date,
    'total_income', v_total_income,
    'total_expenses', v_total_expenses,
    'net_profit', v_total_income - v_total_expenses,
    'transaction_count', v_tx_count,
    'daily', v_daily,
    'monthly', v_monthly,
    'service_income', v_services,
    'category_expenses', v_expenses,
    'payment_breakdown', v_payments,
    'receptionist_breakdown', v_receptionists
  );
END;
$$;

-- Grant execute on RPCs to authenticated role (functions themselves enforce Admin/Active checks)
GRANT EXECUTE ON FUNCTION public.log_auth_event(TEXT, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_transaction(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_approval_request(UUID, TEXT, JSONB, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_approval_request(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_cash_closing_preview(DATE, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_cash_closing(DATE, NUMERIC, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_cash_closing(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_cash_closing_correction(UUID, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_summary(DATE, DATE) TO authenticated;
GRANT EXECUTE ON FUNCTION public.receptionist_dashboard_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.financial_report_summary(DATE, DATE, TEXT, UUID, TEXT, UUID) TO authenticated;

-- ============================================================================
-- Seed Default Salon Settings & Categories
-- ============================================================================

INSERT INTO public.salon_settings (salon_name, currency, timezone, opening_time, closing_time)
SELECT 'SalonFlow Studio', 'INR', 'Asia/Kolkata', '09:00:00', '21:00:00'
WHERE NOT EXISTS (SELECT 1 FROM public.salon_settings);

-- Default Income Categories
INSERT INTO public.categories (name, category_type) VALUES
  ('Haircut', 'INCOME'),
  ('Hair Coloring', 'INCOME'),
  ('Hair Spa', 'INCOME'),
  ('Facial', 'INCOME'),
  ('Bridal Makeup', 'INCOME'),
  ('Manicure', 'INCOME'),
  ('Pedicure', 'INCOME'),
  ('Waxing', 'INCOME'),
  ('Other', 'INCOME')
ON CONFLICT (name, category_type) DO NOTHING;

-- Default Expense Categories
INSERT INTO public.categories (name, category_type) VALUES
  ('Staff Salary', 'EXPENSE'),
  ('Rent', 'EXPENSE'),
  ('Electricity', 'EXPENSE'),
  ('Water', 'EXPENSE'),
  ('Products & Supplies', 'EXPENSE'),
  ('Equipment', 'EXPENSE'),
  ('Maintenance', 'EXPENSE'),
  ('Marketing', 'EXPENSE'),
  ('Internet & Phone', 'EXPENSE'),
  ('Other', 'EXPENSE')
ON CONFLICT (name, category_type) DO NOTHING;
