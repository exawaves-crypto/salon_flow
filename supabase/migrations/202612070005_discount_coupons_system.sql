-- ============================================================================
-- Admin-Generated Discount Coupons System
-- Replaces arbitrary manual discounts on Add Income with Admin-controlled coupons.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.discount_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL,
  description TEXT,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('FIXED', 'PERCENTAGE')),
  discount_value NUMERIC(12, 2) NOT NULL CHECK (discount_value > 0),
  max_discount_amount NUMERIC(12, 2) CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),
  min_bill_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (min_bill_amount >= 0),
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  valid_until DATE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_discount_coupon_code_format CHECK (
    code = upper(trim(code))
    AND char_length(code) BETWEEN 3 AND 30
    AND code ~ '^[A-Z0-9_-]+$'
  ),
  CONSTRAINT chk_discount_coupon_pct_limit CHECK (
    discount_type <> 'PERCENTAGE' OR discount_value <= 100
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_discount_coupons_code
  ON public.discount_coupons (upper(trim(code)));

CREATE INDEX IF NOT EXISTS idx_discount_coupons_active
  ON public.discount_coupons (is_active, valid_until);

DROP TRIGGER IF EXISTS trg_discount_coupons_updated_at ON public.discount_coupons;
CREATE TRIGGER trg_discount_coupons_updated_at
  BEFORE UPDATE ON public.discount_coupons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS coupon_id UUID REFERENCES public.discount_coupons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coupon_code TEXT;

-- Audit coupon management changes by Admin (skip pure redemption counter bumps)
CREATE OR REPLACE FUNCTION public.audit_discount_coupon_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.write_audit_log(
      COALESCE(auth.uid(), NEW.created_by),
      'COUPON_CREATED',
      'DISCOUNT_COUPON',
      NEW.id::text,
      NULL,
      to_jsonb(NEW),
      jsonb_build_object('code', NEW.code)
    );
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(OLD) - 'used_count' - 'updated_at') = (to_jsonb(NEW) - 'used_count' - 'updated_at') THEN
      RETURN NEW;
    END IF;
    PERFORM public.write_audit_log(
      auth.uid(),
      'COUPON_UPDATED',
      'DISCOUNT_COUPON',
      NEW.id::text,
      to_jsonb(OLD),
      to_jsonb(NEW),
      jsonb_build_object('code', NEW.code)
    );
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.write_audit_log(
      auth.uid(),
      'COUPON_DELETED',
      'DISCOUNT_COUPON',
      OLD.id::text,
      to_jsonb(OLD),
      NULL,
      jsonb_build_object('code', OLD.code)
    );
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_discount_coupons ON public.discount_coupons;
CREATE TRIGGER trg_audit_discount_coupons
  AFTER INSERT OR UPDATE OR DELETE ON public.discount_coupons
  FOR EACH ROW EXECUTE FUNCTION public.audit_discount_coupon_changes();

-- RLS: Only Admins can directly list, create, toggle, or delete coupons
ALTER TABLE public.discount_coupons ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS discount_coupons_admin_select ON public.discount_coupons;
CREATE POLICY discount_coupons_admin_select
  ON public.discount_coupons FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS discount_coupons_admin_insert ON public.discount_coupons;
CREATE POLICY discount_coupons_admin_insert
  ON public.discount_coupons FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS discount_coupons_admin_update ON public.discount_coupons;
CREATE POLICY discount_coupons_admin_update
  ON public.discount_coupons FOR UPDATE
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS discount_coupons_admin_delete ON public.discount_coupons;
CREATE POLICY discount_coupons_admin_delete
  ON public.discount_coupons FOR DELETE
  TO authenticated
  USING (public.is_admin());

