-- Run after the original SRCA schema and seed have been installed.
-- All changes are transactional; the script can be rerun.
BEGIN;

LOCK TABLE public.user_account IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_account
    GROUP BY lower(btrim(email)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Account emails conflict after case folding or trimming. Resolve duplicates before continuing.';
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS user_account_email_normalized_uq
  ON public.user_account (lower(btrim(email)));

ALTER TABLE public.user_account
  ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS inquiry_type text;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS resolution_type text;

ALTER TABLE public.inquiry
  DROP CONSTRAINT IF EXISTS inquiry_inquiry_status_check;
UPDATE public.inquiry SET inquiry_status = 'Unresolved' WHERE inquiry_status = 'New';
ALTER TABLE public.inquiry ALTER COLUMN inquiry_status SET DEFAULT 'Unresolved';
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_inquiry_status_check
  CHECK (inquiry_status IN ('Unresolved', 'Contacted', 'Closed', 'Converted'));

-- Records without a recorded outcome need follow-up and belong in Active.
UPDATE public.inquiry SET inquiry_status = 'Unresolved', resolution_type = NULL
WHERE inquiry_status = 'Converted' AND NULLIF(btrim(resolution_type), '') IS NULL;
ALTER TABLE public.inquiry DROP CONSTRAINT IF EXISTS inquiry_converted_outcome_check;
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_converted_outcome_check
  CHECK (inquiry_status <> 'Converted' OR NULLIF(btrim(resolution_type), '') IS NOT NULL);

COMMIT;
