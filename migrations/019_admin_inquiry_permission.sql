-- Grant inquiry management only to the existing administrative roles.
INSERT INTO public.permission (permission_name, description)
VALUES ('Manage inquiries', 'Manage and screen donor and partner inquiries')
ON CONFLICT (permission_name) DO NOTHING;
INSERT INTO public.role_permission (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM public.role r CROSS JOIN public.permission p
WHERE r.role_name IN ('Leadership / Administrator', 'Tech/Admin Staff', 'Board Member')
  AND p.permission_name = 'Manage inquiries'
ON CONFLICT (role_id, permission_id) DO NOTHING;
