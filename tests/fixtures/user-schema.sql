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
CREATE TABLE pillar (pillar_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, pillar_name text NOT NULL UNIQUE);
CREATE TABLE project (
  project_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pillar_id integer NOT NULL REFERENCES pillar(pillar_id), project_name text NOT NULL,
  city_or_village text, specific_location text, region_or_island text, country text,
  description text, target_beneficiaries integer,
  project_status text NOT NULL DEFAULT 'Planned', created_by integer NOT NULL REFERENCES user_account(user_id)
);
CREATE TABLE worker_project_assignment (
  assignment_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES user_account(user_id),
  project_id integer NOT NULL REFERENCES project(project_id), assignment_role text,
  assigned_date date NOT NULL DEFAULT CURRENT_DATE, end_date date,
  assignment_status text NOT NULL DEFAULT 'Active' CHECK (assignment_status IN ('Active', 'Inactive')),
  CHECK (end_date >= assigned_date)
);
CREATE UNIQUE INDEX worker_project_active_uq ON worker_project_assignment (user_id, project_id) WHERE assignment_status = 'Active';

CREATE TABLE account_invitation (
  invitation_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES user_account(user_id),
  invited_by integer NOT NULL REFERENCES user_account(user_id), token_hash text NOT NULL,
  invitation_status text NOT NULL DEFAULT 'Pending', sent_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamptz NOT NULL, accepted_at timestamptz
);
CREATE TABLE organization_user (
  organization_user_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES user_account(user_id),
  membership_status text NOT NULL DEFAULT 'Active', start_date date, end_date date,
  CHECK (end_date >= start_date)
);
