-- ============================================================================
-- SalonFlow ERP — Migration 202612070007: Audit Bugfixes
-- 1. sync_own_verified_email RPC to sync verified auth email -> profiles/staff
-- 2. Prevent Receptionist direct-discount bypass inside create_approval_request
-- 3. Decrement coupon used_count when a coupon transaction is soft-deleted
-- 4. Clear stale coupon_id/coupon_code when discount is zeroed on edit/approval
-- ============================================================================

CREATE OR REPLACE FUNCTION public.sync_own_verified_email()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_jwt_email TEXT;
  v_prof RECORD;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  v_jwt_email := NULLIF(lower(trim(COALESCE(auth.jwt() ->> 'email', ''))), '');
  IF v_jwt_email IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id, email INTO v_prof
  FROM public.profiles
  WHERE id = v_uid;

  IF v_prof.id IS NULL THEN
    RETURN NULL;
  END IF;

  IF lower(trim(COALESCE(v_prof.email, ''))) IS DISTINCT FROM v_jwt_email THEN
    UPDATE public.profiles
    SET email = v_jwt_email,
        updated_at = now()
    WHERE id = v_uid;

    UPDATE public.staff_profiles
    SET email = v_jwt_email,
        updated_at = now()
    WHERE profile_id = v_uid
      AND lower(trim(COALESCE(email, ''))) IS DISTINCT FROM v_jwt_email;
  END IF;

  RETURN v_jwt_email;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_own_verified_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_own_verified_email() TO authenticated;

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
      v_new_discount := round((p_requested_data->>'discount_amount')::numeric, 2);
      IF v_new_discount IS NULL OR v_new_discount < 0 THEN
        RAISE EXCEPTION 'Discount amount cannot be negative.';
      END IF;
      IF NOT public.is_admin() AND v_new_discount > COALESCE(v_tx.discount_amount, 0) THEN
        RAISE EXCEPTION 'Discounts can only be applied with an Admin-issued coupon at billing time.';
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

REVOKE EXECUTE ON FUNCTION public.create_approval_request(UUID, TEXT, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_approval_request(UUID, TEXT, JSONB, TEXT) TO authenticated;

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

    IF v_tx.coupon_id IS NOT NULL THEN
      UPDATE public.discount_coupons
      SET used_count = GREATEST(0, used_count - 1)
      WHERE id = v_tx.coupon_id;
    END IF;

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

REVOKE EXECUTE ON FUNCTION public.review_approval_request(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_approval_request(UUID, TEXT, TEXT) TO authenticated;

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

  IF v_old.coupon_id IS NOT NULL THEN
    UPDATE public.discount_coupons
    SET used_count = GREATEST(0, used_count - 1)
    WHERE id = v_old.coupon_id;
  END IF;

  FOR v_assign IN
    SELECT DISTINCT staff_id FROM public.staff_service_assignments WHERE transaction_id = p_transaction_id
  LOOP
    PERFORM public.recompute_single_staff_daily_salary(v_assign.staff_id, v_old.transaction_date, false);
  END LOOP;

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

REVOKE EXECUTE ON FUNCTION public.admin_soft_delete_transaction(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_soft_delete_transaction(UUID, TEXT) TO authenticated;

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

REVOKE EXECUTE ON FUNCTION public.admin_update_transaction_with_staff(UUID, UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, DATE, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_transaction_with_staff(UUID, UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, DATE, TEXT, JSONB) TO authenticated;
