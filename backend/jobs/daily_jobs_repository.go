package jobs

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// trackedJobMatch selects profile $1's applications for catalog job $2, whether
// they hold the job itself or the canonical row it was merged into.
const trackedJobMatch = `
	from linear_job.jobtrace_jobs j
	join linear_job.jobtrace_applications a on a.job_id in (j.id, j.canonical_job_id)
	where j.id = $2 and a.profile_id = $1`

func (r *Repository) TracksJob(ctx context.Context, profileID, jobID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, err
	}
	var tracked bool
	err = r.db.Pool().QueryRow(ctx, `select exists (select 1 `+trackedJobMatch+`)`, pid, jid).Scan(&tracked)
	return tracked, err
}

// ApplicationForJob is the member's application for a catalog job, or nil.
func (r *Repository) ApplicationForJob(ctx context.Context, profileID, jobID string) (*Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return nil, err
	}
	var id string
	err = r.db.Pool().QueryRow(ctx, `select a.id::text `+trackedJobMatch+` order by a.created_at limit 1`, pid, jid).Scan(&id)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return r.GetApplication(ctx, id, profileID)
}
