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
