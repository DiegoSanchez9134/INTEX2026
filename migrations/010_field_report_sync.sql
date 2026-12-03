-- Durable idempotency receipts and private resumable upload parts.
CREATE TABLE field_sync_operation (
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
CREATE TABLE field_sync_chunk (
  operation_id uuid NOT NULL REFERENCES field_sync_operation(operation_id) ON DELETE CASCADE,
  file_index integer NOT NULL CHECK (file_index >= 0),
  chunk_index integer NOT NULL CHECK (chunk_index >= 0),
  chunk_hash text NOT NULL,
  content bytea NOT NULL,
  PRIMARY KEY (operation_id, file_index, chunk_index)
);
