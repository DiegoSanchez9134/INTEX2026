-- Apply to a fresh environment after the original SRCA schema and seed.
-- This transaction includes the original team update, both 013 migrations
-- present in Archive(2), and the photo migrations through 015.
-- Runtime role grants and the uncommitted finance migration are separate.
BEGIN;
SET LOCAL search_path = public, pg_catalog;

LOCK TABLE public.user_account IN SHARE ROW EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.user_account
    GROUP BY lower(btrim(email)) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Account emails conflict after case folding or trimming. Resolve duplicates before continuing.';
  END IF;
END;
$$;
CREATE UNIQUE INDEX IF NOT EXISTS user_account_email_normalized_uq
  ON public.user_account (lower(btrim(email)));

ALTER TABLE public.user_account
  ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS inquiry_type text;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.inquiry
  ADD COLUMN IF NOT EXISTS resolution_type text;

ALTER TABLE public.inquiry
  DROP CONSTRAINT IF EXISTS inquiry_inquiry_status_check;
UPDATE public.inquiry SET inquiry_status = 'Unresolved' WHERE inquiry_status = 'New';
ALTER TABLE public.inquiry ALTER COLUMN inquiry_status SET DEFAULT 'Unresolved';
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_inquiry_status_check
  CHECK (inquiry_status IN ('Unresolved', 'Contacted', 'Closed', 'Converted'));

-- Records without a recorded outcome need follow-up and belong in Active.
UPDATE public.inquiry SET inquiry_status = 'Unresolved', resolution_type = NULL
WHERE inquiry_status = 'Converted' AND NULLIF(btrim(resolution_type), '') IS NULL;
ALTER TABLE public.inquiry DROP CONSTRAINT IF EXISTS inquiry_converted_outcome_check;
ALTER TABLE public.inquiry ADD CONSTRAINT inquiry_converted_outcome_check
  CHECK (inquiry_status <> 'Converted' OR NULLIF(btrim(resolution_type), '') IS NOT NULL);


