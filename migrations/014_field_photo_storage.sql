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
