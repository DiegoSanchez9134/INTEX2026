-- Apply to the SRCA PostgreSQL schema before enabling production user management.
-- This intentionally fails if existing account emails collide after trimming and
-- case folding; resolve those records before rerunning. No rows are modified.
BEGIN;
LOCK TABLE public.user_account IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_account
    GROUP BY lower(btrim(email)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Account emails conflict after case folding or trimming; resolve duplicate user_account.email values before applying this migration.';
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS user_account_email_normalized_uq
  ON public.user_account (lower(btrim(email)));
COMMIT;