-- ============================================================================
-- Validate Discount Coupon RPC (Admin & Receptionist)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.validate_discount_coupon(
  p_code TEXT,
  p_gross_amount NUMERIC,
  p_tx_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_gross NUMERIC(12, 2);
  v_check_date DATE;
  v_coupon public.discount_coupons%ROWTYPE;
  v_discount NUMERIC(12, 2);
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Admins or Receptionists can validate coupons.';
  END IF;

  v_code := upper(trim(COALESCE(p_code, '')));
  IF v_code = '' THEN
    RAISE EXCEPTION 'Please enter a coupon code.';
  END IF;

  v_gross := round(COALESCE(p_gross_amount, 0), 2);
  IF v_gross <= 0 THEN
    RAISE EXCEPTION 'Enter service amount before applying a coupon.';
  END IF;

  v_check_date := COALESCE(p_tx_date, (now() AT TIME ZONE 'Asia/Kolkata')::date);

  SELECT * INTO v_coupon
  FROM public.discount_coupons
  WHERE upper(trim(code)) = v_code;

  IF v_coupon.id IS NULL THEN
    RAISE EXCEPTION 'Invalid coupon code (%). Please check with Admin.', v_code;
  END IF;

  IF NOT v_coupon.is_active THEN
    RAISE EXCEPTION 'Coupon % is currently disabled by Admin.', v_code;
  END IF;

  IF v_coupon.valid_until IS NOT NULL AND v_coupon.valid_until < v_check_date THEN
    RAISE EXCEPTION 'Coupon % expired on %.', v_code, to_char(v_coupon.valid_until, 'DD Mon YYYY');
  END IF;

  IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
    RAISE EXCEPTION 'Coupon % has reached its maximum usage limit.', v_code;
  END IF;

  IF v_gross < v_coupon.min_bill_amount THEN
    RAISE EXCEPTION 'Minimum service amount for coupon % is ₹%.', v_code, trim(to_char(v_coupon.min_bill_amount, 'FM999999990.00'));
  END IF;

  IF v_coupon.discount_type = 'FIXED' THEN
    v_discount := round(v_coupon.discount_value, 2);
  ELSE
    v_discount := round(v_gross * v_coupon.discount_value / 100.0, 2);
    IF v_coupon.max_discount_amount IS NOT NULL THEN
      v_discount := LEAST(v_discount, round(v_coupon.max_discount_amount, 2));
    END IF;
  END IF;

  IF v_discount <= 0 OR v_discount >= v_gross THEN
    RAISE EXCEPTION 'Coupon discount (₹%) cannot cover 100%% of the ₹% service amount.',
      trim(to_char(v_discount, 'FM999999990.00')),
      trim(to_char(v_gross, 'FM999999990.00'));
  END IF;

  RETURN jsonb_build_object(
    'coupon_id', v_coupon.id,
    'code', v_coupon.code,
    'description', v_coupon.description,
    'discount_type', v_coupon.discount_type,
    'discount_value', v_coupon.discount_value,
    'max_discount_amount', v_coupon.max_discount_amount,
    'min_bill_amount', v_coupon.min_bill_amount,
    'discount_amount', v_discount,
    'net_amount', round(v_gross - v_discount, 2)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.validate_discount_coupon(TEXT, NUMERIC, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_discount_coupon(TEXT, NUMERIC, DATE) TO authenticated;

-- ============================================================================
-- Update create_income_with_assignments to Enforce Coupon Discounts Server-Side
-- ============================================================================

DROP FUNCTION IF EXISTS public.create_income_with_assignments(
  UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, DATE, TEXT, UUID, JSONB
);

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
  p_staff_assignments JSONB DEFAULT '[]'::jsonb,
  p_coupon_code TEXT DEFAULT NULL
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
  v_coupon_code TEXT;
  v_coupon public.discount_coupons%ROWTYPE;
  v_tx public.transactions%ROWTYPE;
BEGIN
  IF NOT public.is_admin_or_receptionist() THEN
    RAISE EXCEPTION 'Unauthorized: only active Admins or Receptionists can create income entries.';
  END IF;

  v_gross := round(COALESCE(p_gross_amount, 0), 2);
  IF v_gross <= 0 THEN
    RAISE EXCEPTION 'Service amount must be greater than zero.';
  END IF;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_tx
    FROM public.transactions
    WHERE idempotency_key = p_idempotency_key;
    IF v_tx.id IS NOT NULL THEN
      RETURN v_tx;
    END IF;
  END IF;

  v_coupon_code := NULLIF(upper(trim(COALESCE(p_coupon_code, ''))), '');

  IF v_coupon_code IS NOT NULL THEN
    SELECT * INTO v_coupon
    FROM public.discount_coupons
    WHERE upper(trim(code)) = v_coupon_code
    FOR UPDATE;

    IF v_coupon.id IS NULL THEN
      RAISE EXCEPTION 'Invalid coupon code (%).', v_coupon_code;
    END IF;
    IF NOT v_coupon.is_active THEN
      RAISE EXCEPTION 'Coupon % is currently disabled by Admin.', v_coupon_code;
    END IF;
    IF v_coupon.valid_until IS NOT NULL AND v_coupon.valid_until < p_transaction_date THEN
      RAISE EXCEPTION 'Coupon % is expired for transaction date %.', v_coupon_code, p_transaction_date;
    END IF;
    IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count >= v_coupon.max_uses THEN
      RAISE EXCEPTION 'Coupon % has reached its maximum usage limit.', v_coupon_code;
    END IF;
    IF v_gross < v_coupon.min_bill_amount THEN
      RAISE EXCEPTION 'Minimum service amount for coupon % is ₹%.', v_coupon_code, trim(to_char(v_coupon.min_bill_amount, 'FM999999990.00'));
    END IF;

    IF v_coupon.discount_type = 'FIXED' THEN
      v_discount := round(v_coupon.discount_value, 2);
    ELSE
      v_discount := round(v_gross * v_coupon.discount_value / 100.0, 2);
      IF v_coupon.max_discount_amount IS NOT NULL THEN
        v_discount := LEAST(v_discount, round(v_coupon.max_discount_amount, 2));
      END IF;
    END IF;

    IF v_discount <= 0 OR v_discount >= v_gross THEN
      RAISE EXCEPTION 'Coupon discount must be greater than zero and less than service amount.';
    END IF;

    UPDATE public.discount_coupons
    SET used_count = used_count + 1
    WHERE id = v_coupon.id;
  ELSE
    IF round(COALESCE(p_discount_amount, 0), 2) > 0 THEN
      RAISE EXCEPTION 'Direct discount entry is disabled. Please apply an Admin-generated coupon code.';
    END IF;
    v_discount := 0;
  END IF;

  v_net_amount := round(v_gross - v_discount, 2);
  IF v_net_amount <= 0 THEN
    RAISE EXCEPTION 'Final payable amount must be greater than zero.';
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
    coupon_id,
    coupon_code,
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
    v_coupon.id,
    v_coupon.code,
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

REVOKE EXECUTE ON FUNCTION public.create_income_with_assignments(
  UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, DATE, TEXT, UUID, JSONB, TEXT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_income_with_assignments(
  UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, TEXT, DATE, TEXT, UUID, JSONB, TEXT
) TO authenticated;
