-- Disposable integration-test subset of the supplied SRCA schema.
CREATE TABLE user_account (
  user_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  first_name text, last_name text, email text NOT NULL UNIQUE, auth_identifier text UNIQUE,
  account_status text NOT NULL DEFAULT 'Invited' CHECK (account_status IN ('Invited', 'Active', 'Suspended', 'Deactivated')),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, last_login_at timestamptz
);
CREATE TABLE role (role_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, role_name text NOT NULL UNIQUE, description text);
CREATE TABLE permission (permission_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, permission_name text NOT NULL UNIQUE, description text);
CREATE TABLE role_permission (
  role_permission_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  role_id integer NOT NULL REFERENCES role(role_id), permission_id integer NOT NULL REFERENCES permission(permission_id),
  UNIQUE (role_id, permission_id)
);
CREATE TABLE user_role (
  user_role_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES user_account(user_id), role_id integer NOT NULL REFERENCES role(role_id),
  assigned_by integer NOT NULL REFERENCES user_account(user_id), assigned_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (user_id, role_id)
);
CREATE TABLE audit_log (
  audit_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id integer REFERENCES user_account(user_id),
  action_type text NOT NULL, entity_name text NOT NULL, record_id integer,
  action_date timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, change_summary text
);
