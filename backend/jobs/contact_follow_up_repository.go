package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Close only reminders in the queue's 24-hour window. A later reminder on
// another conversation survives even if the user snoozes this one for longer.
func (r *Repository) UpdateContactFollowUp(ctx context.Context, in ContactTouchInput, horizon time.Time) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	outreach := in.Channel != ""
	tag, err := tx.Exec(ctx, `
update jobs.jobtrace_contacts
   set next_follow_up_at = $3,
       lead_status = case when $4::bool and lead_status in ('new','cold') then 'reached_out' else lead_status end,
       updated_at = now()
 where profile_id = $1::uuid and id = $2::uuid`, in.ProfileID, in.ContactID, optTimestamptz(in.FollowUpAt), outreach)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errContactMissing
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_contact_touches
   set follow_up_at = null
 where profile_id = $1::uuid and contact_id = $2::uuid and follow_up_at <= $3`, in.ProfileID, in.ContactID, horizon); err != nil {
		return err
	}
	if outreach {
		touch, err := createContactTouch(ctx, r.db.Q.WithTx(tx), in)
		if err != nil {
			return err
		}
		if touch == nil {
			return errContactMissing
		}
	}
	return tx.Commit(ctx)
}
