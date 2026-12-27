package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// RunAnswer is one form answer AI Apply proposed during a run, with the
// candidate's review of it.
type RunAnswer struct {
	Key             string    `json:"key"`
	Label           string    `json:"label"`
	FieldType       string    `json:"fieldType"`
	Options         []string  `json:"options"`
	Required        bool      `json:"required"`
	Answer          string    `json:"answer"`
	Source          string    `json:"source"`
	Review          string    `json:"review"`
	CorrectedAnswer string    `json:"correctedAnswer,omitempty"`
	UpdatedAt       time.Time `json:"updatedAt"`
	// Reusable: an answer saved to the library fills this question on later
	// forms. Set for the candidate's reads, not stored.
	Reusable bool `json:"reusable"`
}

// AnswerRequest is a question AI Apply met on a real form and could not answer.
type AnswerRequest struct {
	Key          string    `json:"key"`
	Label        string    `json:"label"`
	FieldType    string    `json:"fieldType"`
	Options      []string  `json:"options"`
	SeenCount    int       `json:"seenCount"`
	LastJobTitle string    `json:"lastJobTitle"`
	LastCompany  string    `json:"lastCompany"`
	LastSeenAt   time.Time `json:"lastSeenAt"`
}

// RejectionPattern is a job-title family or skill the candidate keeps
// declining (learned) or ruled out by hand (manual).
type RejectionPattern struct {
	Kind      string    `json:"kind"`
	Key       string    `json:"key"`
	Label     string    `json:"label"`
	Source    string    `json:"source"`
	Muted     bool      `json:"muted"`
	Rejected  int       `json:"rejected"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// rejectionHit is one pattern a declined job contributed to.
type rejectionHit struct {
	Kind  string
	Norm  string
	Label string
}

// aiApplyLearningStore is the storage behind the learning loop. *Repository
// satisfies it; fakes that do not are simply skipped by the callers.
type aiApplyLearningStore interface {
	RecordRunAnswers(ctx context.Context, profileID, runID string, answers []RunAnswer) error
	ListRunAnswers(ctx context.Context, profileID, runID string) ([]RunAnswer, error)
	ReviewRunAnswers(ctx context.Context, profileID, runID, key, review, corrected string) (int64, error)
	RecordAnswerRequests(ctx context.Context, profileID, runID, jobTitle, company string, questions []aiQuestion) error
	ListAnswerRequests(ctx context.Context, profileID string, limit int, answeredLabels ...string) ([]AnswerRequest, error)
	DismissAnswerRequest(ctx context.Context, profileID, key string) (bool, error)
	ListRejectionPatterns(ctx context.Context, profileID string) ([]RejectionPattern, error)
	ReplaceRejectionHits(ctx context.Context, profileID, jobID string, hits []rejectionHit) error
	UpsertManualRejectionPattern(ctx context.Context, profileID, kind, norm, label string) (RejectionPattern, error)
	RemoveRejectionPattern(ctx context.Context, profileID, kind, norm string) (bool, error)
	CountAIApplyWaitingForReview(ctx context.Context, profileID string) (int, error)
}

const runAnswerColumns = `question_norm, label, field_type, options, required, answer, source, review, corrected_answer, updated_at`

func (r *Repository) RecordRunAnswers(ctx context.Context, profileID, runID string, answers []RunAnswer) error {
	if len(answers) == 0 {
		return nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return err
	}
	batch := &pgx.Batch{}
	for _, a := range answers {
		// A changed answer clears an earlier review: the candidate checked the
		// old value, not this one.
		batch.Queue(`
insert into jobs.jobtrace_ai_apply_run_answers
  (run_id, profile_id, question_norm, label, field_type, options, required, answer, source)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
on conflict (run_id, question_norm) do update set
  label = excluded.label, field_type = excluded.field_type, options = excluded.options,
  required = excluded.required, answer = excluded.answer, source = excluded.source,
  review = case when jobtrace_ai_apply_run_answers.answer = excluded.answer
    then jobtrace_ai_apply_run_answers.review else '' end,
  corrected_answer = case when jobtrace_ai_apply_run_answers.answer = excluded.answer
    then jobtrace_ai_apply_run_answers.corrected_answer else '' end,
  updated_at = now()`,
			rid, pid, a.Key, a.Label, a.FieldType, nonNilSlice(a.Options), a.Required, a.Answer, a.Source)
	}
	return r.db.Pool().SendBatch(ctx, batch).Close()
}

func (r *Repository) ListRunAnswers(ctx context.Context, profileID, runID string) ([]RunAnswer, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select `+runAnswerColumns+`
from jobs.jobtrace_ai_apply_run_answers
where profile_id = $1 and run_id = $2
order by id`, pid, rid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]RunAnswer, 0)
	for rows.Next() {
		var a RunAnswer
		if err := rows.Scan(&a.Key, &a.Label, &a.FieldType, &a.Options, &a.Required, &a.Answer, &a.Source,
			&a.Review, &a.CorrectedAnswer, &a.UpdatedAt); err != nil {
			return nil, err
		}
		if a.Options == nil {
			a.Options = []string{}
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// ReviewRunAnswers marks one answer (key) or every answered question (key "")
// with review. It returns how many rows changed.
func (r *Repository) ReviewRunAnswers(ctx context.Context, profileID, runID, key, review, corrected string) (int64, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return 0, err
	}
	var tag interface{ RowsAffected() int64 }
	if key == "" {
		tag, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_run_answers
set review = $3, updated_at = now()
where profile_id = $1 and run_id = $2 and source <> 'none' and review = ''`, pid, rid, review)
	} else {
		tag, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_run_answers
set review = $4, corrected_answer = $5, updated_at = now()
where profile_id = $1 and run_id = $2 and question_norm = $3`, pid, rid, key, review, corrected)
	}
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func answerRequestKey(label string) string {
	normalized := normalizeQuestion(clampLen(label, maxLongFieldLen))
	if len(normalized) <= maxAnswerRequestKeyLen {
		return normalized
	}
	return fmt.Sprintf("sha256:%x", sha256.Sum256([]byte(normalized)))
}

func (r *Repository) RecordAnswerRequests(ctx context.Context, profileID, runID, jobTitle, company string, questions []aiQuestion) error {
	if len(questions) == 0 {
		return nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return err
	}
	// Rows are written in key order: two runs answering the same questions in
	// a different order would otherwise lock the rows crosswise and deadlock.
	type keyed struct {
		key string
		q   aiQuestion
	}
	ordered := make([]keyed, 0, len(questions))
	seen := map[string]bool{}
	for _, q := range questions {
		key := answerRequestKey(q.Label)
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		ordered = append(ordered, keyed{key, q})
	}
	sort.Slice(ordered, func(i, j int) bool { return ordered[i].key < ordered[j].key })
	batch := &pgx.Batch{}
	for _, item := range ordered {
		key, q := item.key, item.q
		label := clampLen(q.Label, maxLongFieldLen)
		// The runner asks again on every form page; a repeat from the same run
		// is not a new sighting.
		batch.Queue(`
insert into jobs.jobtrace_answer_requests
  (profile_id, question_norm, label, field_type, options, last_run_id, last_job_title, last_company)
values ($1, $2, $3, $4, $5, $6, $7, $8)
on conflict (profile_id, question_norm) do update set
  label = excluded.label, field_type = excluded.field_type, options = excluded.options,
  seen_count = jobtrace_answer_requests.seen_count +
    case when jobtrace_answer_requests.last_run_id is distinct from excluded.last_run_id then 1 else 0 end,
  last_run_id = excluded.last_run_id, last_job_title = excluded.last_job_title,
  last_company = excluded.last_company, last_seen_at = now()`,
			pid, key, label, clampLen(q.Type, 40),
			nonNilSlice(q.Options), rid, clampLen(jobTitle, 200), clampLen(company, 200))
	}
	if batch.Len() == 0 {
		return nil
	}
	return r.db.Pool().SendBatch(ctx, batch).Close()
}

func (r *Repository) ListAnswerRequests(ctx context.Context, profileID string, limit int, answeredLabels ...string) ([]AnswerRequest, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select question_norm, label, field_type, options, seen_count, last_job_title, last_company, last_seen_at
from jobs.jobtrace_answer_requests
where profile_id = $1 and dismissed_at is null
  and question_norm <> all(coalesce($3::text[], '{}'::text[]))
  and label <> all(coalesce($3::text[], '{}'::text[]))
order by seen_count desc, last_seen_at desc, question_norm
limit $2`, pid, limit, answeredLabels)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]AnswerRequest, 0)
	for rows.Next() {
		var q AnswerRequest
		if err := rows.Scan(&q.Key, &q.Label, &q.FieldType, &q.Options, &q.SeenCount, &q.LastJobTitle,
			&q.LastCompany, &q.LastSeenAt); err != nil {
			return nil, err
		}
		if q.Options == nil {
			q.Options = []string{}
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func (r *Repository) DismissAnswerRequest(ctx context.Context, profileID, key string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_answer_requests set dismissed_at = now()
where profile_id = $1 and question_norm = $2 and dismissed_at is null`, pid, key)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// ListRejectionPatterns returns manual patterns and learned patterns that
// still have at least one declined job behind them.
func (r *Repository) ListRejectionPatterns(ctx context.Context, profileID string) ([]RejectionPattern, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select p.kind, p.norm, p.label, p.source, p.muted, coalesce(h.n, 0)::int, p.updated_at
from jobs.jobtrace_rejection_patterns p
left join (
  select kind, norm, count(*) as n
  from jobs.jobtrace_rejection_hits
  where profile_id = $1
  group by kind, norm
) h on h.kind = p.kind and h.norm = p.norm
where p.profile_id = $1 and (p.source = 'manual' or coalesce(h.n, 0) > 0)
order by p.kind, coalesce(h.n, 0) desc, p.label`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]RejectionPattern, 0)
	for rows.Next() {
		var p RejectionPattern
		if err := rows.Scan(&p.Kind, &p.Key, &p.Label, &p.Source, &p.Muted, &p.Rejected, &p.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ReplaceRejectionHits sets what one declined job taught: its previous hits
// are dropped and hits (possibly none) recorded in their place.
func (r *Repository) ReplaceRejectionHits(ctx context.Context, profileID, jobID string, hits []rejectionHit) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `
delete from jobs.jobtrace_rejection_hits where profile_id = $1 and job_id = $2`, pid, jid); err != nil {
		return err
	}
	// Pattern rows are locked in (kind, norm) order, so two declines teaching
	// the same skills in a different order cannot deadlock.
	hits = slices.Clone(hits)
	sort.Slice(hits, func(i, j int) bool {
		if hits[i].Kind != hits[j].Kind {
			return hits[i].Kind < hits[j].Kind
		}
		return hits[i].Norm < hits[j].Norm
	})
	for _, hit := range hits {
		if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_rejection_patterns (profile_id, kind, norm, label)
values ($1, $2, $3, $4)
on conflict (profile_id, kind, norm) do update set updated_at = now()`,
			pid, hit.Kind, hit.Norm, hit.Label); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_rejection_hits (profile_id, job_id, kind, norm)
values ($1, $2, $3, $4)
on conflict do nothing`, pid, jid, hit.Kind, hit.Norm); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func (r *Repository) UpsertManualRejectionPattern(ctx context.Context, profileID, kind, norm, label string) (RejectionPattern, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return RejectionPattern{}, err
	}
	p := RejectionPattern{Kind: kind, Key: norm}
	// Every deck render checks each rule against each job, so the manual list
	// is capped. Re-adding an existing rule never counts against the cap.
	var manual int
	var exists bool
	if err := r.db.Pool().QueryRow(ctx, `
select count(*) filter (where source = 'manual')::int,
       coalesce(bool_or(kind = $2 and norm = $3), false)
  from jobs.jobtrace_rejection_patterns where profile_id = $1`, pid, kind, norm).Scan(&manual, &exists); err != nil {
		return RejectionPattern{}, err
	}
	if !exists && manual >= maxManualRejectionPatterns {
		return RejectionPattern{}, errRejectionPatternLimit
	}
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_rejection_patterns (profile_id, kind, norm, label, source)
values ($1, $2, $3, $4, 'manual')
on conflict (profile_id, kind, norm) do update set
  label = excluded.label, source = 'manual', muted = false, updated_at = now()
returning label, source, muted, updated_at,
  (select count(*)::int from jobs.jobtrace_rejection_hits h
   where h.profile_id = $1 and h.kind = $2 and h.norm = $3)`,
		pid, kind, norm, label).Scan(&p.Label, &p.Source, &p.Muted, &p.UpdatedAt, &p.Rejected)
	return p, err
}

