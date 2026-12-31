package jobs

import (
	"context"
	"errors"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

var errFollowUpApplicationMissing = errors.New("application not found")

// SnoozeApplicationFollowUp checks the stage while holding the application's update lock.
func (r *Repository) SnoozeApplicationFollowUp(ctx context.Context, profileID, appID string, until time.Time) (*Application, error) {
	update := ApplicationUpdate{SetSnoozedUntil: true, SnoozedUntil: &until}
	return r.updateApplication(ctx, appID, profileID, update, func(stage string) (bool, error) {
		if terminalApplicationStatus(stage) {
			return false, errFollowUpClosed
		}
		return true, nil
	}, "", nil)
}

// Completion closes the current reminder without pretending the user contacted
// an employer. Only confirmed outreach starts a new no-response interval.
func (r *Repository) FinishApplicationFollowUp(ctx context.Context, profileID, appID string, nextAt *time.Time, note string, outreach bool, dueAt *time.Time) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	tag, err := tx.Exec(ctx, `
update jobs.jobtrace_applications
   set next_follow_up_at = case
         when next_follow_up_at > now() + interval '24 hours'
          and next_follow_up_at is distinct from $5::timestamptz
          and not coalesce(snoozed_until = $5 and next_follow_up_at <= snoozed_until, false)
         then next_follow_up_at else $3 end,
       snoozed_until = case when $5::timestamptz is null or snoozed_until = $5 then null else snoozed_until end,
       pipeline_activity_at = case when $4::bool then now() else pipeline_activity_at end,
       updated_at = now()
 where id = $1::uuid and profile_id = $2::uuid
   and status not in ('accepted','withdrawn','rejected','no_response')`, appID, profileID, optTimestamptz(nextAt), outreach, optTimestamptz(dueAt))
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errFollowUpApplicationMissing
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_application_events
   set completed_at = now()
 where profile_id = $1::uuid and application_id = $2::uuid
   and kind = 'reminder' and completed_at is null
   and (due_at <= now() + interval '24 hours' or due_at = $3::timestamptz)`, profileID, appID, optTimestamptz(dueAt)); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_application_events (application_id, profile_id, kind, note, completed_at)
values ($1::uuid, $2::uuid, case when $4::bool then 'outreach' else 'note' end, $3,
        case when $4::bool then null else now() end)`, appID, profileID, note, outreach); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
