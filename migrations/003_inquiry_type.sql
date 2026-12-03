-- Preserve the inquiry category selected on the Get Involved form.
BEGIN;
ALTER TABLE public.inquiry ADD COLUMN IF NOT EXISTS inquiry_type text;
COMMIT;
