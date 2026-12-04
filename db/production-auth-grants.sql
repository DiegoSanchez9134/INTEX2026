-- Run as the schema owner in srca after migrations/018_production_auth.sql.
-- The runtime role cannot create credentials, provision roles, or change hashes.
GRANT CONNECT ON DATABASE srca TO srca_app;
GRANT USAGE ON SCHEMA public TO srca_app;
REVOKE ALL ON public.account_password FROM PUBLIC, srca_app;
GRANT SELECT ON public.account_password TO srca_app;
REVOKE ALL ON public.auth_session, public.auth_login_limit FROM PUBLIC, srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_session, public.auth_login_limit TO srca_app;
GRANT SELECT ON public.user_account, public.user_role, public.role, public.role_permission, public.permission TO srca_app;
-- All three new tables use existing user IDs or text keys; no new sequences.