// maxManualRejectionPatterns caps the rules a candidate adds by hand.
const maxManualRejectionPatterns = 200

var errRejectionPatternLimit = errors.New("rejection pattern limit reached")

// RemoveRejectionPattern deletes a manual pattern and mutes a learned one, so a
// learned pattern stays off even when more declines would re-teach it.
func (r *Repository) RemoveRejectionPattern(ctx context.Context, profileID, kind, norm string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	var source string
	err = r.db.Pool().QueryRow(ctx, `
select source from jobs.jobtrace_rejection_patterns
where profile_id = $1 and kind = $2 and norm = $3`, pid, kind, norm).Scan(&source)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if source == "manual" {
		// A rule the declines also taught keeps its hits; deleting the row
		// would let the next decline re-create it at full weight. Muting it as
		// learned keeps it off, as removing a learned rule does.
		_, err = r.db.Pool().Exec(ctx, `
with taught as (
  select exists (select 1 from jobs.jobtrace_rejection_hits
                  where profile_id = $1 and kind = $2 and norm = $3) as yes
), muted as (
  update jobs.jobtrace_rejection_patterns
     set source = 'learned', muted = true, updated_at = now()
   where profile_id = $1 and kind = $2 and norm = $3 and (select yes from taught)
)
delete from jobs.jobtrace_rejection_patterns
 where profile_id = $1 and kind = $2 and norm = $3 and not (select yes from taught)`, pid, kind, norm)
	} else {
		_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_rejection_patterns set muted = true, updated_at = now()
where profile_id = $1 and kind = $2 and norm = $3`, pid, kind, norm)
	}
	return err == nil, err
}

// coverLetterAttacher links a drafted letter to an application that has none.
type coverLetterAttacher interface {
	AttachCoverLetterIfMissing(ctx context.Context, profileID, applicationID, coverLetterID string) error
}

// AttachCoverLetterIfMissing never replaces a letter the candidate chose.
func (r *Repository) AttachCoverLetterIfMissing(ctx context.Context, profileID, applicationID, coverLetterID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return err
	}
	cid, err := database.ParseUUID(coverLetterID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_applications set cover_letter_id = $3, updated_at = now()
where id = $1 and profile_id = $2 and cover_letter_id is null and status = 'saved'`, aid, pid, cid)
	return err
}

