package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// MockInterview is one practice session and, when read on its own, its turns.
type MockInterview struct {
	ID            string               `json:"id"`
	ApplicationID string               `json:"applicationId,omitempty"`
	JobID         string               `json:"jobId,omitempty"`
	ResumeID      string               `json:"resumeId,omitempty"`
	Title         string               `json:"title"`
	Company       string               `json:"company"`
	Source        string               `json:"source"`
	Status        string               `json:"status"`
	Score         *int                 `json:"score,omitempty"`
	Summary       MockInterviewSummary `json:"summary"`
	Answered      int                  `json:"answered"`
	Total         int                  `json:"total"`
	CreatedAt     time.Time            `json:"createdAt"`
	UpdatedAt     time.Time            `json:"updatedAt"`
	CompletedAt   *time.Time           `json:"completedAt,omitempty"`
	Turns         []MockInterviewTurn  `json:"turns,omitempty"`

	jobDescription string
}

// MockInterviewSummary is the end-of-session readout.
type MockInterviewSummary struct {
	Strengths []string `json:"strengths"`
	Improve   []string `json:"improve"`
}

// MockInterviewTurn is one question, its coaching, and the candidate's answer.
type MockInterviewTurn struct {
	Position     int                           `json:"position"`
	Category     string                        `json:"category"`
	Question     string                        `json:"question"`
	Rationale    string                        `json:"rationale,omitempty"`
	StarGuidance string                        `json:"starGuidance,omitempty"`
	SampleAnswer string                        `json:"sampleAnswer,omitempty"`
	Answer       string                        `json:"answer"`
	Feedback     *learnresume.AnswerEvaluation `json:"feedback,omitempty"`
	Score        *int                          `json:"score,omitempty"`
	AnsweredAt   *time.Time                    `json:"answeredAt,omitempty"`
}

type mockInterviewStore interface {
	CreateMockInterview(ctx context.Context, profileID string, in MockInterview, jobDescription string, turns []MockInterviewTurn) (*MockInterview, error)
	ListMockInterviews(ctx context.Context, profileID string, limit int) ([]MockInterview, error)
	GetMockInterview(ctx context.Context, profileID, id string) (*MockInterview, error)
	SaveMockInterviewAnswer(ctx context.Context, profileID, id string, position int, answer string, feedback json.RawMessage, score int) (bool, error)
	SetMockInterviewResult(ctx context.Context, profileID, id string, score *int, summary MockInterviewSummary) error
	DeleteMockInterview(ctx context.Context, profileID, id string) (bool, error)
	CountMockInterviewsSince(ctx context.Context, profileID string, since time.Time) (int, error)
}

func nullableUUID(s string) (pgtype.UUID, error) {
	if s == "" {
		return pgtype.UUID{}, nil
	}
	return database.ParseUUID(s)
}

