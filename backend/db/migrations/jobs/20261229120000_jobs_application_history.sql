DO $$
BEGIN
    FOR attempt IN 1..10 LOOP
        BEGIN
            SET LOCAL lock_timeout = '500ms';
            LOCK TABLE jobs.jobtrace_applications IN ACCESS EXCLUSIVE MODE;
            EXIT;
        EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
            IF attempt = 10 THEN RAISE; END IF;
            PERFORM pg_sleep(0.2);
        END;
    END LOOP;
END $$;

ALTER TABLE jobs.jobtrace_applications
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS history_reviewed_at timestamptz;

CREATE OR REPLACE FUNCTION jobs.application_history_reason(a jobs.jobtrace_applications)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN a.archived_at IS NOT NULL THEN 'archived'
        WHEN a.status IN ('rejected', 'withdrawn', 'no_response') THEN 'closed'
        WHEN a.status IN ('saved', 'in_progress', 'applied')
            AND greatest(a.history_reviewed_at, a.applied_at,
                coalesce(a.pipeline_activity_at, a.created_at)) <= now() - interval '60 days'
            AND a.next_follow_up_at IS NULL
            AND NOT EXISTS (
                SELECT 1 FROM jobs.jobtrace_application_events e
                WHERE e.profile_id = a.profile_id AND e.application_id = a.id
                  AND e.kind = 'reminder' AND e.completed_at IS NULL
            )
            AND NOT EXISTS (
                SELECT 1 FROM jobs.jobtrace_interview_events i
                WHERE i.profile_id = a.profile_id AND i.application_id = a.id
                  AND i.status IN ('action_required', 'scheduled')
            )
            AND NOT EXISTS (
                SELECT 1 FROM jobs.jobtrace_ai_apply_runs r
                WHERE r.profile_id = a.profile_id AND r.application_id = a.id
                  AND r.status IN ('queued', 'running', 'needs_user')
            )
        THEN 'old'
        ELSE ''
    END
$$;

CREATE OR REPLACE FUNCTION jobs.restore_application_on_activity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.pipeline_activity_at > OLD.pipeline_activity_at THEN
        NEW.archived_at := NULL;
    END IF;
    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS restore_application_on_activity ON jobs.jobtrace_applications;
CREATE TRIGGER restore_application_on_activity
    BEFORE UPDATE ON jobs.jobtrace_applications
    FOR EACH ROW WHEN (OLD.archived_at IS NOT NULL)
    EXECUTE FUNCTION jobs.restore_application_on_activity();
