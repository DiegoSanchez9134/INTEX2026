-- Requests are separate from manager-created invitations, even though an
-- invited account temporarily holds the applicant's password hash.
CREATE TABLE IF NOT EXISTS public.access_request (
  user_id integer PRIMARY KEY REFERENCES public.user_account(user_id) ON DELETE CASCADE,
  requested_role text,
  requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Existing requests predate the requested-role question. Do not classify
-- manager-created invitations that already have an assigned role as requests.
INSERT INTO public.access_request (user_id, requested_at)
SELECT u.user_id, u.created_at FROM public.user_account u
JOIN public.local_admin_credential c ON c.user_id = u.user_id
WHERE u.account_status = 'Invited' AND u.removed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM public.user_role ur WHERE ur.user_id = u.user_id)
ON CONFLICT (user_id) DO NOTHING;
