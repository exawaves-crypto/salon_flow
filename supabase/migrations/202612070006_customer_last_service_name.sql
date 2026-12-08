-- Store and return each returning customer's last specific service_name
-- so clicking "Apply Last Service" on Add Income pre-fills Specific Service Name too.

ALTER TABLE public.customers
  ADD COLUMN IF NOT EXISTS last_service_name TEXT;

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
    service_name,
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
    last_service_name,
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
    NULLIF(trim(COALESCE(v_latest.service_name, '')), ''),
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
      last_service_name = EXCLUDED.last_service_name,
      last_payment_method = EXCLUDED.last_payment_method,
      last_description = EXCLUDED.last_description,
      last_visit_date = EXCLUDED.last_visit_date,
      visit_count = EXCLUDED.visit_count,
      total_spent = EXCLUDED.total_spent;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.recalculate_customer_stats(TEXT) FROM PUBLIC, anon, authenticated;

-- Backfill last_service_name for existing customer records from their latest active INCOME tx
UPDATE public.customers c
SET last_service_name = sub.service_name
FROM (
  SELECT DISTINCT ON (public.normalize_phone(t.customer_phone))
    public.normalize_phone(t.customer_phone) AS phone_norm,
    NULLIF(trim(COALESCE(t.service_name, '')), '') AS service_name
  FROM public.transactions t
  WHERE t.transaction_type = 'INCOME'
    AND t.is_deleted = false
    AND public.normalize_phone(t.customer_phone) IS NOT NULL
  ORDER BY public.normalize_phone(t.customer_phone), t.transaction_date DESC, t.created_at DESC
) sub
WHERE c.phone_normalized = sub.phone_norm;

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
    c.last_service_name,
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
    'last_service_name', v_cust.last_service_name,
    'last_payment_method', v_cust.last_payment_method,
    'last_description', v_cust.last_description
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lookup_customer_by_phone(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lookup_customer_by_phone(TEXT) TO authenticated;
