-- Run as object owner in srca AFTER production-auth-grants.sql,
-- production-workspace-grants.sql, and migrations 020/021. No ownership changes.
-- Approved credential writers: initial setup and current-password profile edits.
GRANT INSERT (user_id, password_hash), UPDATE (password_hash, credential_version, updated_at)
 ON public.account_password TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.account_setup_token TO srca_app;
GRANT SELECT, DELETE ON public.access_request TO srca_app;
GRANT INSERT (user_id, requested_role) ON public.access_request TO srca_app;
-- SELECT FOR UPDATE takes a row lock during approval/rejection.
GRANT UPDATE (requested_role) ON public.access_request TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project, public.project_budget TO srca_app;
GRANT DELETE ON public.worker_project_assignment TO srca_app;
GRANT SELECT, DELETE ON public.project_milestone TO srca_app;
GRANT SELECT ON public.donation_allocation TO srca_app;
GRANT SELECT, DELETE ON public.project_form_question TO srca_app;
GRANT DELETE ON public.project_form_version TO srca_app;
GRANT SELECT, INSERT, UPDATE ON public.cms_page, public.cms_content_block TO srca_app;
GRANT DELETE ON public.media_asset TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.field_sync_operation, public.field_sync_chunk TO srca_app;
-- Include every identity sequence used by these newly enabled inserts.
DO $$
DECLARE item record; seq text;
BEGIN
 FOR item IN SELECT table_name AS tab, column_name AS col FROM information_schema.columns
 WHERE table_schema='public' AND table_name IN
  ('project','project_budget','cms_page','cms_content_block','user_role','inquiry_pillar')
 AND (is_identity='YES' OR column_default LIKE 'nextval(%') LOOP
  seq := pg_get_serial_sequence('public.' || item.tab, item.col);
  IF seq IS NOT NULL THEN EXECUTE format('GRANT USAGE ON SEQUENCE %s TO srca_app', seq); END IF;
 END LOOP;
END $$;
