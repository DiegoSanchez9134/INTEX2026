-- Store local account password hashes separately from the user directory.
CREATE TABLE IF NOT EXISTS public.local_admin_credential (
  user_id integer PRIMARY KEY REFERENCES public.user_account(user_id) ON DELETE CASCADE,
  password_hash text NOT NULL
);
