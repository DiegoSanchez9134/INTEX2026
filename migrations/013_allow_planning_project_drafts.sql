-- Planning drafts need only a unique project name. Assign a pillar before launch.
ALTER TABLE public.project
  ALTER COLUMN pillar_id DROP NOT NULL;
