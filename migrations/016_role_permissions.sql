-- Account roles for the local workspace. Apply after the base schema.
INSERT INTO role (role_name, description) VALUES
  ('Tech/Admin Staff', 'Technical staff'),
  ('Board Member', 'Board member'),
  ('Worker', 'Field staff'),
  ('Partner', 'Read-only partner'),
  ('Donor', 'Read-only donor')
ON CONFLICT (role_name) DO NOTHING;

INSERT INTO permission (permission_name, description) VALUES
  ('Access admin workspace', 'Access the staff workspace'),
  ('Manage access', 'Manage accounts and roles'),
  ('Manage assignments', 'Assign users to projects'),
  ('Review reports', 'Review submitted field reports'),
  ('Submit field reports', 'Submit reports in the field app'),
  ('Edit own drafts', 'Edit the account’s own report drafts'),
  ('View assigned projects', 'View assigned project progress')
ON CONFLICT (permission_name) DO NOTHING;

-- Replace legacy grants on these roles so Partner and Donor cannot retain
-- older elevated permissions from a previous seed.
DELETE FROM role_permission WHERE permission_id IN (
  SELECT permission_id FROM permission WHERE permission_name IN
    ('Access admin workspace', 'Manage access', 'Manage assignments', 'Review reports', 'Submit field reports', 'Edit own drafts', 'View assigned projects')
) AND role_id IN (
  SELECT role_id FROM role WHERE role_name IN
    ('Tech/Admin Staff', 'Leadership / Administrator', 'Board Member', 'Worker', 'Partner', 'Donor')
);

INSERT INTO role_permission (role_id, permission_id)
SELECT r.role_id, p.permission_id FROM role r CROSS JOIN permission p
WHERE (r.role_name IN ('Tech/Admin Staff', 'Leadership / Administrator') AND p.permission_name IN
  ('Access admin workspace', 'Manage access', 'Manage assignments', 'Review reports', 'Submit field reports', 'Edit own drafts', 'View assigned projects'))
 OR (r.role_name = 'Board Member' AND p.permission_name IN
  ('Access admin workspace', 'Manage access', 'Manage assignments', 'Review reports', 'Submit field reports', 'Edit own drafts', 'View assigned projects'))
 OR (r.role_name = 'Worker' AND p.permission_name IN ('Submit field reports', 'Edit own drafts', 'View assigned projects'))
 OR (r.role_name IN ('Partner', 'Donor') AND p.permission_name = 'View assigned projects')
ON CONFLICT (role_id, permission_id) DO NOTHING;
