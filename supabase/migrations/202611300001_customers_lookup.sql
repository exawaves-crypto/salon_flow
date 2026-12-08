-- ============================================================================
-- SalonFlow ERP — Migration 004: Returning Customer Lookup & Customers Directory
-- ============================================================================

-- 1. Phone Normalization Helper (Canonical 10-digit Indian mobile / digits)
CREATE OR REPLACE FUNCTION public.normalize_phone(p_raw TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_digits TEXT;
BEGIN
  v_digits := regexp_replace(COALESCE(p_raw, ''), '\D', '', 'g');
  IF char_length(v_digits) = 12 AND left(v_digits, 2) = '91' THEN
    v_digits := substr(v_digits, 3);
  ELSIF char_length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN
    v_digits := substr(v_digits, 2);
  END IF;

  IF char_length(v_digits) < 10 THEN
    RETURN NULL;
  END IF;

  RETURN v_digits;
END;
$$;

-- 2. Customers Table
CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone_normalized TEXT NOT NULL UNIQUE,
  phone_display TEXT NOT NULL,
  full_name TEXT,
  last_category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  last_payment_method TEXT CHECK (
    last_payment_method IS NULL
    OR last_payment_method IN ('CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER')
  ),
  last_description TEXT,
  last_visit_date DATE,
  visit_count INTEGER NOT NULL DEFAULT 1 CHECK (visit_count >= 0),
  total_spent NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total_spent >= 0),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_customers_phone ON public.customers(phone_normalized);
CREATE INDEX IF NOT EXISTS idx_customers_last_visit ON public.customers(last_visit_date DESC);
CREATE INDEX IF NOT EXISTS idx_customers_visit_count ON public.customers(visit_count DESC);
CREATE INDEX IF NOT EXISTS idx_customers_name ON public.customers(full_name);

