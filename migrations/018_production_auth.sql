-- Apply as the schema owner. No local credentials are copied or accepted.
BEGIN;
ALTER TABLE public.user_account ADD COLUMN IF NOT EXISTS removed_at timestamptz;
-- Fail for ambiguous emails instead of selecting an arbitrary account.
CREATE UNIQUE INDEX IF NOT EXISTS user_account_normalized_auth_email_uq
  ON public.user_account (lower(btrim(email)));
CREATE TABLE IF NOT EXISTS public.account_password (
  user_id integer PRIMARY KEY REFERENCES public.user_account(user_id),
  password_hash text NOT NULL CHECK (password_hash ~ '^scrypt\$131072\$8\$1\$[a-f0-9]{32}\$[a-f0-9]{128}$'),
  credential_version integer NOT NULL DEFAULT 1 CHECK (credential_version > 0),
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS public.auth_session (
  sid text PRIMARY KEY,
  sess jsonb NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_session_expiry_idx ON public.auth_session (expires_at);
CREATE TABLE IF NOT EXISTS public.auth_login_limit (
  bucket text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);
INSERT INTO public.role (role_name, description) VALUES ('Report Reviewer', 'Review reports and private report photos') ON CONFLICT (role_name) DO NOTHING;
INSERT INTO public.role_permission (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM public.role r CROSS JOIN public.permission p
WHERE r.role_name = 'Report Reviewer' AND p.permission_name IN ('Access admin workspace', 'Review reports')
ON CONFLICT (role_id, permission_id) DO NOTHING;
COMMIT;
