package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) CountOutboundMailSince(ctx context.Context, profileID string, since time.Time) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `
		select count(*)::int from linear_job.jobtrace_email_messages
		where profile_id = $1 and direction = 'outbound' and received_at >= $2`, pid, since).Scan(&n)
	return n, err
}
