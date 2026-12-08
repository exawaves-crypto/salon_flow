-- ============================================================================
-- SalonFlow ERP — Migration 002: RLS, Security Functions, Triggers & Storage
-- ============================================================================

-- 1. Security Helper Functions (fixed search_path, avoids RLS recursion)
CREATE OR REPLACE FUNCTION public.current_user_is_active()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT is_active FROM public.profiles WHERE id = auth.uid()),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid()
    AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'ADMIN', false);
$$;

CREATE OR REPLACE FUNCTION public.is_receptionist()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'RECEPTIONIST', false);
$$;

-- Helper to insert audit log safely from triggers/RPCs
CREATE OR REPLACE FUNCTION public.write_audit_log(
  p_user_id UUID,
  p_action TEXT,
  p_entity_type TEXT,
  p_entity_id TEXT,
  p_old_values JSONB DEFAULT NULL,
  p_new_values JSONB DEFAULT NULL,
  p_metadata JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  IF p_user_id IS NOT NULL THEN
    SELECT role INTO v_role FROM public.profiles WHERE id = p_user_id;
  END IF;

  INSERT INTO public.audit_logs (
    user_id,
    user_role,
    action,
    entity_type,
    entity_id,
    old_values,
    new_values,
    metadata
  ) VALUES (
    p_user_id,
    v_role,
    p_action,
    p_entity_type,
    p_entity_id,
    p_old_values,
    p_new_values,
    p_metadata
  );
END;
$$;

-- 2. Immutable Audit Logs Protection
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Audit logs are immutable and cannot be modified or deleted.';
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM anon, authenticated;

-- 3. Profile Role & Self-Modification Protection
CREATE OR REPLACE FUNCTION public.protect_profile_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- If executed by an authenticated user (not service_role), enforce Admin check
  IF auth.uid() IS NOT NULL THEN
    IF NOT public.is_admin() THEN
      RAISE EXCEPTION 'Only an active Admin can modify user profiles.';
    END IF;
    -- Prevent Admin from accidentally deactivating or demoting themselves
    IF OLD.id = auth.uid() AND (NEW.is_active = false OR NEW.role <> OLD.role) THEN
      RAISE EXCEPTION 'Admins cannot deactivate or change their own role.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_updates ON public.profiles;
CREATE TRIGGER trg_protect_profile_updates
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_updates();

-- 4. Transaction Triggers (Atomic Numbering, Validation & Audit Trail)
CREATE OR REPLACE FUNCTION public.before_insert_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ist_date DATE;
  v_seq INTEGER;
  v_prefix TEXT;
  v_cat_type TEXT;
  v_cat_active BOOLEAN;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is disabled or inactive.';
  END IF;

  -- Enforce creator identity
  IF auth.uid() IS NOT NULL THEN
    NEW.created_by := auth.uid();
  END IF;

  -- Force initial non-deleted state
  NEW.is_deleted := false;
  NEW.deleted_by := NULL;
  NEW.deleted_at := NULL;
  NEW.created_at := now();
  NEW.updated_at := now();

  -- Validate category matches transaction type and is active
  SELECT category_type, is_active
    INTO v_cat_type, v_cat_active
    FROM public.categories
   WHERE id = NEW.category_id;

  IF v_cat_type IS NULL THEN
    RAISE EXCEPTION 'Invalid category selected.';
  END IF;

  IF NOT v_cat_active THEN
    RAISE EXCEPTION 'Selected category is inactive.';
  END IF;

  IF v_cat_type <> NEW.transaction_type THEN
    RAISE EXCEPTION 'Category type (%) does not match transaction type (%).', v_cat_type, NEW.transaction_type;
  END IF;

  -- Generate atomic transaction number in Asia/Kolkata
  v_ist_date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_prefix := CASE WHEN NEW.transaction_type = 'INCOME' THEN 'INC' ELSE 'EXP' END;

  INSERT INTO public.transaction_counters (tx_date, tx_type, last_val)
  VALUES (v_ist_date, NEW.transaction_type, 1)
  ON CONFLICT (tx_date, tx_type)
  DO UPDATE SET last_val = public.transaction_counters.last_val + 1
  RETURNING last_val INTO v_seq;

  NEW.transaction_number := v_prefix || '-' || to_char(v_ist_date, 'YYYYMMDD') || '-' || lpad(v_seq::text, 4, '0');

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_before_insert_transaction ON public.transactions;
CREATE TRIGGER trg_before_insert_transaction
  BEFORE INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.before_insert_transaction();

CREATE OR REPLACE FUNCTION public.after_insert_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.write_audit_log(
    NEW.created_by,
    CASE WHEN NEW.transaction_type = 'INCOME' THEN 'INCOME_CREATED' ELSE 'EXPENSE_CREATED' END,
    'TRANSACTION',
    NEW.id::text,
    NULL,
    to_jsonb(NEW),
    jsonb_build_object('transaction_number', NEW.transaction_number)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_insert_transaction ON public.transactions;
CREATE TRIGGER trg_after_insert_transaction
  AFTER INSERT ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.after_insert_transaction();

CREATE OR REPLACE FUNCTION public.before_update_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cat_type TEXT;
BEGIN
  -- Immutable fields
  NEW.id := OLD.id;
  NEW.transaction_number := OLD.transaction_number;
  NEW.transaction_type := OLD.transaction_type;
  NEW.created_by := OLD.created_by;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();

  IF NEW.updated_by IS NULL THEN
    NEW.updated_by := auth.uid();
  END IF;

  -- Validate category matches transaction_type
  SELECT category_type INTO v_cat_type FROM public.categories WHERE id = NEW.category_id;
  IF v_cat_type IS NULL OR v_cat_type <> NEW.transaction_type THEN
    RAISE EXCEPTION 'Invalid category for transaction type.';
  END IF;

  -- Handle soft-delete timestamps
  IF OLD.is_deleted = false AND NEW.is_deleted = true THEN
    NEW.deleted_at := COALESCE(NEW.deleted_at, now());
    NEW.deleted_by := COALESCE(NEW.deleted_by, auth.uid());
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_before_update_transaction ON public.transactions;
CREATE TRIGGER trg_before_update_transaction
  BEFORE UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.before_update_transaction();

CREATE OR REPLACE FUNCTION public.after_update_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT;
BEGIN
  -- Avoid duplicate logs when handled inside atomic approval RPC
  IF current_setting('app.audit_handled', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF OLD.is_deleted = false AND NEW.is_deleted = true THEN
    v_action := 'TRANSACTION_SOFT_DELETED';
  ELSE
    v_action := 'TRANSACTION_UPDATED';
  END IF;

  PERFORM public.write_audit_log(
    COALESCE(NEW.updated_by, auth.uid()),
    v_action,
    'TRANSACTION',
    NEW.id::text,
    to_jsonb(OLD),
    to_jsonb(NEW),
    jsonb_build_object('transaction_number', NEW.transaction_number)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_update_transaction ON public.transactions;
CREATE TRIGGER trg_after_update_transaction
  AFTER UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.after_update_transaction();

-- 5. Approval Request Server-Side Snapshot Trigger
CREATE OR REPLACE FUNCTION public.before_insert_approval_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx public.transactions%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is disabled or inactive.';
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

  -- Force pending status and server-authoritative original_data snapshot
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
    'description', v_tx.description,
    'amount', v_tx.amount,
    'payment_method', v_tx.payment_method,
    'transaction_date', v_tx.transaction_date,
    'notes', v_tx.notes
  );

  IF NEW.request_type = 'DELETE' THEN
    NEW.requested_data := NULL;
  ELSIF NEW.requested_data IS NULL THEN
    RAISE EXCEPTION 'Edit requests must include proposed changes.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_before_insert_approval_request ON public.approval_requests;
CREATE TRIGGER trg_before_insert_approval_request
  BEFORE INSERT ON public.approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.before_insert_approval_request();

CREATE OR REPLACE FUNCTION public.after_insert_approval_request()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.write_audit_log(
    NEW.requested_by,
    'APPROVAL_REQUEST_CREATED',
    'APPROVAL_REQUEST',
    NEW.id::text,
    NEW.original_data,
    NEW.requested_data,
    jsonb_build_object(
      'transaction_id', NEW.transaction_id,
      'request_type', NEW.request_type,
      'reason', NEW.reason
    )
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_after_insert_approval_request ON public.approval_requests;
CREATE TRIGGER trg_after_insert_approval_request
  AFTER INSERT ON public.approval_requests
  FOR EACH ROW EXECUTE FUNCTION public.after_insert_approval_request();

-- 6. Audit Triggers for Categories & Salon Settings
CREATE OR REPLACE FUNCTION public.audit_categories_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_audit_log(
      COALESCE(NEW.created_by, auth.uid()),
      'CATEGORY_CREATED',
      'CATEGORY',
      NEW.id::text,
      NULL,
      to_jsonb(NEW)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    PERFORM public.write_audit_log(
      auth.uid(),
      'CATEGORY_UPDATED',
      'CATEGORY',
      NEW.id::text,
      to_jsonb(OLD),
      to_jsonb(NEW)
    );
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_categories ON public.categories;
CREATE TRIGGER trg_audit_categories
  AFTER INSERT OR UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.audit_categories_changes();

CREATE OR REPLACE FUNCTION public.audit_salon_settings_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.write_audit_log(
    COALESCE(NEW.updated_by, auth.uid()),
    'SETTINGS_UPDATED',
    'SALON_SETTINGS',
    NEW.id::text,
    to_jsonb(OLD),
    to_jsonb(NEW)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_salon_settings ON public.salon_settings;
CREATE TRIGGER trg_audit_salon_settings
  AFTER UPDATE ON public.salon_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_salon_settings_changes();

-- ============================================================================
-- Enable Row Level Security & Define Policies
-- ============================================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_closings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cash_closing_corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.salon_settings ENABLE ROW LEVEL SECURITY;

-- Revoke unsafe direct table privileges
REVOKE DELETE ON public.transactions FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.approval_requests FROM anon, authenticated;
REVOKE DELETE ON public.cash_closings FROM anon, authenticated;
REVOKE DELETE ON public.categories FROM anon, authenticated;
REVOKE DELETE ON public.profiles FROM anon, authenticated;
REVOKE ALL ON public.transaction_counters FROM anon, authenticated;

-- PROFILES
DROP POLICY IF EXISTS profiles_select_policy ON public.profiles;
CREATE POLICY profiles_select_policy ON public.profiles
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR id = auth.uid()
  );

DROP POLICY IF EXISTS profiles_update_admin_policy ON public.profiles;
CREATE POLICY profiles_update_admin_policy ON public.profiles
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- CATEGORIES
DROP POLICY IF EXISTS categories_select_policy ON public.categories;
CREATE POLICY categories_select_policy ON public.categories
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.current_user_is_active() AND is_active = true)
  );

DROP POLICY IF EXISTS categories_insert_admin_policy ON public.categories;
CREATE POLICY categories_insert_admin_policy ON public.categories
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS categories_update_admin_policy ON public.categories;
CREATE POLICY categories_update_admin_policy ON public.categories
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- TRANSACTIONS
DROP POLICY IF EXISTS transactions_select_policy ON public.transactions;
CREATE POLICY transactions_select_policy ON public.transactions
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (
      public.is_receptionist()
      AND created_by = auth.uid()
      AND is_deleted = false
    )
  );

DROP POLICY IF EXISTS transactions_insert_policy ON public.transactions;
CREATE POLICY transactions_insert_policy ON public.transactions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_is_active()
    AND created_by = auth.uid()
    AND is_deleted = false
  );

DROP POLICY IF EXISTS transactions_update_admin_policy ON public.transactions;
CREATE POLICY transactions_update_admin_policy ON public.transactions
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- APPROVAL REQUESTS
DROP POLICY IF EXISTS approval_requests_select_policy ON public.approval_requests;
CREATE POLICY approval_requests_select_policy ON public.approval_requests
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_receptionist() AND requested_by = auth.uid())
  );

