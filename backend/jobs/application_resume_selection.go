package jobs

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

var errApplicationResumeSelection = errors.New("select an owned résumé and a tailored variant belonging to that résumé")

func (r *Repository) normalizeApplicationResumeSelection(ctx context.Context, params *postgres.UpdateJobtraceApplicationParams) error {
	if params.SetResume && !params.SetResumeVariant {
		params.SetResumeVariant = true
		params.ResumeVariantID = pgtype.UUID{}
	}
	if params.SetResume && params.ResumeID.Valid {
		var owned bool
		if err := r.db.Pool().QueryRow(ctx, `select exists(select 1 from linear_job.resumes
			where id=$1 and owner_profile_id=$2 and deleted_at is null)`, params.ResumeID, params.ProfileID).Scan(&owned); err != nil {
			return err
		}
		if !owned {
			return errApplicationResumeSelection
		}
	}
	if !params.SetResumeVariant || !params.ResumeVariantID.Valid {
		return nil
	}
	var parent pgtype.UUID
	err := r.db.Pool().QueryRow(ctx, `select v.resume_id from linear_job.resume_variants v
		join linear_job.resumes r on r.id=v.resume_id
		where v.id=$1 and v.owner_profile_id=$2 and r.owner_profile_id=$2 and r.deleted_at is null`,
		params.ResumeVariantID, params.ProfileID).Scan(&parent)
	if database.IsNoRows(err) {
		return errApplicationResumeSelection
	}
	if err != nil {
		return err
	}
	if params.SetResume && params.ResumeID != parent {
		return errApplicationResumeSelection
	}
	params.SetResume = true
	params.ResumeID = parent
	return nil
}