// AIApplyRanFor reports which of the profile's applications have any AI Apply
// run, in any state: those are no longer matches waiting for a decision.
func (r *Repository) AIApplyRanFor(ctx context.Context, profileID string, applicationIDs []string) (map[string]bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	if len(applicationIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select distinct application_id::text
  from jobs.jobtrace_ai_apply_runs
 where profile_id = $1 and application_id = any($2::uuid[])`, pid, applicationIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out[id] = true
	}
	return out, rows.Err()
}

const waitingForReview = `
from jobs.jobtrace_applications a
where a.profile_id = $1 and a.status = 'saved' and a.job_id is not null
  and a.created_at > $2
  and not exists (
    select 1 from jobs.jobtrace_ai_apply_runs r where r.application_id = a.id
  )`

// CountAIApplyWaitingForReview counts tracked jobs still waiting on the
// candidate: saved applications for a board job, tracked in the last two
// weeks, that AI Apply never ran.
func (r *Repository) CountAIApplyWaitingForReview(ctx context.Context, profileID string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `select count(*)::int `+waitingForReview, pid, time.Now().Add(-matchReviewWindow)).Scan(&n)
	return n, err
}

func (r *Repository) ListWaitingMatches(ctx context.Context, profileID string) ([]Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `select a.id::text, a.job_id::text, a.job_title, a.job_company,
		a.status, a.created_at, a.applied_at `+waitingForReview+` order by a.updated_at desc, a.id desc`,
		pid, time.Now().Add(-matchReviewWindow))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var matches []Application
	for rows.Next() {
		var match Application
		var applied pgtype.Timestamptz
		if err := rows.Scan(&match.ID, &match.JobID, &match.JobTitle, &match.JobCompany, &match.Status, &match.CreatedAt, &applied); err != nil {
			return nil, err
		}
		if applied.Valid {
			match.AppliedAt = &applied.Time
		}
		matches = append(matches, match)
	}
	return matches, rows.Err()
}

// AnswerAIApplyRun stores the approved answers of a run that waits on a
// question. False when it no longer does.
func (r *Repository) AnswerAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	payload, err := json.Marshal(answers)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
   set approved = true, approved_answers = $3::jsonb, updated_at = now()
 where profile_id = $1 and id = $2 and status = 'needs_user' and reason like 'unknown-field:%'`,
		pid, rid, payload)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}
