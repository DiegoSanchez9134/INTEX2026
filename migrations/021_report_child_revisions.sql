-- Child writes must participate in the parent's optimistic concurrency version.
-- Existing srca_guard_report continues to reject writes on reviewed history.
BEGIN;
CREATE FUNCTION public.srca_touch_report_child() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN
 IF TG_OP = 'UPDATE' AND NEW.report_id IS DISTINCT FROM OLD.report_id THEN
   RAISE EXCEPTION 'A report detail or attachment cannot change its parent.';
 END IF;
 UPDATE public.field_report SET updated_at = clock_timestamp()
 WHERE report_id = CASE WHEN TG_OP = 'DELETE' THEN OLD.report_id ELSE NEW.report_id END;
 IF TG_OP = 'DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF;
END;
$$;
CREATE TRIGGER detail_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.field_report_detail
 FOR EACH ROW EXECUTE FUNCTION public.srca_touch_report_child();
CREATE TRIGGER attachment_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.field_report_attachment
 FOR EACH ROW EXECUTE FUNCTION public.srca_touch_report_child();
CREATE TRIGGER photo_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.photo
 FOR EACH ROW EXECUTE FUNCTION public.srca_touch_report_child();
CREATE TRIGGER expense_parent_revision AFTER INSERT OR UPDATE OR DELETE ON public.field_report_expense
 FOR EACH ROW EXECUTE FUNCTION public.srca_touch_report_child();
COMMIT;
