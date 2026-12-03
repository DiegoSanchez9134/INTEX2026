-- Record the actual outcome separately from the submitter's inquiry type.
BEGIN;
ALTER TABLE public.inquiry ADD COLUMN IF NOT EXISTS resolution_type text;
COMMIT;
