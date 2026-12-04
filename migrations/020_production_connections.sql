-- Apply as schema owner after 018 and 019. Does not change existing Board grants.
BEGIN;
CREATE TABLE IF NOT EXISTS public.access_request (
 user_id integer PRIMARY KEY REFERENCES public.user_account(user_id) ON DELETE CASCADE,
 requested_role text, requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE public.account_setup_token (
 token_hash text PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
 user_id integer NOT NULL REFERENCES public.user_account(user_id),
 email text NOT NULL, created_by integer NOT NULL REFERENCES public.user_account(user_id),
 expires_at timestamptz NOT NULL, used_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX account_setup_user_idx ON public.account_setup_token(user_id);
INSERT INTO public.permission (permission_name, description) VALUES
 ('Manage projects', 'Create, edit, launch and remove eligible projects'),
 ('Publish website content', 'Publish public website text and images')
ON CONFLICT (permission_name) DO NOTHING;
INSERT INTO public.role_permission(role_id, permission_id)
SELECT r.role_id, p.permission_id FROM public.role r CROSS JOIN public.permission p
WHERE r.role_name IN ('Tech/Admin Staff', 'Leadership / Administrator')
AND p.permission_name IN ('Manage projects', 'Publish website content')
ON CONFLICT (role_id, permission_id) DO NOTHING;
COMMIT;