-- Reporting, offline sync, and pre-review edits.
-- 007_field_reporting.sql
-- Details and private attachments for the standard field visit form.
CREATE TABLE IF NOT EXISTS field_report_detail (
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
CREATE TABLE IF NOT EXISTS field_report_attachment (
  attachment_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id integer NOT NULL REFERENCES field_report(report_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('photo', 'child_consent')),
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS field_report_attachment_report_idx ON field_report_attachment(report_id);

-- 008_field_report_attribution.sql
ALTER TABLE field_report_detail ADD COLUMN IF NOT EXISTS created_by_verified boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS field_report_edit (
  edit_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id integer NOT NULL REFERENCES field_report(report_id) ON DELETE CASCADE,
  edited_by integer REFERENCES user_account(user_id),
  actor_source text NOT NULL CHECK (actor_source IN ('verified', 'demo')),
  edited_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK ((actor_source = 'verified') = (edited_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS field_report_edit_report_idx ON field_report_edit(report_id, edited_at DESC);

-- 009_field_report_education.sql
ALTER TABLE public.field_report_detail
  ADD COLUMN IF NOT EXISTS students_assigned integer CHECK (students_assigned >= 0),
  ADD COLUMN IF NOT EXISTS students_attended integer CHECK (students_attended >= 0);
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.field_report_detail'::regclass
      AND conname = 'field_report_student_attendance_check'
  ) THEN
    ALTER TABLE public.field_report_detail ADD CONSTRAINT field_report_student_attendance_check
      CHECK (students_assigned IS NULL OR students_attended IS NULL OR students_attended <= students_assigned);
  END IF;
END;
$$;

-- 010_field_report_sync.sql
-- Durable idempotency receipts and private resumable upload parts.
CREATE TABLE IF NOT EXISTS field_sync_operation (
  operation_id uuid PRIMARY KEY,
  actor_id integer NOT NULL REFERENCES user_account(user_id),
  actor_source text NOT NULL CHECK (actor_source IN ('demo', 'verified')),
  manifest jsonb NOT NULL,
  manifest_hash text NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at timestamptz,
  CHECK ((completed AND result IS NOT NULL AND completed_at IS NOT NULL) OR (NOT completed AND result IS NULL AND completed_at IS NULL))
);
CREATE TABLE IF NOT EXISTS field_sync_chunk (
  operation_id uuid NOT NULL REFERENCES field_sync_operation(operation_id) ON DELETE CASCADE,
  file_index integer NOT NULL CHECK (file_index >= 0),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  chunk_hash text NOT NULL,
  content bytea NOT NULL,
  PRIMARY KEY (operation_id, file_index, chunk_index)
);

-- 011_field_report_revision.sql
ALTER TABLE public.field_report ADD COLUMN IF NOT EXISTS report_revision bigint NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION public.field_report_increment_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.report_revision := OLD.report_revision + 1;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS field_report_revision_trigger ON public.field_report;
CREATE TRIGGER field_report_revision_trigger BEFORE UPDATE ON public.field_report
FOR EACH ROW EXECUTE FUNCTION public.field_report_increment_revision();

-- 012_field_report_pending_edits.sql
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

-- 013_allow_planning_project_drafts.sql
-- Planning drafts need only a unique project name. Assign a pillar before launch.
ALTER TABLE public.project
  ALTER COLUMN pillar_id DROP NOT NULL;

-- 013_inquiry_screening.sql
-- One durable screening job/report per inquiry. Deleting an inquiry removes its report.
CREATE TABLE IF NOT EXISTS public.inquiry_screening (
  inquiry_id integer PRIMARY KEY REFERENCES public.inquiry(inquiry_id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'running', 'completed', 'unavailable')),
  risk text NOT NULL DEFAULT 'Unscreened' CHECK (risk IN ('Unscreened', 'Low Risk', 'Needs Review', 'High Risk')),
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  screened_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  spam_override boolean,
  override_reason text
);
CREATE INDEX IF NOT EXISTS inquiry_screening_queue_idx ON public.inquiry_screening (state, updated_at);

-- 014_field_photo_storage.sql
-- A report ID reserved here survives a failed finish transaction and keeps the
-- S3 key stable across retries. PostgreSQL identity sequences can have gaps.
ALTER TABLE public.field_sync_operation
  ADD COLUMN IF NOT EXISTS reserved_report_id integer;

-- Transactional outbox for objects removed from reports. A worker must check
-- for live references and delete objects only after the transaction commits.
CREATE TABLE IF NOT EXISTS public.field_photo_cleanup (
  storage_key text PRIMARY KEY,
  queued_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_attempted_at timestamptz
);
ALTER TABLE public.field_photo_cleanup ADD COLUMN IF NOT EXISTS last_attempted_at timestamptz;

-- 015: permit private photo pointers on Submitted reports awaiting review.
-- Apply after 014. Preserves the canonical answer guard and review history.
-- The trigger body is the exact version verified by the Aurora preflight.
SET LOCAL search_path = pg_catalog, public;

DO $photo_guard$
DECLARE
    guard_hash text;
BEGIN
    SELECT md5(btrim(regexp_replace(p.prosrc, '[[:space:]]+', ' ', 'g')))
      INTO guard_hash
      FROM pg_trigger AS t
      JOIN pg_proc AS p ON p.oid = t.tgfoid
     WHERE t.tgrelid = to_regclass('public.photo')
       AND p.oid = to_regprocedure('public.srca_guard_report_content()')
       AND NOT p.prosecdef AND NOT t.tgisinternal AND t.tgenabled IN ('O', 'A')
     LIMIT 1;

    IF guard_hash IS NULL OR guard_hash <> ALL (ARRAY[
             '90c2bf3330b4da0ec4ce2a4a7b2319f3',
             '39ada33e143b9acc9d730bdcc74007b2',
             '9c70a9482fb984dc856301a2fa86c8fd',
             '5dfb1b8307c1d2459c7432e49a3cc4a0'
       ]) THEN
        RAISE EXCEPTION 'The existing photo trigger differs from the reviewed SRCA versions. No changes applied.'
          USING HINT = 'Inspect public.srca_guard_report_content() before replacing it.';
    END IF;
END;
$photo_guard$;

CREATE OR REPLACE FUNCTION public.srca_guard_report_content() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE
    report_key bigint;
    owner_report public.field_report%ROWTYPE;
    report_ids bigint[];
BEGIN
    IF TG_OP = 'INSERT' THEN
        report_ids := ARRAY[NEW.report_id];
    ELSIF TG_OP = 'DELETE' THEN
        report_ids := ARRAY[OLD.report_id];
    ELSE
        report_ids := ARRAY[OLD.report_id, NEW.report_id];
    END IF;
    FOR report_key IN SELECT DISTINCT id FROM unnest(report_ids) AS r(id)
                      WHERE id IS NOT NULL ORDER BY id LOOP
        SELECT * INTO STRICT owner_report FROM field_report WHERE report_id = report_key FOR UPDATE;
        IF owner_report.report_status <> 'Draft' AND NOT (
            TG_TABLE_SCHEMA = 'public' AND TG_TABLE_NAME = 'photo'
            AND owner_report.report_status = 'Submitted'
        ) THEN
            RAISE EXCEPTION 'This report status does not allow changes to its photos or answers.';
        END IF;
        IF TG_TABLE_NAME = 'report_answer' AND TG_OP <> 'DELETE' AND report_key = NEW.report_id THEN
            IF NOT EXISTS (SELECT 1 FROM project_form_question WHERE form_question_id = NEW.form_question_id
                           AND form_version_id = owner_report.form_version_id) THEN
                RAISE EXCEPTION 'This question belongs to a different form version.';
            END IF;
        END IF;
    END LOOP;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;

COMMIT;
