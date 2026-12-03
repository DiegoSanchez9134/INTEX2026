CREATE TABLE pillar (pillar_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, pillar_name text NOT NULL UNIQUE);
CREATE TABLE inquiry (
  inquiry_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  first_name text, last_name text, email text NOT NULL, phone text, organization_name text, role_or_position text,
  state_province text, country text, giving_range_min numeric CHECK(giving_range_min >= 0), giving_range_max numeric CHECK(giving_range_max >= 0),
  university text, program text, inquiry_message text, newsletter_opt_in boolean NOT NULL DEFAULT false,
  contact_consent boolean NOT NULL DEFAULT false, source_page text,
  inquiry_status text NOT NULL DEFAULT 'New' CHECK (inquiry_status IN ('New','Contacted','Closed','Converted')),
  submitted_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, reviewed_by integer, reviewed_at timestamptz,
  CHECK (giving_range_min <= giving_range_max)
);
CREATE TABLE inquiry_pillar (inquiry_pillar_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, inquiry_id integer NOT NULL REFERENCES inquiry(inquiry_id), pillar_id integer NOT NULL REFERENCES pillar(pillar_id), UNIQUE (inquiry_id,pillar_id));
CREATE TABLE inquiry_support (inquiry_support_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, inquiry_id integer NOT NULL REFERENCES inquiry(inquiry_id), support_type text NOT NULL, support_description text);
CREATE TABLE audit_log (audit_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, user_id integer, action_type text NOT NULL, entity_name text NOT NULL, record_id integer, action_date timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, change_summary text);

-- The combined team migration also adds reporting tables and a revision trigger.
CREATE TABLE field_report (report_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY);
