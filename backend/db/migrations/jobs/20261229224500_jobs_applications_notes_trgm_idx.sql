-- Add trigram GIN index for application notes ILIKE search in jobs/search.go.

CREATE INDEX IF NOT EXISTS jobtrace_applications_notes_trgm_idx
  ON jobs.jobtrace_applications USING gin (notes public.gin_trgm_ops)
  WHERE notes IS NOT NULL;
