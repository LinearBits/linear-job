CREATE OR REPLACE FUNCTION jobs.enforce_resume_source_limit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  source_limit integer;
begin
  if new.deleted_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.deleted_at is null then
      return new;
    end if;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('jobs.resume_quota:' || new.owner_profile_id::text, 0)
  );
  source_limit := coalesce(nullif(current_setting('linearbits.resume_source_limit', true), '')::integer, 4);
  if source_limit < 1 then
    source_limit := 4;
  end if;
  if (
    select count(*)
    from jobs.resumes
    where owner_profile_id = new.owner_profile_id
      and deleted_at is null
      and id <> new.id
  ) >= source_limit then
    raise exception using
      errcode = 'P0001',
      message = 'resume_limit_reached',
      detail = format('A profile may store at most %s source resumes.', source_limit);
  end if;
  return new;
end;
$$;

DROP TRIGGER IF EXISTS jobtrace_email_messages_forward_trg ON jobs.jobtrace_email_messages;
DROP FUNCTION IF EXISTS jobs.enqueue_jobtrace_email_forward();
DROP FUNCTION IF EXISTS jobs.resume_source_limit(uuid);
