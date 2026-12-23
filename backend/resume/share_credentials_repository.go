package resume

import (
	"context"
	"encoding/json"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
)

func (r *Repository) GetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string) (bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	var include bool
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(include_verified_credentials, false)
from linear_job.resumes
where id = $1 and owner_profile_id = $2 and deleted_at is null`, rid, oid).Scan(&include)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return include, err
}

func (r *Repository) SetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string, include bool) (bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	var out bool
	err = r.db.Pool().QueryRow(ctx, `
update linear_job.resumes
   set include_verified_credentials = $3
 where id = $1 and owner_profile_id = $2 and deleted_at is null
returning include_verified_credentials`, rid, oid, include).Scan(&out)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return out, err
}

func parseCredentialTitle(subjectKind, subjectID string, rawEvidence []byte) string {
	if len(rawEvidence) > 0 {
		var payload map[string]any
		if json.Unmarshal(rawEvidence, &payload) == nil && payload != nil {
			for _, key := range []string{"title", "trackTitle", "problemTitle", "certificationTitle", "name"} {
				if v, ok := payload[key].(string); ok && v != "" {
					return v
				}
			}
		}
	}
	if subjectID != "" {
		return subjectID
	}
	return subjectKind + " credential"
}

func (r *Repository) GetVerifiedResumePortfolioBySlug(ctx context.Context, slug string) (*VerifiedResumePortfolio, error) {
	var ownerID string
	var include bool
	err := r.db.Pool().QueryRow(ctx, `
select owner_profile_id::text, coalesce(include_verified_credentials, false)
from linear_job.resumes
where share_slug = $1 and share_enabled and deleted_at is null`, slug).Scan(&ownerID, &include)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !include || ownerID == "" {
		return nil, nil
	}
	if r.learning == nil {
		return nil, errors.New("learning evidence reader is required")
	}
	progress, err := r.learning.ResumePortfolioProgress(ctx, ownerID)
	if err != nil {
		return nil, err
	}
	creds, err := r.learning.ListIssuedPublicCredentials(ctx, ownerID, 20)
	if err != nil {
		return nil, err
	}
	portfolio := &VerifiedResumePortfolio{
		SolvedCount:    progress.SolvedCount,
		MasteredCount:  progress.MasteredCount,
		BestStreakDays: progress.BestStreakDays,
		Credentials:    make([]VerifiedCredentialSummary, 0, len(creds)),
	}
	for _, c := range creds {
		item := VerifiedCredentialSummary{
			ID:             c.ID,
			SubjectKind:    c.SubjectKind,
			SubjectID:      c.SubjectID,
			ContentVersion: c.ContentVersion,
			PublicSlug:     c.PublicSlug,
			IssuedAt:       c.IssuedAt,
			Title:          parseCredentialTitle(c.SubjectKind, c.SubjectID, c.Evidence),
		}
		if item.PublicSlug != "" {
			item.VerifyPath = "/verify/" + item.PublicSlug
		}
		portfolio.Credentials = append(portfolio.Credentials, item)
	}
	return portfolio, nil
}
