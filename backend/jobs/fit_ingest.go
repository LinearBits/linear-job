package jobs

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
)

const (
	ingestFitStartupDelay = 4 * time.Minute
	ingestFitInterval     = 15 * time.Minute
	// ingestFitResumeCap bounds the résumés one pass scores for.
	ingestFitResumeCap = 200
	// ingestFitJobCap bounds the unscored jobs one pass scores per résumé;
	// newest first, so new postings are scored first and later passes reach
	// the rest of the catalog.
	ingestFitJobCap = int32(500)
)

// StartIngestScoringWorker scores newly ingested canonical jobs for active
// résumés (saved searches, autopilot, recent board use) so new postings have a
// match score before anyone opens the board. Passes are skipped while enabled
// is off.
func StartIngestScoringWorker(ctx context.Context, h *Handler, enabled access.Switch) {
	if h == nil || h.resumes == nil {
		return
	}
	if _, ok := h.repo.(ingestFitStore); !ok {
		return
	}
	run := func() {
		if !enabled.On(ctx) {
			return
		}
		resumes, jobs, err := h.ScoreNewJobsForActiveResumes(ctx)
		if err != nil {
			slog.Warn("jobs: ingest scoring pass failed", "error", err)
			return
		}
		if jobs > 0 {
			slog.Info("jobs: ingest scoring pass", "resumes", resumes, "jobs", jobs)
		}
	}
	if !sleepOrDoneJobs(ctx, ingestFitStartupDelay) {
		return
	}
	run()
	ticker := time.NewTicker(ingestFitInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}

// ScoreNewJobsForActiveResumes runs one score-on-ingest pass and reports how
// many résumés got new scores and how many jobs were scored in all.
func (h *Handler) ScoreNewJobsForActiveResumes(ctx context.Context) (int, int, error) {
	store, ok := h.repo.(ingestFitStore)
	if !ok || h.resumes == nil {
		return 0, 0, nil
	}
	active, err := store.ListActiveFitResumes(ctx, ingestFitResumeCap)
	if err != nil {
		return 0, 0, err
	}
	resumes, jobs := 0, 0
	for _, fr := range active {
		if err := ctx.Err(); err != nil {
			return resumes, jobs, err
		}
		// A résumé whose board rescore is running gets its scores from it.
		if boardScoreRuns.running(fr.ResumeID) {
			continue
		}
		n, err := h.scoreNewJobsForResume(ctx, store, fr)
		if err != nil {
			slog.Warn("jobs: ingest scoring failed", "resume", fr.ResumeID, "error", err)
			continue
		}
		if n > 0 {
			resumes++
			jobs += n
		}
	}
	return resumes, jobs, nil
}

// scoreNewJobsForResume scores the résumé's newest unscored jobs, lexicon
// only: blending needs the board's ANN pass, and a lexicon-only write never
// replaces a blended score.
func (h *Handler) scoreNewJobsForResume(ctx context.Context, store ingestFitStore, fr fitResume) (int, error) {
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, fr.ResumeID, fr.ProfileID)
	if err != nil || !found || len(mapping) == 0 || strings.TrimSpace(string(mapping)) == "null" {
		return 0, err
	}
	candidates, err := store.ListActiveJobsForMatch(ctx, fr.ProfileID, fr.ResumeID, ingestFitJobCap)
	if err != nil || len(candidates) == 0 {
		return 0, err
	}
	matcher := newResumeMatcher(mapping)
	scores := make(map[string]MatchResult, len(candidates))
	for _, job := range candidates {
		scores[job.ID] = scoreFit(matcher, job, 0).Result()
	}
	if failed := writeMatchScores(ctx, store, fr.ResumeID, scores); failed > 0 {
		slog.Warn("jobs: ingest scoring persisted partially", "resume", fr.ResumeID, "failed", failed, "total", len(scores))
		return len(scores) - failed, nil
	}
	return len(scores), nil
}
