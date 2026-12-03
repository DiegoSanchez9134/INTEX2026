-- Monotonic database revision for conflict checks, including rapid updates.
ALTER TABLE field_report ADD COLUMN report_revision bigint NOT NULL DEFAULT 0;
CREATE FUNCTION field_report_increment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.report_revision := OLD.report_revision + 1;
  RETURN NEW;
END;
$$;
CREATE TRIGGER field_report_revision_trigger BEFORE UPDATE ON field_report
FOR EACH ROW EXECUTE FUNCTION field_report_increment_revision();
