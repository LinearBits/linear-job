package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// matchScorePersistTimeout bounds the detached write started by a request path,
// which has no caller left to cancel it once the response is written.
const matchScorePersistTimeout = 15 * time.Second

// scoreStore is the persisted-match-score side of the store. It is deliberately
// separate from Store and reached by type assertion: a score is derived and
// disposable, so a store that cannot write one degrades to "no score yet"
// exactly like a write that fails, and neither can break the caller.
type scoreStore interface {
	UpsertMatchScore(ctx context.Context, resumeID, jobID string, m MatchResult) error
}

// The scoreStore assertion is checked at run time, so a Repository that drifted
// out of the interface would silently stop scoring instead of failing to build.
// Pin it here.
var _ scoreStore = (*Repository)(nil)

// clampScore keeps a score inside the 0-100 check constraint on
// jobtrace_match_scores. Out-of-range would abort the insert and silently leave
// the pair unscored, so it is clamped rather than trusted.
func clampScore(n int) int32 {
	if n < 0 {
		return 0
	}
	if n > 100 {
		return 100
	}
	return int32(n)
}

// storedScorerVersion is the scorer_version a score is stored under; a result
// from outside scoreFit is labeled by whether a vector score was blended in.
func storedScorerVersion(m MatchResult) string {
	switch {
	case m.ScorerVersion == scorerLexiconV1 || m.ScorerVersion == scorerHybridV1:
		return m.ScorerVersion
	case m.VectorScore > 0:
		return scorerHybridV1
	}
	return scorerLexiconV1
}

// UpsertMatchScore stores one job's score against one resume, overwriting any
// earlier score for the pair unless that would replace a blended score with a
// lexicon-only one.
func (r *Repository) UpsertMatchScore(ctx context.Context, resumeID, jobID string, m MatchResult) error {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	count := m.RequirementCount
	if count < 0 {
		count = 0
	}
	return r.db.Q.UpsertJobtraceMatchScore(ctx, postgres.UpsertJobtraceMatchScoreParams{
		Column1:          rid,
		Column2:          jid,
		Score:            clampScore(m.Score),
		SkillScore:       clampScore(m.SkillScore),
		RoleScore:        clampScore(m.RoleScore),
		VectorScore:      clampScore(m.VectorScore),
		Verdict:          m.Verdict,
		Confidence:       m.Confidence,
		RequirementCount: int32(count),
		MatchedSkills:    nonNilSlice(m.MatchedSkills),
		MissingSkills:    nonNilSlice(m.MissingSkills),
		ScorerVersion:    storedScorerVersion(m),
	})
}

// matchScoreBatchStore writes many of one résumé's scores per round trip. A
// board rescore persists up to boardScoreJobCap pairs; one statement each held
// a pool connection for thousands of sequential round trips per résumé save.
type matchScoreBatchStore interface {
	UpsertMatchScores(ctx context.Context, resumeID string, scores map[string]MatchResult) (failed int, err error)
}

var _ matchScoreBatchStore = (*Repository)(nil)

const matchScoreBatchSize = 500

