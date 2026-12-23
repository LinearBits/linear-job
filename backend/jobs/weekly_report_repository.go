package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) QueryWeeklyCareerReport(ctx context.Context, profileID string, since, now time.Time, days int) (WeeklyCareerReport, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return WeeklyCareerReport{}, err
	}
	report := WeeklyCareerReport{
		PeriodDays:  days,
		WindowStart: since,
		WindowEnd:   now,
		GeneratedAt: now,
		Channels:    []WeeklyChannelBreakdown{},
	}

	err = r.db.Pool().QueryRow(ctx, `
with applications as (
  select status, coalesce(nullif(trim(apply_method), ''), 'manual') as channel,
         count(*) as total,
         count(*) filter (where applied_at > $2 and applied_at <= $3) as applied
  from linear_job.jobtrace_applications where profile_id = $1 group by 1, 2
), pipeline as (
  select coalesce(sum(total) filter (where status = 'saved'),0)::bigint,
         coalesce(sum(total) filter (where status = 'applied'),0)::bigint,
         coalesce(sum(total) filter (where status = 'interviewing'),0)::bigint,
         coalesce(sum(total) filter (where status in ('offer','accepted')),0)::bigint,
         coalesce(sum(total) filter (where status in ('rejected','no_response')),0)::bigint,
         coalesce(sum(applied),0)::bigint
  from applications
), channels as (
  select channel, sum(applied)::bigint as count
  from applications where applied > 0 group by channel
), moves as (
  select (
    select count(*) from linear_job.jobtrace_application_events e
    where e.profile_id = $1 and e.kind in ('stage_change', 'status_change')
      and e.from_status <> '' and e.to_status <> e.from_status
      and e.created_at > $2 and e.created_at <= $3
  ) + (
    select count(*) from linear_job.jobtrace_applications a
    where a.profile_id = $1 and a.stage_entered_at > a.created_at
      and a.stage_entered_at > $2 and a.stage_entered_at <= $3
      and not exists (
        select 1 from linear_job.jobtrace_application_events e
        where e.application_id = a.id and e.profile_id = a.profile_id and e.kind in ('stage_change', 'status_change')
      )
  ) as total
), runs as (
  select count(*) filter (where status = 'submitted' and coalesce(finished_at, updated_at) > $2 and coalesce(finished_at, updated_at) <= $3),
         count(*) filter (where status = 'needs_user'),
         count(*) filter (where status = 'failed' and coalesce(finished_at, updated_at) > $2 and coalesce(finished_at, updated_at) <= $3),
         count(*) filter (where status in ('queued','running'))
  from linear_job.jobtrace_ai_apply_runs where profile_id = $1
), inbox as (
  select count(*) filter (where direction = 'inbound' and coalesce(label,'') not in ('auto_reply','application_confirmation','newsletter')),
         count(*) filter (where direction = 'outbound')
  from linear_job.jobtrace_email_messages where profile_id = $1 and received_at > $2 and received_at <= $3
), interviews as (
  select count(*) filter (where created_at > $2 and created_at <= $3),
         count(*) filter (where status in ('action_required','scheduled') and (starts_at is null or starts_at >= $3)),
         count(*) filter (where status = 'completed' and updated_at > $2 and updated_at <= $3)
  from linear_job.jobtrace_interview_events where profile_id = $1
), study as (
  select count(*), count(distinct date(created_at at time zone 'UTC'))
  from public.study_events where profile_id = $1 and created_at > $2 and created_at <= $3
), progress as (
  select count(*) filter (where correct > 0),
         count(*) filter (where correct > 0 and coalesce(run_passed_at,last_attempt_at) > $2 and coalesce(run_passed_at,last_attempt_at) <= $3)
  from public.problem_progress where profile_id = $1
)
select pipeline.*, moves.total,
       coalesce((select jsonb_agg(to_jsonb(channels) order by count desc,channel) from channels),'[]'::jsonb),
       runs.*, inbox.*, interviews.*,
       (select count(*) from linear_job.resumes where owner_profile_id = $1 and deleted_at is null),
       study.*, progress.*,
       (select count(*) from public.learning_mistake_journal where profile_id = $1 and resolved_at is null)
from pipeline cross join moves cross join runs cross join inbox cross join interviews cross join study cross join progress
`, pid, since, now).Scan(
		&report.Pipeline.Saved, &report.Pipeline.Applied, &report.Pipeline.Interviewing, &report.Pipeline.Offers,
		&report.Pipeline.Rejected, &report.Pipeline.AppliedInWin, &report.Pipeline.MovedInWin, &report.Channels,
		&report.AIApply.Submitted, &report.AIApply.NeedsUser, &report.AIApply.Failed, &report.AIApply.QueuedOrActive,
		&report.Inbox.InboundReplies, &report.Inbox.OutboundSent, &report.Inbox.InterviewSignals,
		&report.Interviews.UpcomingCount, &report.Interviews.CompletedCount, &report.Interviews.ResumesCount,
		&report.Learning.StudyEventsCount, &report.Learning.ActiveStudyDays, &report.Learning.TotalSolved,
		&report.Learning.ProblemsSolvedWin, &report.Learning.OpenMistakes,
	)
	if err != nil {
		return WeeklyCareerReport{}, err
	}

	return finalizeWeeklyReport(report), nil
}
