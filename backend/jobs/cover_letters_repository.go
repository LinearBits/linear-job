package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// CoverLetterJobExists reports whether jobID is a catalog job row, hidden or
// not — the same rows the cover letter's job_id foreign key accepts.
func (r *Repository) CoverLetterJobExists(ctx context.Context, jobID string) (bool, error) {
	uid, ok := database.ResourceUUID(jobID)
	if !ok {
		return false, nil
	}
	var exists bool
	err := r.db.Pool().QueryRow(ctx,
		`select exists(select 1 from linear_job.jobtrace_jobs where id = $1)`, uid,
	).Scan(&exists)
	return exists, err
}