DROP POLICY IF EXISTS approval_requests_insert_policy ON public.approval_requests;
CREATE POLICY approval_requests_insert_policy ON public.approval_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.current_user_is_active()
    AND requested_by = auth.uid()
    AND status = 'PENDING'
    AND reviewed_by IS NULL
    AND reviewed_at IS NULL
    AND EXISTS (
      SELECT 1 FROM public.transactions t
      WHERE t.id = transaction_id
        AND t.created_by = auth.uid()
        AND t.is_deleted = false
    )
  );

-- CASH CLOSINGS
DROP POLICY IF EXISTS cash_closings_select_policy ON public.cash_closings;
CREATE POLICY cash_closings_select_policy ON public.cash_closings
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_receptionist() AND receptionist_id = auth.uid())
  );

-- Cash closing inserts/reviews go through SECURITY DEFINER RPCs
REVOKE INSERT, UPDATE ON public.cash_closings FROM anon, authenticated;

-- CASH CLOSING CORRECTIONS
DROP POLICY IF EXISTS cash_closing_corrections_select_policy ON public.cash_closing_corrections;
CREATE POLICY cash_closing_corrections_select_policy ON public.cash_closing_corrections
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_receptionist() AND receptionist_id = auth.uid())
  );

-- AUDIT LOGS (Admin read-only)
DROP POLICY IF EXISTS audit_logs_select_admin_policy ON public.audit_logs;
CREATE POLICY audit_logs_select_admin_policy ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- SALON SETTINGS
DROP POLICY IF EXISTS salon_settings_select_policy ON public.salon_settings;
CREATE POLICY salon_settings_select_policy ON public.salon_settings
  FOR SELECT TO authenticated
  USING (public.current_user_is_active());

DROP POLICY IF EXISTS salon_settings_update_admin_policy ON public.salon_settings;
CREATE POLICY salon_settings_update_admin_policy ON public.salon_settings
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ============================================================================
-- Private Supabase Storage Bucket for Expense Receipts
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'receipts',
  'receipts',
  false,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS receipts_select_policy ON storage.objects;
CREATE POLICY receipts_select_policy ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'receipts'
    AND (
      public.is_admin()
      OR (
        public.is_receptionist()
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
    )
  );

DROP POLICY IF EXISTS receipts_insert_policy ON storage.objects;
CREATE POLICY receipts_insert_policy ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'receipts'
    AND public.current_user_is_active()
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS receipts_update_admin_policy ON storage.objects;
CREATE POLICY receipts_update_admin_policy ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'receipts' AND public.is_admin())
  WITH CHECK (bucket_id = 'receipts' AND public.is_admin());

DROP POLICY IF EXISTS receipts_delete_admin_policy ON storage.objects;
CREATE POLICY receipts_delete_admin_policy ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'receipts' AND public.is_admin());
