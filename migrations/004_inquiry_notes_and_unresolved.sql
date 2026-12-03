-- Add staff notes and rename the initial inquiry status while preserving records.
BEGIN;
ALTER TABLE public.inquiry ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.inquiry DROP CONSTRAINT IF EXISTS inquiry_inquiry_status_check;
UPDATE public.inquiry SET inquiry_status = 'Unresolved' WHERE inquiry_status = 'New';
ALTER TABLE public.inquiry ALTER COLUMN inquiry_status SET DEFAULT 'Unresolved';
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_inquiry_status_check
  CHECK (inquiry_status IN ('Unresolved', 'Contacted', 'Closed', 'Converted'));
COMMIT;
