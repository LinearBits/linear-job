package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const studioBatchSize = 12

// Studio ranks only on explicit request. Keep this path independent of the
// board's stored scores, background scoring, and embedding retrieval.
func (h *Handler) handleStudioMatches(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	id := r.PathValue("id")
	p, mapping, ok := h.ownedResume(w, r, id)
	if !ok {
		return
	}
	applicant, ok := studioApplicantFrom(mapping)
	if !ok {
		httputil.WriteErr(w, http.StatusUnprocessableEntity, "Add skills or experience to your résumé before ranking jobs.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 36*time.Second)
	defer cancel()
	ai, err := h.resolveAIFeatureClient(ctx, p.ID, FeatureResume, ModeUser)
	if err != nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "Could not load your AI provider.")
		return
	}
	if !ai.Enabled() {
		httputil.WriteErr(w, http.StatusPreconditionFailed, "Connect an AI provider to rank jobs.")
		return
	}
	if !ai.IsPersonal() {
		if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAIResume); code != 0 {
			httputil.WriteErr(w, code, msg)
			return
		}
	}
	jobs, openings, err := h.studioShortlist(ctx, p.ID, applicant)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "Could not load recent jobs.")
		return
	}
	page := ResumeMatchesPage{ResumeID: id, Scoring: "ready", Matches: []ResumeJobMatch{}}
	if len(jobs) == 0 {
		httputil.WriteJSON(w, http.StatusOK, page)
		return
	}
	input := studioInput{Applicant: applicant, Jobs: openings}
	prompt, _ := json.Marshal(input)
	// Recheck provider, ownership and current job visibility on every request.
	// Cache only validated decisions, never a profile, key, or catalog row.
	hash := sha256.New()
	fmt.Fprintf(hash, "%s\x00%s\x00%s\x00%s\x00%t", p.ID, id, ai.Provider(), ai.Model(), ai.IsPersonal())
	for _, job := range jobs {
		fmt.Fprintf(hash, "\x00%s", job.ID)
	}
	hash.Write(prompt)
	fits, err := h.studioMatches.load(string(hash.Sum(nil)), func() ([]studioFit, error) {
		start := time.Now()
		raw, err := ai.CompleteJSON(ctx, studioSystem, string(prompt), "studio_job_matches", studioSchema(), 128+120*len(jobs))
		var result []studioFit
		if err == nil {
			result, err = input.validate(raw)
		}
		if err != nil {
			// A provider error can contain echoed résumé text.
			err = errors.New("could not rank the job shortlist")
		}
		h.noteFeatureUsage(ctx, p.ID, FeatureResume, ai, start, err)
		return result, err
	})
	if err != nil {
		httputil.WriteErr(w, http.StatusBadGateway, "Your AI provider couldn’t rank these jobs. Try again.")
		return
	}
	for _, fit := range fits {
		match := MatchResult{
			ScorerVersion: "llm-v1", Score: *fit.Score, Summary: fit.Reason,
			Verdict: verdictForScore(*fit.Score), MatchedSkills: fit.Matched, MissingSkills: fit.Missing,
		}
		match.fillEmptyLists()
		page.Matches = append(page.Matches, ResumeJobMatch{Job: jobs[fit.N-1], Match: match})
	}
	httputil.WriteJSON(w, http.StatusOK, page)
}

// Use inexpensive catalog filters to limit the text sent to the provider.
// Title overlap breaks ties in discovery only. All displayed scores and the
// final order come from the single LLM response.
func (h *Handler) studioShortlist(ctx context.Context, owner string, applicant studioApplicant) ([]JobSummary, []studioOpening, error) {
	f := JobFilter{
		Status:            "active",
		Sort:              "fresh",
		SkipAggregates:    true,
		MutedBy:           owner,
		ViewerProfileID:   owner,
		Limit:             maxLimit,
		boardFilterExtras: boardFilterExtras{ApplyableOnly: true},
	}
	applyEligibility(&f, eligibilityChoice{}, h.viewerEligibility(ctx, owner))
	for _, skill := range applicant.Skills {
		if token := declaredSkillToken(skill); token != "" {
			f.Skills = append(f.Skills, token)
			if len(f.Skills) == 12 {
				break
			}
		}
	}
	page, err := h.repo.ListJobs(ctx, f)
	if err == nil && len(page.Jobs) == 0 && len(f.Skills) > 0 {
		f.Skills = nil
		page, err = h.repo.ListJobs(ctx, f)
	}
	if err != nil || len(page.Jobs) == 0 {
		return nil, nil, err
	}
	terms := roleTerms(applicant.Headline + " " + strings.Join(applicant.Roles, " "))
	priority := make(map[string]int)
	for _, j := range page.Jobs {
		priority[j.ID], _ = scoreRoleAlignment(terms, JobMatchData{Title: j.Title, Department: j.Department})
	}
	sort.SliceStable(page.Jobs, func(i, j int) bool {
		return priority[page.Jobs[i].ID] > priority[page.Jobs[j].ID]
	})
	ids := make([]string, 0, studioBatchSize)
	byID := make(map[string]JobSummary)
	for _, j := range page.Jobs {
		if _, seen := byID[j.ID]; seen || j.ID == "" {
			continue
		}
		ids = append(ids, j.ID)
		byID[j.ID] = j
		if len(ids) == studioBatchSize {
			break
		}
	}
	details, err := h.listJobsForMatch(ctx, ids, owner)
	if err != nil {
		return nil, nil, err
	}
	descriptions := make(map[string]string)
	for _, d := range details {
		descriptions[d.ID] = d.Description
	}
	var jobs []JobSummary
	var openings []studioOpening
	for _, id := range ids {
		description, ok := descriptions[id]
		if !ok {
			continue
		}
		job := byID[id]
		jobs = append(jobs, job)
		openings = append(openings, studioOpening{N: len(jobs), Title: studioText(job.Title, 110),
			Department: studioText(job.Department, 65), Description: studioExcerpt(description)})
	}
	return jobs, openings, nil
}
