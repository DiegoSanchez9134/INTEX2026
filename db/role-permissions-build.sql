-- SRCA application roles and permissions (PostgreSQL).
-- Run as schema owner after public.user_account exists. Existing tables are not
-- modified by CREATE TABLE IF NOT EXISTS; verify their schema before running.
-- Additive: preserves existing users, assignments, and other permission links.
BEGIN;

CREATE TABLE IF NOT EXISTS public.role (
  role_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_name text NOT NULL UNIQUE,
  description text
);
CREATE TABLE IF NOT EXISTS public.permission (
  permission_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  permission_name text NOT NULL UNIQUE,
  description text
);
CREATE TABLE IF NOT EXISTS public.role_permission (
  role_permission_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_id integer NOT NULL REFERENCES public.role(role_id),
  permission_id integer NOT NULL REFERENCES public.permission(permission_id),
  UNIQUE (role_id, permission_id)
);
CREATE TABLE IF NOT EXISTS public.user_role (
  user_role_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.user_account(user_id),
  role_id integer NOT NULL REFERENCES public.role(role_id),
  assigned_by integer NOT NULL REFERENCES public.user_account(user_id),
  assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, role_id)
);

INSERT INTO public.role (role_name, description) VALUES
  ('Leadership / Administrator', 'Organization administrator'),
  ('Tech/Admin Staff', 'Technical and administrative staff'),
  ('Board Member', 'Board member'),
  ('Worker', 'Field staff'),
  ('Partner', 'Read-only partner'),
  ('Donor', 'Read-only donor'),
  ('Report Reviewer', 'Review submitted reports')
ON CONFLICT (role_name) DO NOTHING;

INSERT INTO public.permission (permission_name, description) VALUES
  ('Access admin workspace', 'Access the staff workspace'),
  ('Manage access', 'Manage accounts and roles'),
  ('Manage assignments', 'Assign users to projects'),
  ('Review reports', 'Review submitted field reports'),
  ('Submit field reports', 'Submit reports in the field app'),
  ('Edit own drafts', 'Edit the account’s own report drafts'),
  ('View assigned projects', 'View assigned project progress'),
  ('Manage inquiries', 'Manage and screen donor and partner inquiries')
ON CONFLICT (permission_name) DO NOTHING;

WITH desired (role_name, permission_name) AS (
  SELECT role_name, permission_name
  FROM (VALUES ('Leadership / Administrator'), ('Tech/Admin Staff'), ('Board Member')) AS admins(role_name)
  CROSS JOIN (VALUES
    ('Access admin workspace'), ('Manage access'), ('Manage assignments'),
    ('Review reports'), ('Submit field reports'), ('Edit own drafts'),
    ('View assigned projects'), ('Manage inquiries')
  ) AS permissions(permission_name)
  UNION ALL
  SELECT * FROM (VALUES
    ('Worker', 'Submit field reports'),
    ('Worker', 'Edit own drafts'),
    ('Worker', 'View assigned projects'),
    ('Partner', 'View assigned projects'),
    ('Donor', 'View assigned projects'),
    ('Report Reviewer', 'Access admin workspace'),
    ('Report Reviewer', 'Review reports')
  ) AS other_links(role_name, permission_name)
)
INSERT INTO public.role_permission (role_id, permission_id)
SELECT r.role_id, p.permission_id
FROM desired d
JOIN public.role r ON r.role_name = d.role_name
JOIN public.permission p ON p.permission_name = d.permission_name
ON CONFLICT (role_id, permission_id) DO NOTHING;

COMMIT;

-- Inspect all effective role-to-permission links, including pre-existing ones.
SELECT r.role_name, p.permission_name
FROM public.role r
JOIN public.role_permission rp ON rp.role_id = r.role_id
JOIN public.permission p ON p.permission_id = rp.permission_id
ORDER BY r.role_name, p.permission_name;
