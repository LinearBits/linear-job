package employer

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
)

// ListInterviewScorecards lists structured scorecards for one applicant, newest first.
func (r *Repository) ListInterviewScorecards(ctx context.Context, organizationID, submissionID string) ([]InterviewScorecard, error) {
	rows, err := r.db.Pool().Query(ctx, `
select id::text, organization_id::text, posting_id::text, submission_id::text,
       interviewer_profile_id::text, stage, overall_score, recommendation, rubric,
       summary, submitted_at, updated_at
from jobs.employer_interview_scorecards
where organization_id = $1::uuid and submission_id = $2::uuid
order by updated_at desc`, organizationID, submissionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []InterviewScorecard{}
	for rows.Next() {
		c, err := scanInterviewScorecard(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// ListInterviewScorecardsBySubmissions batch-loads scorecards for a slice of submission IDs in one query.
func (r *Repository) ListInterviewScorecardsBySubmissions(ctx context.Context, organizationID string, submissionIDs []string) (map[string][]InterviewScorecard, error) {
	out := map[string][]InterviewScorecard{}
	if len(submissionIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, organization_id::text, posting_id::text, submission_id::text,
       interviewer_profile_id::text, stage, overall_score, recommendation, rubric,
       summary, submitted_at, updated_at
from jobs.employer_interview_scorecards
where organization_id = $1::uuid and submission_id = ANY($2::uuid[])
order by submission_id, updated_at desc`, organizationID, submissionIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		c, err := scanInterviewScorecard(rows)
		if err != nil {
			return nil, err
		}
		out[c.SubmissionID] = append(out[c.SubmissionID], c)
	}
	return out, rows.Err()
}

func scanInterviewScorecard(rows pgx.Rows) (InterviewScorecard, error) {
	var c InterviewScorecard
	var rubricRaw []byte
	if err := rows.Scan(
		&c.ID, &c.OrganizationID, &c.PostingID, &c.SubmissionID,
		&c.InterviewerProfileID, &c.Stage, &c.OverallScore, &c.Recommendation,
		&rubricRaw, &c.Summary, &c.SubmittedAt, &c.UpdatedAt,
	); err != nil {
		return InterviewScorecard{}, err
	}
	c.Rubric = []ScorecardCriterion{}
	if len(rubricRaw) > 0 {
		if err := json.Unmarshal(rubricRaw, &c.Rubric); err != nil {
			return InterviewScorecard{}, err
		}
	}
	return c, nil
}

// UpsertInterviewScorecard creates or updates one reviewer's scorecard for an applicant stage.
func (r *Repository) UpsertInterviewScorecard(ctx context.Context, organizationID, submissionID, reviewerProfileID string, in UpsertScorecardInput) (InterviewScorecard, error) {
	var postingID string
	err := r.db.Pool().QueryRow(ctx, `
select posting_id::text
from jobs.employer_application_submissions
where id = $1::uuid and organization_id = $2::uuid`, submissionID, organizationID).Scan(&postingID)
	if errors.Is(err, pgx.ErrNoRows) {
		return InterviewScorecard{}, ErrNotFound
	}
	if err != nil {
		return InterviewScorecard{}, err
	}
	rubricRaw, err := json.Marshal(in.Rubric)
	if err != nil {
		return InterviewScorecard{}, err
	}
	var c InterviewScorecard
	var storedRubric []byte
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.employer_interview_scorecards
  (organization_id, posting_id, submission_id, interviewer_profile_id, stage, overall_score, recommendation, rubric, summary)
values ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7, $8::jsonb, $9)
on conflict (submission_id, interviewer_profile_id, stage) do update set
  overall_score = excluded.overall_score,
  recommendation = excluded.recommendation,
  rubric = excluded.rubric,
  summary = excluded.summary,
  updated_at = now()
returning id::text, organization_id::text, posting_id::text, submission_id::text,
          interviewer_profile_id::text, stage, overall_score, recommendation, rubric,
          summary, submitted_at, updated_at`,
		organizationID, postingID, submissionID, reviewerProfileID,
		in.Stage, in.OverallScore, in.Recommendation, rubricRaw, in.Summary,
	).Scan(
		&c.ID, &c.OrganizationID, &c.PostingID, &c.SubmissionID,
		&c.InterviewerProfileID, &c.Stage, &c.OverallScore, &c.Recommendation,
		&storedRubric, &c.Summary, &c.SubmittedAt, &c.UpdatedAt,
	)
	if err != nil {
		return InterviewScorecard{}, err
	}
	c.Rubric = []ScorecardCriterion{}
	if len(storedRubric) > 0 {
		if err := json.Unmarshal(storedRubric, &c.Rubric); err != nil {
			return InterviewScorecard{}, err
		}
	}
	return c, nil
}

// DeleteInterviewScorecard deletes a scorecard owned by reviewerProfileID (or any scorecard if isAdmin).
func (r *Repository) DeleteInterviewScorecard(ctx context.Context, organizationID, submissionID, scorecardID, reviewerProfileID string, isAdmin bool) (bool, error) {
	if isAdmin {
		tag, err := r.db.Pool().Exec(ctx, `
delete from jobs.employer_interview_scorecards
where id = $1::uuid and organization_id = $2::uuid and submission_id = $3::uuid`,
			scorecardID, organizationID, submissionID)
		return tag.RowsAffected() > 0, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
delete from jobs.employer_interview_scorecards
where id = $1::uuid and organization_id = $2::uuid and submission_id = $3::uuid and interviewer_profile_id = $4::uuid`,
		scorecardID, organizationID, submissionID, reviewerProfileID)
	return tag.RowsAffected() > 0, err
}