func (r *Repository) CreateMockInterview(ctx context.Context, profileID string, in MockInterview, jobDescription string, turns []MockInterviewTurn) (*MockInterview, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	appID, err := nullableUUID(in.ApplicationID)
	if err != nil {
		return nil, err
	}
	jobID, err := nullableUUID(in.JobID)
	if err != nil {
		return nil, err
	}
	resumeID, err := nullableUUID(in.ResumeID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id string
	if err := tx.QueryRow(ctx, `
insert into jobs.jobtrace_mock_interviews
  (profile_id, application_id, job_id, resume_id, title, company, job_description, source)
values ($1, $2, $3, $4, $5, $6, $7, $8)
returning id::text`,
		pid, appID, jobID, resumeID, in.Title, in.Company, jobDescription, in.Source).Scan(&id); err != nil {
		return nil, err
	}
	for _, t := range turns {
		if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_mock_interview_turns
  (interview_id, position, category, question, rationale, star_guidance, sample_answer)
values ($1::uuid, $2, $3, $4, $5, $6, $7)`,
			id, t.Position, t.Category, t.Question, t.Rationale, t.StarGuidance, t.SampleAnswer); err != nil {
			return nil, err
		}
	}
	iid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	m, err := getMockInterviewByUUID(ctx, tx, pid, iid)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return m, nil
}

const mockInterviewColumns = `i.id::text, coalesce(i.application_id::text, ''), coalesce(i.job_id::text, ''),
  coalesce(i.resume_id::text, ''), i.title, i.company, i.job_description, i.source, i.status, i.score,
  i.summary, i.created_at, i.updated_at, i.completed_at,
  (select count(*)::int from jobs.jobtrace_mock_interview_turns t
   where t.interview_id = i.id and t.answered_at is not null),
  (select count(*)::int from jobs.jobtrace_mock_interview_turns t where t.interview_id = i.id)`

func scanMockInterview(row pgx.Row) (MockInterview, error) {
	var m MockInterview
	var summary []byte
	err := row.Scan(&m.ID, &m.ApplicationID, &m.JobID, &m.ResumeID, &m.Title, &m.Company, &m.jobDescription,
		&m.Source, &m.Status, &m.Score, &summary, &m.CreatedAt, &m.UpdatedAt, &m.CompletedAt, &m.Answered, &m.Total)
	if err != nil {
		return m, err
	}
	_ = json.Unmarshal(summary, &m.Summary)
	if m.Summary.Strengths == nil {
		m.Summary.Strengths = []string{}
	}
	if m.Summary.Improve == nil {
		m.Summary.Improve = []string{}
	}
	return m, nil
}

func (r *Repository) ListMockInterviews(ctx context.Context, profileID string, limit int) ([]MockInterview, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select `+mockInterviewColumns+`
from jobs.jobtrace_mock_interviews i
where i.profile_id = $1
order by i.created_at desc
limit $2`, pid, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]MockInterview, 0)
	for rows.Next() {
		m, err := scanMockInterview(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

type mockInterviewQuerier interface {
	QueryRow(context.Context, string, ...any) pgx.Row
	Query(context.Context, string, ...any) (pgx.Rows, error)
}

func getMockInterviewByUUID(ctx context.Context, q mockInterviewQuerier, pid, iid pgtype.UUID) (*MockInterview, error) {
	m, err := scanMockInterview(q.QueryRow(ctx, `
select `+mockInterviewColumns+`
from jobs.jobtrace_mock_interviews i
where i.profile_id = $1 and i.id = $2`, pid, iid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	rows, err := q.Query(ctx, `
select position, category, question, rationale, star_guidance, sample_answer, answer, feedback, score, answered_at
from jobs.jobtrace_mock_interview_turns
where interview_id = $1
order by position`, iid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m.Turns = make([]MockInterviewTurn, 0, m.Total)
	for rows.Next() {
		var t MockInterviewTurn
		var feedback []byte
		if err := rows.Scan(&t.Position, &t.Category, &t.Question, &t.Rationale, &t.StarGuidance, &t.SampleAnswer,
			&t.Answer, &feedback, &t.Score, &t.AnsweredAt); err != nil {
			return nil, err
		}
		if len(feedback) > 0 {
			var fb learnresume.AnswerEvaluation
			if json.Unmarshal(feedback, &fb) == nil {
				t.Feedback = &fb
			}
		}
		m.Turns = append(m.Turns, t)
	}
	return &m, rows.Err()
}

func (r *Repository) GetMockInterview(ctx context.Context, profileID, id string) (*MockInterview, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	iid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	return getMockInterviewByUUID(ctx, r.db.Pool(), pid, iid)
}

func (r *Repository) SaveMockInterviewAnswer(ctx context.Context, profileID, id string, position int, answer string, feedback json.RawMessage, score int) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	iid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_mock_interview_turns t
set answer = $4, feedback = $5, score = $6, answered_at = now()
from jobs.jobtrace_mock_interviews i
where t.interview_id = i.id and i.profile_id = $1 and i.id = $2 and t.position = $3`,
		pid, iid, position, answer, feedback, score)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_mock_interviews set updated_at = now() where id = $1 and profile_id = $2`, iid, pid)
	return true, err
}

// SetMockInterviewResult records the overall score and summary; a nil score
// reopens the session.
func (r *Repository) SetMockInterviewResult(ctx context.Context, profileID, id string, score *int, summary MockInterviewSummary) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	iid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(summary)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_mock_interviews
set score = $3, summary = $4,
    status = case when $3::int is null then 'active' else 'completed' end,
    completed_at = case when $3::int is null then null else coalesce(completed_at, now()) end,
    updated_at = now()
where id = $1 and profile_id = $2
  -- Two answers at once: the one that read the turns before the other's
  -- landed computes "not finished". It must not reopen an interview whose
  -- turns are all answered now.
  and ($3::int is not null or exists (
    select 1 from jobs.jobtrace_mock_interview_turns t
     where t.interview_id = $1 and t.answered_at is null))`, iid, pid, score, raw)
	return err
}

func (r *Repository) DeleteMockInterview(ctx context.Context, profileID, id string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	iid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
delete from jobs.jobtrace_mock_interviews where id = $1 and profile_id = $2`, iid, pid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *Repository) CountMockInterviewsSince(ctx context.Context, profileID string, since time.Time) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `
select count(*)::int from jobs.jobtrace_mock_interviews where profile_id = $1 and created_at >= $2`,
		pid, since).Scan(&n)
	return n, err
}
