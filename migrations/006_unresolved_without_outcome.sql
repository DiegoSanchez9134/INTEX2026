-- A converted inquiry requires an outcome; records without one need follow-up.
BEGIN;
UPDATE public.inquiry
SET inquiry_status = 'Unresolved', resolution_type = NULL
WHERE inquiry_status = 'Converted'
  AND NULLIF(btrim(resolution_type), '') IS NULL;
ALTER TABLE public.inquiry DROP CONSTRAINT IF EXISTS inquiry_converted_outcome_check;
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_converted_outcome_check
  CHECK (inquiry_status <> 'Converted' OR NULLIF(btrim(resolution_type), '') IS NOT NULL);
COMMIT;
