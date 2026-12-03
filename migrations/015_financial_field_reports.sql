-- Itemized field expenses are kept with their report and contribute to the
-- project spend only while the report is approved.
ALTER TABLE field_report_detail ADD COLUMN report_type text NOT NULL DEFAULT 'general'
  CHECK (report_type IN ('general', 'financial'));
ALTER TABLE field_report_detail ADD COLUMN expense_currency text
  CHECK (expense_currency IS NULL OR expense_currency ~ '^[A-Z]{3}$');
CREATE TABLE field_report_expense (
  expense_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id integer NOT NULL REFERENCES field_report(report_id) ON DELETE CASCADE,
  item_name text NOT NULL CHECK (length(trim(item_name)) BETWEEN 1 AND 120),
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  position integer NOT NULL CHECK (position >= 0),
  UNIQUE (report_id, position)
);
CREATE INDEX field_report_expense_report_idx ON field_report_expense(report_id);