// UpsertMatchScores is UpsertMatchScore for a set of jobs, in chunks. A job
// deleted since it was scored is skipped rather than failing its chunk; failed
// counts the pairs of chunks that did fail, and err is the last such error. A
// lexicon-only score never overwrites a blended row.
func (r *Repository) UpsertMatchScores(ctx context.Context, resumeID string, scores map[string]MatchResult) (int, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return len(scores), err
	}
	type pair struct {
		id pgtype.UUID
		m  MatchResult
	}
	pairs := make([]pair, 0, len(scores))
	failed := 0
	var lastErr error
	for jobID, m := range scores {
		jid, err := database.ParseUUID(jobID)
		if err != nil {
			failed++
			lastErr = err
			continue
		}
		pairs = append(pairs, pair{jid, m})
	}
	for start := 0; start < len(pairs); start += matchScoreBatchSize {
		if err := ctx.Err(); err != nil {
			return failed + len(pairs) - start, err
		}
		chunk := pairs[start:min(start+matchScoreBatchSize, len(pairs))]
		ids := make([]pgtype.UUID, len(chunk))
		score, skill, role, vector, reqs := make([]int32, len(chunk)), make([]int32, len(chunk)), make([]int32, len(chunk)), make([]int32, len(chunk)), make([]int32, len(chunk))
		verdicts, confidences, versions := make([]string, len(chunk)), make([]string, len(chunk)), make([]string, len(chunk))
		matched, missing := make([][]byte, len(chunk)), make([][]byte, len(chunk))
		for i, p := range chunk {
			ids[i] = p.id
			score[i], skill[i], role[i], vector[i] = clampScore(p.m.Score), clampScore(p.m.SkillScore), clampScore(p.m.RoleScore), clampScore(p.m.VectorScore)
			reqs[i] = int32(max(p.m.RequirementCount, 0))
			verdicts[i], confidences[i], versions[i] = p.m.Verdict, p.m.Confidence, storedScorerVersion(p.m)
			matched[i], _ = json.Marshal(nonNilSlice(p.m.MatchedSkills))
			missing[i], _ = json.Marshal(nonNilSlice(p.m.MissingSkills))
		}
		if _, err := r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_match_scores
  (resume_id, job_id, score, skill_score, role_score, vector_score, verdict, confidence,
   requirement_count, matched_skills, missing_skills, scorer_version, scored_at)
select $1::uuid, s.job_id, s.score, s.skill_score, s.role_score, s.vector_score, s.verdict, s.confidence,
       s.requirement_count,
       array(select jsonb_array_elements_text(s.matched)),
       array(select jsonb_array_elements_text(s.missing)),
       s.scorer_version,
       now()
from unnest($2::uuid[], $3::int[], $4::int[], $5::int[], $6::int[], $7::text[], $8::text[], $9::int[], $10::jsonb[], $11::jsonb[], $12::text[])
  as s(job_id, score, skill_score, role_score, vector_score, verdict, confidence, requirement_count, matched, missing, scorer_version)
join linear_job.jobtrace_jobs j on j.id = s.job_id
on conflict (resume_id, job_id) do update
  set score             = excluded.score,
      skill_score       = excluded.skill_score,
      role_score        = excluded.role_score,
      vector_score      = excluded.vector_score,
      verdict           = excluded.verdict,
      confidence        = excluded.confidence,
      requirement_count = excluded.requirement_count,
      matched_skills    = excluded.matched_skills,
      missing_skills    = excluded.missing_skills,
      scorer_version    = excluded.scorer_version,
      scored_at         = now()
  where excluded.vector_score > 0 or linear_job.jobtrace_match_scores.vector_score = 0`,
			rid, ids, score, skill, role, vector, verdicts, confidences, reqs, matched, missing, versions); err != nil {
			failed += len(chunk)
			lastErr = err
		}
	}
	return failed, lastErr
}

// writeMatchScores persists scores in batches when the store can, else one
// pair at a time, and reports how many pairs failed.
func writeMatchScores(ctx context.Context, store scoreStore, resumeID string, scores map[string]MatchResult) int {
	if batch, ok := store.(matchScoreBatchStore); ok {
		failed, err := batch.UpsertMatchScores(ctx, resumeID, scores)
		if err != nil {
			slog.Warn("jobs: match score batch upsert failed", "resume", resumeID, "failed", failed, "error", err)
		}
		return failed
	}
	failed := 0
	for jobID, m := range scores {
		if err := store.UpsertMatchScore(ctx, resumeID, jobID, m); err != nil {
			failed++
			slog.Warn("jobs: match score upsert failed", "resume", resumeID, "job", jobID, "error", err)
		}
	}
	return failed
}

// InvalidateMatchScoresForResume drops every score computed from a resume's
// mapping. A score only describes the resume text it was scored against, so
// this must be called whenever that mapping changes; the rows are recomputed by
// the next scoring pass. Resume deletion is already covered by the FK cascade.
func (r *Repository) InvalidateMatchScoresForResume(ctx context.Context, resumeID string) (int, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.DeleteJobtraceMatchScoresByResume(ctx, rid)
	return int(n), err
}

// persistMatchScores writes scores best-effort. Failures never fail the request
// that produced the scores, but they are counted and escalated to Error when any
// upsert fails so ops can see silent board-score drift.
func (h *Handler) persistMatchScores(ctx context.Context, resumeID string, scores map[string]MatchResult) {
	store, ok := h.repo.(scoreStore)
	if !ok {
		return
	}
	if failed := writeMatchScores(ctx, store, resumeID, scores); failed > 0 {
		slog.Error("jobs: match score persist incomplete", "resume", resumeID, "failed", failed, "total", len(scores))
	}
}

// persistMatchScoresDetached persists off the caller's goroutine, on a context
// that survives the response. A user request must neither wait for the score
// write nor see it fail, so the write is decoupled from the request's lifetime
// rather than merely having its error ignored.
func (h *Handler) persistMatchScoresDetached(ctx context.Context, resumeID string, scores map[string]MatchResult) {
	if len(scores) == 0 {
		return
	}
	if _, ok := h.repo.(scoreStore); !ok {
		return
	}
	detached, cancel := context.WithTimeout(context.WithoutCancel(ctx), matchScorePersistTimeout)
	safe.Go(detached, "jobs.persist_match_scores", func(ctx context.Context) {
		defer cancel()
		h.persistMatchScores(ctx, resumeID, scores)
	})
}
