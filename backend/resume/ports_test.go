package resume

import (
	"context"
	"errors"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// dbLearningEvidenceReader reads issued public credentials and portfolio
// progress from the test database, matching the host adapter queries.
type dbLearningEvidenceReader struct {
	db *database.DB
}

func (l dbLearningEvidenceReader) ListIssuedPublicCredentials(ctx context.Context, profileID string, limit int) ([]jobcontract.IssuedCredentialSummary, error) {
	oid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows, err := l.db.Pool().Query(ctx, `
		select c.id::text,
		       c.subject_kind,
		       e.subject_id,
		       e.content_version,
		       e.evidence,
		       c.public_slug,
		       c.issued_at
		from learn.credentials c
		join learn.credential_evidence e on e.id = c.evidence_id
		where c.profile_id = $1
		  and c.status = 'issued'
		  and c.revoked_at is null
		order by c.issued_at desc
		limit $2`,
		oid, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]jobcontract.IssuedCredentialSummary, 0)
	for rows.Next() {
		var item jobcontract.IssuedCredentialSummary
		if err := rows.Scan(
			&item.ID, &item.SubjectKind, &item.SubjectID, &item.ContentVersion,
			&item.Evidence, &item.PublicSlug, &item.IssuedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (l dbLearningEvidenceReader) ResumePortfolioProgress(ctx context.Context, profileID string) (jobcontract.ResumePortfolioProgress, error) {
	oid, err := database.ParseUUID(profileID)
	if err != nil {
		return jobcontract.ResumePortfolioProgress{}, err
	}
	var out jobcontract.ResumePortfolioProgress
	err = l.db.Pool().QueryRow(ctx, `
		select
		  count(*) filter (where correct > 0)::int,
		  count(*) filter (where mastered)::int,
		  coalesce((select max(run_length)::int from (
		    select count(*) as run_length from (
		      select day - row_number() over (order by day)::int as run_key
		      from (select distinct day from learn.learning_activity_days
		            where profile_id = $1 and day <= current_date) activity
		    ) grouped_days group by run_key
		  ) runs), 0)
		from learn.problem_progress
		where profile_id = $1`,
		oid,
	).Scan(&out.SolvedCount, &out.MasteredCount, &out.BestStreakDays)
	return out, err
}

func (dbLearningEvidenceReader) WeeklyLearningProgress(context.Context, string, time.Time, time.Time) (jobcontract.WeeklyLearningProgress, error) {
	return jobcontract.WeeklyLearningProgress{}, errors.New("unexpected WeeklyLearningProgress call")
}
