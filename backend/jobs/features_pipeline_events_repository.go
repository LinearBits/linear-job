package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// ListApplicationReminders lists one application's reminders, newest first,
// whatever else its timeline holds.
func (r *Repository) ListApplicationReminders(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error) {
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, application_id::text, kind, from_status, to_status, note, due_at, completed_at, created_at
  from linear_job.jobtrace_application_events
 where application_id = $1 and profile_id = $2 and kind = 'reminder'
 order by created_at desc
 limit 100`, aid, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicationEventDTO, 0)
	for rows.Next() {
		var ev ApplicationEventDTO
		var due, completed pgtype.Timestamptz
		var created time.Time
		if err := rows.Scan(&ev.ID, &ev.ApplicationID, &ev.Kind, &ev.FromStatus, &ev.ToStatus, &ev.Note,
			&due, &completed, &created); err != nil {
			return nil, err
		}
		ev.DueAt, ev.CompletedAt, ev.CreatedAt = pgTimestamptzPtr(due), pgTimestamptzPtr(completed), created
		out = append(out, ev)
	}
	return out, rows.Err()
}
