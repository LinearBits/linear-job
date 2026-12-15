package resume

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
)

// VerifiedCredentialSummary is one active cryptographically signed credential
// surfaced on an owner's opted-in public résumé link (#15).
type VerifiedCredentialSummary struct {
	ID             string    `json:"id"`
	SubjectKind    string    `json:"subjectKind"`
	SubjectID      string    `json:"subjectId"`
	Title          string    `json:"title"`
	ContentVersion string    `json:"contentVersion"`
	PublicSlug     string    `json:"publicSlug"`
	VerifyPath     string    `json:"verifyPath"`
	IssuedAt       time.Time `json:"issuedAt"`
}

// VerifiedResumePortfolio holds LinearBits-verified proof beside a shared résumé.
type VerifiedResumePortfolio struct {
	SolvedCount    int                         `json:"solvedCount"`
	MasteredCount  int                         `json:"masteredCount"`
	BestStreakDays int                         `json:"bestStreakDays"`
	Credentials    []VerifiedCredentialSummary `json:"credentials"`
}

type verifiedPortfolioStore interface {
	GetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string) (bool, error)
	SetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string, include bool) (bool, error)
	GetVerifiedResumePortfolioBySlug(ctx context.Context, slug string) (*VerifiedResumePortfolio, error)
}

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
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	portfolio := &VerifiedResumePortfolio{
		Credentials: []VerifiedCredentialSummary{},
	}
	err = r.db.Pool().QueryRow(ctx, `
select
  count(*) filter (where correct > 0)::int,
  count(*) filter (where mastered)::int,
  coalesce((select max(run_length)::int from (
    select count(*) as run_length from (
      select day - row_number() over (order by day)::int as run_key
      from (select distinct day from public.learning_activity_days
            where profile_id = $1 and day <= current_date) activity
    ) grouped_days group by run_key
  ) runs), 0)
from public.problem_progress
where profile_id = $1`, oid).Scan(&portfolio.SolvedCount, &portfolio.MasteredCount, &portfolio.BestStreakDays)
	if err != nil {
		return nil, err
	}

	rows, err := r.db.Pool().Query(ctx, `
select
  c.id::text,
  c.subject_kind,
  e.subject_id,
  e.content_version,
  e.evidence,
  c.public_slug,
  c.issued_at
from public.credentials c
join public.credential_evidence e on e.id = c.evidence_id
where c.profile_id = $1
  and c.status = 'issued'
  and c.revoked_at is null
order by c.issued_at desc
limit 20`, oid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item VerifiedCredentialSummary
		var rawEv []byte
		if err := rows.Scan(&item.ID, &item.SubjectKind, &item.SubjectID, &item.ContentVersion, &rawEv, &item.PublicSlug, &item.IssuedAt); err != nil {
			return nil, err
		}
		item.Title = parseCredentialTitle(item.SubjectKind, item.SubjectID, rawEv)
		if item.PublicSlug != "" {
			item.VerifyPath = "/verify/" + item.PublicSlug
		}
		portfolio.Credentials = append(portfolio.Credentials, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return portfolio, nil
}
