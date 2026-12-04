-- READ ONLY. Run as schema owner in srca before deployment. Missing objects,
-- false privileges, wrong columns, or unresolved duplicate emails block release.
SELECT current_database() AS database, current_user AS inspecting_as;
SELECT object_name, to_regclass('public.' || object_name) AS installed
FROM unnest(ARRAY['user_account','role','permission','role_permission','user_role',
 'account_password','auth_session','auth_login_limit','account_setup_token','access_request',
 'project','project_budget','project_milestone','donation_allocation','worker_project_assignment',
 'project_form_version','project_form_question','form_template','report_answer','field_report',
 'field_report_detail','field_report_attachment','field_report_expense','field_report_edit',
 'field_sync_operation','field_sync_chunk','review','photo','media_asset','field_photo_cleanup',
 'cms_page','cms_content_block','inquiry','inquiry_pillar','inquiry_support','inquiry_screening','audit_log']) AS object_name;
SELECT tablename, tableowner FROM pg_tables WHERE schemaname='public' AND
 tablename IN ('account_password','auth_session','auth_login_limit','account_setup_token');
SELECT lower(btrim(email)) AS normalized_email, count(*) FROM public.user_account
GROUP BY lower(btrim(email)) HAVING count(*) > 1;
SELECT table_name, column_name, data_type, is_identity FROM information_schema.columns
WHERE table_schema='public' AND (table_name IN ('account_password','account_setup_token','cms_page','cms_content_block')
 OR (table_name='media_asset' AND column_name IN ('media_id','file_url','storage_key'))
 OR (table_name='field_report' AND column_name IN ('report_revision','previous_report_id'))
 OR (table_name IN ('project_budget','user_role','inquiry_pillar') AND is_identity='YES'))
ORDER BY table_name, ordinal_position;
SELECT r.role_name, array_agg(p.permission_name ORDER BY p.permission_name) AS permissions
FROM public.role r JOIN public.role_permission rp USING(role_id) JOIN public.permission p USING(permission_id)
GROUP BY r.role_name ORDER BY r.role_name;
SELECT c.relname, x.privilege, has_table_privilege('srca_app',c.oid,x.privilege) AS allowed
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN (VALUES ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) x(privilege)
WHERE n.nspname='public' AND c.relkind='r' ORDER BY c.relname,x.privilege;
-- Column grants intentionally do not appear as table-wide INSERT/UPDATE above.
SELECT column_name, privilege_type FROM information_schema.column_privileges
WHERE grantee='srca_app' AND table_schema='public' AND table_name='account_password';
SELECT n.nspname, c.relname, has_sequence_privilege('srca_app',c.oid,'USAGE') AS allowed
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind='S' AND n.nspname='public';
SELECT tgname, pg_get_triggerdef(oid) FROM pg_trigger
WHERE NOT tgisinternal AND tgrelid IN ('public.field_report'::regclass,'public.field_report_detail'::regclass,
 'public.field_report_attachment'::regclass,'public.photo'::regclass,'public.field_report_expense'::regclass);
