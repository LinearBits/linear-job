-- Terminal outcomes cancel pending commitments without deleting their history.
CREATE OR REPLACE FUNCTION jobs.close_application_followups() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status NOT IN ('accepted', 'withdrawn', 'rejected', 'no_response') THEN
        RETURN NEW;
    END IF;
    NEW.next_follow_up_at := NULL;
    NEW.snoozed_until := NULL;
    NEW.next_action := '';
    IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
        UPDATE jobs.jobtrace_application_events
           SET completed_at = now()
         WHERE application_id = NEW.id AND profile_id = NEW.profile_id
           AND kind = 'reminder' AND completed_at IS NULL;
        UPDATE jobs.jobtrace_interview_events
           SET status = 'dismissed', updated_at = now()
         WHERE application_id = NEW.id AND profile_id = NEW.profile_id
           AND status IN ('scheduled', 'action_required');
        UPDATE jobs.jobtrace_contact_touches
           SET follow_up_at = NULL
         WHERE application_id = NEW.id AND profile_id = NEW.profile_id
           AND follow_up_at IS NOT NULL;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS jobtrace_closed_followups ON jobs.jobtrace_applications;
CREATE TRIGGER jobtrace_closed_followups
BEFORE INSERT OR UPDATE OF status, next_follow_up_at, snoozed_until, next_action
ON jobs.jobtrace_applications
FOR EACH ROW EXECUTE FUNCTION jobs.close_application_followups();

-- A reply or a reminder can arrive while the user closes the job. Serialize
-- new tasks with the application transition and keep late invitations in history.
CREATE OR REPLACE FUNCTION jobs.guard_closed_application_task() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    stage text;
BEGIN
    IF NEW.application_id IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT status INTO stage FROM jobs.jobtrace_applications
     WHERE id = NEW.application_id AND profile_id = NEW.profile_id FOR UPDATE;
    IF stage IN ('accepted', 'withdrawn', 'rejected', 'no_response') THEN
        IF TG_TABLE_NAME = 'jobtrace_interview_events' THEN
            NEW.status := 'dismissed';
        ELSE
            NEW.completed_at := now();
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS jobtrace_closed_interviews ON jobs.jobtrace_interview_events;
CREATE TRIGGER jobtrace_closed_interviews
BEFORE INSERT OR UPDATE OF status, application_id ON jobs.jobtrace_interview_events
FOR EACH ROW WHEN (NEW.status IN ('scheduled', 'action_required'))
EXECUTE FUNCTION jobs.guard_closed_application_task();

DROP TRIGGER IF EXISTS jobtrace_closed_reminders ON jobs.jobtrace_application_events;
CREATE TRIGGER jobtrace_closed_reminders
BEFORE INSERT OR UPDATE OF completed_at, application_id ON jobs.jobtrace_application_events
FOR EACH ROW WHEN (NEW.kind = 'reminder' AND NEW.completed_at IS NULL)
EXECUTE FUNCTION jobs.guard_closed_application_task();

-- Apply the same cleanup to records created before these guards existed.
UPDATE jobs.jobtrace_applications SET next_follow_up_at = NULL, snoozed_until = NULL, next_action = ''
 WHERE status IN ('accepted', 'withdrawn', 'rejected', 'no_response')
   AND (next_follow_up_at IS NOT NULL OR snoozed_until IS NOT NULL OR next_action <> '');

UPDATE jobs.jobtrace_application_events e SET completed_at = now()
  FROM jobs.jobtrace_applications a
 WHERE a.id = e.application_id AND a.profile_id = e.profile_id
   AND a.status IN ('accepted', 'withdrawn', 'rejected', 'no_response')
   AND e.kind = 'reminder' AND e.completed_at IS NULL;

UPDATE jobs.jobtrace_interview_events i SET status = 'dismissed', updated_at = now()
  FROM jobs.jobtrace_applications a
 WHERE a.id = i.application_id AND a.profile_id = i.profile_id
   AND a.status IN ('accepted', 'withdrawn', 'rejected', 'no_response')
   AND i.status IN ('scheduled', 'action_required');

UPDATE jobs.jobtrace_contact_touches t SET follow_up_at = NULL
  FROM jobs.jobtrace_applications a
 WHERE a.id = t.application_id AND a.profile_id = t.profile_id
   AND a.status IN ('accepted', 'withdrawn', 'rejected', 'no_response')
   AND t.follow_up_at IS NOT NULL;
