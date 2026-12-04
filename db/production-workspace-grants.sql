-- Apply as the object owner after all migrations. Review existing grants separately:
-- GRANT is additive and this script does not remove unrelated prior privileges.
-- Authentication and session storage (database CONNECT/USAGE in production-auth-grants.sql).
GRANT SELECT ON public.account_password, public.user_account, public.user_role, public.role, public.role_permission, public.permission TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_session, public.auth_login_limit TO srca_app;
-- Project list, statistics, and published website content.
GRANT SELECT ON public.project, public.pillar, public.project_budget, public.expense,
 public.worker_project_assignment, public.field_report, public.field_report_detail,
 public.field_report_expense, public.cms_page, public.cms_content_block, public.media_asset TO srca_app;
-- User management and assignment changes. Credentials remain read-only.
GRANT INSERT, UPDATE ON public.user_account TO srca_app;
GRANT INSERT, DELETE ON public.user_role TO srca_app;
GRANT INSERT, UPDATE ON public.worker_project_assignment TO srca_app;
GRANT SELECT ON public.access_request, public.organization_user, public.account_invitation TO srca_app;
GRANT UPDATE ON public.organization_user, public.account_invitation TO srca_app;
-- Inquiry submissions, management and screening queue.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.inquiry, public.inquiry_pillar, public.inquiry_support TO srca_app;
GRANT SELECT, INSERT, UPDATE ON public.inquiry_screening TO srca_app;
GRANT INSERT ON public.audit_log TO srca_app;
-- Field reports and review workflow.
GRANT SELECT ON public.project_form_version, public.project_form_question, public.question_library,
 public.report_answer, public.field_report_attachment, public.field_report_edit, public.review, public.photo TO srca_app;
-- The first report on a project can create its default form. The report trigger
-- locks the published version FOR SHARE, which requires an UPDATE privilege.
GRANT SELECT (form_template_id), INSERT ON public.form_template TO srca_app;
GRANT INSERT, UPDATE (published_at) ON public.project_form_version TO srca_app;
GRANT INSERT, UPDATE, DELETE ON public.field_report, public.field_report_detail TO srca_app;
GRANT INSERT, DELETE ON public.field_report_expense, public.field_report_attachment TO srca_app;
GRANT INSERT ON public.field_report_edit, public.review, public.media_asset TO srca_app;
GRANT INSERT, DELETE ON public.photo TO srca_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.field_photo_cleanup TO srca_app;
-- Sequence names are resolved from their owning columns instead of assumed.
DO $$
DECLARE item record; seq text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
   ('user_account','user_id'), ('worker_project_assignment','assignment_id'),
   ('inquiry','inquiry_id'), ('inquiry_support','inquiry_support_id'), ('audit_log','audit_id'),
   ('form_template','form_template_id'), ('project_form_version','form_version_id'),
   ('field_report','report_id'), ('field_report_expense','expense_id'),
   ('field_report_attachment','attachment_id'), ('field_report_edit','edit_id'), ('review','review_id'),
   ('media_asset','media_id'), ('photo','photo_id')
 ) AS columns_to_use(tab, col) LOOP
   IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.tab AND column_name = item.col) THEN CONTINUE; END IF;
   seq := pg_get_serial_sequence('public.' || item.tab, item.col);
   IF seq IS NOT NULL THEN EXECUTE format('GRANT USAGE ON SEQUENCE %s TO srca_app', seq); END IF;
 END LOOP;
END $$;
