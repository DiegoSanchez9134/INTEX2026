CREATE TABLE form_template (
  form_template_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  form_name text NOT NULL, description text, created_by integer NOT NULL REFERENCES user_account(user_id)
);
CREATE TABLE project_form_version (form_version_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer NOT NULL REFERENCES project(project_id), version_number integer NOT NULL, version_status text NOT NULL, form_template_id integer REFERENCES form_template(form_template_id), published_at timestamptz, UNIQUE(form_version_id,project_id));
CREATE TABLE local_admin_credential (user_id integer PRIMARY KEY REFERENCES user_account(user_id), password_hash text NOT NULL);
CREATE TABLE field_report (report_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project_id integer NOT NULL REFERENCES project(project_id), user_id integer NOT NULL REFERENCES user_account(user_id), form_version_id integer NOT NULL, previous_report_id integer REFERENCES field_report(report_id), report_status text NOT NULL DEFAULT 'Draft', beneficiary_count integer, created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, submitted_at timestamptz, updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(form_version_id,project_id) REFERENCES project_form_version(form_version_id,project_id));
CREATE TABLE media_asset (media_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, file_name text NOT NULL, storage_key text NOT NULL, file_type text, uploaded_by integer NOT NULL REFERENCES user_account(user_id));
CREATE TABLE photo (photo_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, report_id integer NOT NULL REFERENCES field_report(report_id), media_id integer NOT NULL REFERENCES media_asset(media_id));
CREATE TABLE expense_receipt (media_id integer REFERENCES media_asset(media_id));
CREATE TABLE cms_content_block (media_id integer REFERENCES media_asset(media_id));
CREATE TABLE review (review_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, report_id integer NOT NULL REFERENCES field_report(report_id), reviewer_id integer REFERENCES user_account(user_id), review_status text NOT NULL, review_notes text, review_date timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP);

-- The production schema installs this trigger before the reporting migrations.
CREATE FUNCTION srca_guard_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    IF OLD.report_status IN ('Returned', 'Approved') THEN RAISE EXCEPTION 'Reviewed reports are historical. Revise a returned report in a new row.'; END IF;
    IF TG_OP = 'DELETE' THEN
      IF OLD.report_status <> 'Draft' THEN RAISE EXCEPTION 'Only drafts can be deleted.'; END IF;
      RETURN OLD;
    END IF;
    IF (NEW.project_id, NEW.form_version_id, NEW.user_id, NEW.previous_report_id) IS DISTINCT FROM (OLD.project_id, OLD.form_version_id, OLD.user_id, OLD.previous_report_id) THEN RAISE EXCEPTION 'A report keeps its original project, form, author, and revision link.'; END IF;
    IF OLD.report_status = 'Submitted' AND (NEW.report_status NOT IN ('Approved','Returned') OR (to_jsonb(NEW) - 'report_status' - 'updated_at') <> (to_jsonb(OLD) - 'report_status' - 'updated_at')) THEN RAISE EXCEPTION 'A submitted report can only be approved or returned.'; END IF;
    NEW.updated_at := CURRENT_TIMESTAMP;
  ELSE
    IF (SELECT version_status FROM project_form_version WHERE form_version_id = NEW.form_version_id FOR SHARE) <> 'Published' THEN RAISE EXCEPTION 'Start reports on published forms.'; END IF;
    IF NEW.previous_report_id IS NOT NULL AND (SELECT report_status FROM field_report WHERE report_id = NEW.previous_report_id) <> 'Returned' THEN RAISE EXCEPTION 'A revision must link to a returned report.'; END IF;
  END IF;
  IF NEW.report_status IN ('Approved','Returned') AND (TG_OP = 'INSERT' OR OLD.report_status <> 'Submitted') THEN RAISE EXCEPTION 'Submit a report before reviewing it.'; END IF;
  IF NEW.report_status IN ('Approved','Returned') AND NOT EXISTS (SELECT 1 FROM review WHERE report_id = NEW.report_id AND review_status = NEW.report_status) THEN RAISE EXCEPTION 'Insert a review to approve or return the report.'; END IF;
  IF NEW.report_status = 'Submitted' THEN NEW.submitted_at := coalesce(NEW.submitted_at, CURRENT_TIMESTAMP); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_report_history BEFORE INSERT OR UPDATE OR DELETE ON field_report FOR EACH ROW EXECUTE FUNCTION srca_guard_report();
