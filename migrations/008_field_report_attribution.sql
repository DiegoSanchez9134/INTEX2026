-- Track whether report authors are verified and keep a history of report edits.
ALTER TABLE field_report_detail ADD COLUMN created_by_verified boolean NOT NULL DEFAULT false;
CREATE TABLE field_report_edit (
  edit_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id integer NOT NULL REFERENCES field_report(report_id) ON DELETE CASCADE,
  edited_by integer REFERENCES user_account(user_id),
  actor_source text NOT NULL CHECK (actor_source IN ('verified', 'demo')),
  edited_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((actor_source = 'verified') = (edited_by IS NOT NULL))
);
CREATE INDEX field_report_edit_report_idx ON field_report_edit(report_id, edited_at DESC);
