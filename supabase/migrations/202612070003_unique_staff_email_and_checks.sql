-- ============================================================================
-- SalonFlow ERP — Migration 202612070003: Unique Team & Login Email Enforcement
-- ============================================================================
-- Prevents two team members or different roles (Admin / Receptionist / Stylist)
-- from sharing the same email address on staff_profiles or auth logins.
-- ============================================================================

-- 1. Normalize existing emails & safely clear duplicate unlinked emails first
UPDATE public.staff_profiles
SET email = NULLIF(lower(trim(email)), '')
WHERE email IS NOT NULL;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY lower(trim(email))
      ORDER BY (profile_id IS NOT NULL) DESC, created_at ASC, id ASC
    ) AS rn
  FROM public.staff_profiles
  WHERE email IS NOT NULL
    AND trim(email) <> ''
)
UPDATE public.staff_profiles sp
SET email = NULL
FROM ranked r
WHERE sp.id = r.id
  AND r.rn > 1
  AND sp.profile_id IS NULL;

-- Also clear unlinked staff_profiles.email if it already belongs to another auth profile
UPDATE public.staff_profiles sp
SET email = NULL
WHERE sp.profile_id IS NULL
  AND sp.email IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE lower(trim(p.email)) = lower(trim(sp.email))
  );

-- 2. Unique case-insensitive email index on staff_profiles
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_profiles_email
  ON public.staff_profiles (lower(trim(email)))
  WHERE email IS NOT NULL;

-- 3. Trigger enforcing email uniqueness across BOTH staff_profiles and profiles
CREATE OR REPLACE FUNCTION public.enforce_unique_staff_email()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_email TEXT;
BEGIN
  v_clean_email := NULLIF(lower(trim(COALESCE(NEW.email, ''))), '');
  NEW.email := v_clean_email;

  IF v_clean_email IS NULL THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_profiles sp
    WHERE sp.id <> NEW.id
      AND sp.email IS NOT NULL
      AND lower(trim(sp.email)) = v_clean_email
  ) THEN
    RAISE EXCEPTION 'This email address (%) is already assigned to another team member.', v_clean_email;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE (NEW.profile_id IS NULL OR p.id <> NEW.profile_id)
      AND lower(trim(p.email)) = v_clean_email
  ) THEN
    RAISE EXCEPTION 'This email address (%) is already registered to another user login.', v_clean_email;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_unique_staff_email ON public.staff_profiles;
CREATE TRIGGER trg_enforce_unique_staff_email
  BEFORE INSERT OR UPDATE OF email, profile_id ON public.staff_profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_unique_staff_email();

-- 4. Admin helper RPC to pre-check email availability cleanly from UI
CREATE OR REPLACE FUNCTION public.is_staff_email_available(
  p_email TEXT,
  p_exclude_staff_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean TEXT := NULLIF(lower(trim(COALESCE(p_email, ''))), '');
  v_linked_profile_id UUID;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admin privileges required.';
  END IF;

  IF v_clean IS NULL THEN
    RETURN true;
  END IF;

  IF p_exclude_staff_id IS NOT NULL THEN
    SELECT profile_id INTO v_linked_profile_id
    FROM public.staff_profiles
    WHERE id = p_exclude_staff_id;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_profiles sp
    WHERE (p_exclude_staff_id IS NULL OR sp.id <> p_exclude_staff_id)
      AND sp.email IS NOT NULL
      AND lower(trim(sp.email)) = v_clean
  ) THEN
    RETURN false;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE (v_linked_profile_id IS NULL OR p.id <> v_linked_profile_id)
      AND lower(trim(p.email)) = v_clean
  ) THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;
