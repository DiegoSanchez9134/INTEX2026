-- Retain names and foreign-key references when an account is removed.
BEGIN;
ALTER TABLE public.user_account ADD COLUMN IF NOT EXISTS removed_at timestamptz;
COMMIT;
