-- 015: permit private photo pointers on Submitted reports awaiting review.
-- Apply after 014. Preserves the canonical answer guard and review history.
-- The trigger body is the exact version verified by the Aurora preflight.
BEGIN;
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
