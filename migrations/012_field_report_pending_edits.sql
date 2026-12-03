-- Field staff may revise or delete an unreviewed submission. Reviewed reports
-- remain historical, and changing a report's identity is still forbidden.
CREATE OR REPLACE FUNCTION public.srca_guard_report()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.report_status IN ('Returned', 'Approved') THEN
      RAISE EXCEPTION 'Reviewed reports are historical. Revise a returned report in a new row.';
    END IF;
    IF TG_OP = 'DELETE' THEN
      IF OLD.report_status NOT IN ('Draft', 'Submitted') THEN RAISE EXCEPTION 'Only drafts and unreviewed submissions can be deleted.'; END IF;
      RETURN OLD;
    END IF;
    IF (NEW.project_id, NEW.form_version_id, NEW.user_id, NEW.previous_report_id)
       IS DISTINCT FROM (OLD.project_id, OLD.form_version_id, OLD.user_id, OLD.previous_report_id) THEN
      RAISE EXCEPTION 'A report keeps its original project, form, author, and revision link.';
    END IF;
    IF OLD.report_status = 'Submitted' THEN
      IF NEW.report_status = 'Submitted' THEN
        IF (to_jsonb(NEW) - 'beneficiary_count' - 'submitted_at' - 'updated_at' - 'report_revision') <>
           (to_jsonb(OLD) - 'beneficiary_count' - 'submitted_at' - 'updated_at' - 'report_revision') THEN
          RAISE EXCEPTION 'Only report values may be edited before review.';
        END IF;
      ELSIF NEW.report_status NOT IN ('Approved', 'Returned') OR
        (to_jsonb(NEW) - 'report_status' - 'updated_at' - 'report_revision') <>
        (to_jsonb(OLD) - 'report_status' - 'updated_at' - 'report_revision') THEN
        RAISE EXCEPTION 'Review must not change report values.';
      END IF;
    END IF;
    NEW.updated_at := CURRENT_TIMESTAMP;
  ELSE
    IF (SELECT version_status FROM project_form_version WHERE form_version_id = NEW.form_version_id FOR SHARE) <> 'Published' THEN
      RAISE EXCEPTION 'Start reports on published forms.';
    END IF;
    IF NEW.previous_report_id IS NOT NULL AND
       (SELECT report_status FROM field_report WHERE report_id = NEW.previous_report_id) <> 'Returned' THEN
      RAISE EXCEPTION 'A revision must link to a returned report.';
    END IF;
  END IF;
  IF NEW.report_status IN ('Approved', 'Returned') AND (TG_OP = 'INSERT' OR OLD.report_status <> 'Submitted') THEN
    RAISE EXCEPTION 'Submit a report before reviewing it.';
  END IF;
  IF NEW.report_status IN ('Approved', 'Returned') AND NOT EXISTS (
    SELECT 1 FROM review WHERE report_id = NEW.report_id AND review_status = NEW.report_status
  ) THEN
    RAISE EXCEPTION 'Insert a review to approve or return the report.';
  END IF;
  IF NEW.report_status = 'Submitted' THEN NEW.submitted_at := coalesce(NEW.submitted_at, CURRENT_TIMESTAMP); END IF;
  RETURN NEW;
END;
$$;
