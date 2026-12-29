package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type dailyPlanStatsStore interface {
	queryDailyPlanStats(ctx context.Context, profileID, tz string) (dailyPlanStats, error)
}

func (r *Repository) queryDailyPlanStats(ctx context.Context, profileID, tz string) (dailyPlanStats, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return dailyPlanStats{}, err
	}
	var st dailyPlanStats
	err = r.db.Pool().QueryRow(ctx, `
select
  count(*) filter (where a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response') and coalesce(a.applied_at, a.created_at) >= now() - interval '7 days')::int,
  count(*) filter (where a.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response') and coalesce(a.applied_at, a.created_at) >= date_trunc('day', now() at time zone $2) at time zone $2)::int,
  count(*) filter (
    where a.status = 'applied'
      and a.archived_at is null
      and coalesce(a.applied_at, a.created_at) >= now() - interval '21 days'
      and (a.snoozed_until is null or a.snoozed_until <= now())
      and not exists (
        select 1 from jobs.jobtrace_application_contacts ac where ac.application_id = a.id
      )
      and not exists (
        select 1 from jobs.jobtrace_application_events e
        where e.application_id = a.id and e.profile_id = a.profile_id and e.kind = 'outreach'
      )
  )::int,
  count(*) filter (
    where a.status = 'saved'
      and jobs.application_history_reason(a) = ''
      and greatest(a.created_at, a.history_reviewed_at) <= now() - interval '3 days'
      and (a.snoozed_until is null or a.snoozed_until <= now())
  )::int,
  (select count(*)::int from jobs.jobtrace_interview_events ie
   where ie.profile_id = $1 and ie.status = 'scheduled' and ie.starts_at >= now() and ie.starts_at <= now() + interval '7 days'),
  (select coalesce(array_agg(d.day order by d.day desc), '{}'::date[])
   from (
     select distinct (coalesce(x.applied_at, x.created_at) at time zone $2)::date as day
     from jobs.jobtrace_applications x
     where x.profile_id = $1
       and x.status in ('applied', 'interviewing', 'offer', 'accepted', 'rejected', 'no_response')
       and coalesce(x.applied_at, x.created_at) >= now() - interval '400 days'
   ) d)
from jobs.jobtrace_applications a
where a.profile_id = $1`, pid, tz).Scan(
		&st.AppliedThisWeek, &st.AppliedToday, &st.NeedsContactCount, &st.StaleSavedCount, &st.UpcomingInterview, &st.AppliedDays,
	)
	return st, err
}
