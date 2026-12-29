ALTER TABLE jobs.jobtrace_ai_apply_runs
    ADD COLUMN IF NOT EXISTS resume_snapshot jsonb;