DROP TRIGGER IF EXISTS trg_customers_updated_at ON public.customers;
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 3. Authoritative Recalculation Helper (keeps visit_count & total_spent accurate on inserts/edits/soft-deletes)
CREATE OR REPLACE FUNCTION public.recalculate_customer_stats(p_phone_normalized TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
  v_total NUMERIC(12, 2);
  v_latest RECORD;
  v_latest_name TEXT;
BEGIN
  IF p_phone_normalized IS NULL THEN
    RETURN;
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COALESCE(SUM(amount), 0)
  INTO v_count, v_total
  FROM public.transactions
  WHERE transaction_type = 'INCOME'
    AND is_deleted = false
    AND public.normalize_phone(customer_phone) = p_phone_normalized;

  IF v_count = 0 THEN
    UPDATE public.customers
    SET visit_count = 0,
        total_spent = 0
    WHERE phone_normalized = p_phone_normalized;
    RETURN;
  END IF;

  SELECT
    customer_phone,
    category_id,
    payment_method,
    description,
    transaction_date,
    created_by
  INTO v_latest
  FROM public.transactions
  WHERE transaction_type = 'INCOME'
    AND is_deleted = false
    AND public.normalize_phone(customer_phone) = p_phone_normalized
  ORDER BY transaction_date DESC, created_at DESC
  LIMIT 1;

  SELECT NULLIF(trim(customer_name), '')
  INTO v_latest_name
  FROM public.transactions
  WHERE transaction_type = 'INCOME'
    AND is_deleted = false
    AND public.normalize_phone(customer_phone) = p_phone_normalized
    AND NULLIF(trim(customer_name), '') IS NOT NULL
  ORDER BY transaction_date DESC, created_at DESC
  LIMIT 1;

  INSERT INTO public.customers (
    phone_normalized,
    phone_display,
    full_name,
    last_category_id,
    last_payment_method,
    last_description,
    last_visit_date,
    visit_count,
    total_spent,
    created_by
  ) VALUES (
    p_phone_normalized,
    trim(v_latest.customer_phone),
    v_latest_name,
    v_latest.category_id,
    v_latest.payment_method,
    v_latest.description,
    v_latest.transaction_date,
    v_count,
    v_total,
    v_latest.created_by
  )
  ON CONFLICT (phone_normalized) DO UPDATE
  SET phone_display = EXCLUDED.phone_display,
      full_name = COALESCE(EXCLUDED.full_name, public.customers.full_name),
      last_category_id = EXCLUDED.last_category_id,
      last_payment_method = EXCLUDED.last_payment_method,
      last_description = EXCLUDED.last_description,
      last_visit_date = EXCLUDED.last_visit_date,
      visit_count = EXCLUDED.visit_count,
      total_spent = EXCLUDED.total_spent;
END;
$$;

-- 4. Trigger on public.transactions to sync customers automatically
CREATE OR REPLACE FUNCTION public.sync_customer_from_transaction()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_old_phone TEXT;
  v_new_phone TEXT;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.transaction_type = 'INCOME' THEN
      v_new_phone := public.normalize_phone(NEW.customer_phone);
      IF v_new_phone IS NOT NULL THEN
        PERFORM public.recalculate_customer_stats(v_new_phone);
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old_phone := CASE WHEN OLD.transaction_type = 'INCOME' THEN public.normalize_phone(OLD.customer_phone) ELSE NULL END;
    v_new_phone := CASE WHEN NEW.transaction_type = 'INCOME' THEN public.normalize_phone(NEW.customer_phone) ELSE NULL END;

    IF v_old_phone IS NOT NULL AND v_old_phone IS DISTINCT FROM v_new_phone THEN
      PERFORM public.recalculate_customer_stats(v_old_phone);
    END IF;
    IF v_new_phone IS NOT NULL THEN
      PERFORM public.recalculate_customer_stats(v_new_phone);
    END IF;
    RETURN NEW;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_customer_from_transaction ON public.transactions;
CREATE TRIGGER trg_sync_customer_from_transaction
  AFTER INSERT OR UPDATE ON public.transactions
  FOR EACH ROW EXECUTE FUNCTION public.sync_customer_from_transaction();

-- 5. RLS Policies on public.customers (Admin-only direct access; Receptionists use exact-phone RPC)
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
REVOKE DELETE ON public.customers FROM anon, authenticated;

DROP POLICY IF EXISTS customers_select_admin_policy ON public.customers;
CREATE POLICY customers_select_admin_policy ON public.customers
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS customers_update_admin_policy ON public.customers;
CREATE POLICY customers_update_admin_policy ON public.customers
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Audit Admin customer edits
CREATE OR REPLACE FUNCTION public.audit_customer_updates()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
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

DROP TRIGGER IF EXISTS trg_audit_customer_updates ON public.customers;
CREATE TRIGGER trg_audit_customer_updates
  AFTER UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.audit_customer_updates();

-- 6. Secure Single-Phone Lookup RPC (Active Admin or Receptionist)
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
  IF NOT public.current_user_is_active() THEN
    RAISE EXCEPTION 'Account is inactive.';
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
    AND c.visit_count > 0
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

-- 7. Admin Customer Visit History RPC
CREATE OR REPLACE FUNCTION public.get_customer_transactions(p_customer_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm TEXT;
  v_rows JSONB;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only Admins can inspect full customer history.';
  END IF;

  SELECT phone_normalized INTO v_norm FROM public.customers WHERE id = p_customer_id;
  IF v_norm IS NULL THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(x) ORDER BY x.transaction_date DESC, x.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      t.id,
      t.transaction_number,
      t.transaction_date,
      t.amount,
      t.payment_method,
      t.description,
      t.customer_name,
      t.created_at,
      c.name AS category_name,
      p.full_name AS staff_name
    FROM public.transactions t
    LEFT JOIN public.categories c ON c.id = t.category_id
    LEFT JOIN public.profiles p ON p.id = t.created_by
    WHERE t.transaction_type = 'INCOME'
      AND t.is_deleted = false
      AND public.normalize_phone(t.customer_phone) = v_norm
    LIMIT 100
  ) x;

  RETURN v_rows;
END;
$$;

GRANT EXECUTE ON FUNCTION public.normalize_phone(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lookup_customer_by_phone(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_customer_transactions(UUID) TO authenticated;

-- 8. Backfill Existing Historical Income Customers
DO $$
DECLARE
  v_phone TEXT;
BEGIN
  FOR v_phone IN
    SELECT DISTINCT public.normalize_phone(customer_phone)
    FROM public.transactions
    WHERE transaction_type = 'INCOME'
      AND is_deleted = false
      AND public.normalize_phone(customer_phone) IS NOT NULL
  LOOP
    PERFORM public.recalculate_customer_stats(v_phone);
  END LOOP;
END;
$$;
