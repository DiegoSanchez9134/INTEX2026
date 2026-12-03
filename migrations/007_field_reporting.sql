-- Details and private attachments for the standard field visit form.
CREATE TABLE field_report_detail (
  report_id integer PRIMARY KEY REFERENCES field_report(report_id) ON DELETE CASCADE,
  visit_date date NOT NULL,
  note text NOT NULL CHECK (length(note) <= 2000),
  employee_count integer CHECK (employee_count >= 0),
  hours_worked numeric(12,2) CHECK (hours_worked >= 0),
  monthly_revenue numeric(14,2) CHECK (monthly_revenue >= 0),
  revenue_currency text NOT NULL DEFAULT 'SBD',
  latitude numeric(9,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  child_consent_obtained boolean NOT NULL DEFAULT false,
  CHECK ((latitude IS NULL) = (longitude IS NULL))
);
CREATE TABLE field_report_attachment (
  attachment_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id integer NOT NULL REFERENCES field_report(report_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo', 'child_consent')),
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX field_report_attachment_report_idx ON field_report_attachment(report_id);
