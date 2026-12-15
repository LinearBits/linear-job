package jobs

import "context"

// skippedApplyCandidate is a job within the candidate's preferences that AI
// Apply must not take (applySkipReason), with the machine-readable reason.
type skippedApplyCandidate struct {
	Job    JobSummary
	Reason string
}

// listApplyCandidates returns the unreviewed active jobs within prefs that AI
// Apply may queue, and separately the ones the candidate's eligibility rules
// out (work country, sponsorship, clearance), so no caller can queue those.
func (h *Handler) listApplyCandidates(ctx context.Context, resumeID, profileID, remote string, prefs ApplyPreferences, reviewed map[string]bool) ([]JobSummary, []skippedApplyCandidate, error) {
	workMode := ""
	if prefs.RemotePref == "hybrid" {
		workMode = "hybrid"
	}
	seen := make(map[string]bool)
	matched := make([]JobSummary, 0, maxReviewCandidateScan)
	// The vault's sponsorship and clearance rules filter the scan itself, so
	// ineligible roles never take candidate slots.
	eligibility := h.viewerEligibility(ctx, profileID)
	for _, sortOrder := range []string{"match", "fresh"} {
		maxScan := maxReviewCandidateScan
		if sortOrder == "match" {
			maxScan = reviewCandidatePoolSize
		}
		for offset := 0; offset < maxScan; offset += reviewCandidatePoolSize {
			filter := JobFilter{
				SkipAggregates: true,
				Status:         "active", Remote: remote, WorkMode: workMode, Sort: sortOrder,
				ResumeID: resumeID, MutedBy: profileID,
				Limit: reviewCandidatePoolSize, Offset: int32(offset),
			}
			applyEligibility(&filter, eligibilityChoice{}, eligibility)
			page, err := h.repo.ListJobs(ctx, filter)
			if err != nil {
				return nil, nil, err
			}
			for _, job := range page.Jobs {
				if seen[job.ID] {
					continue
				}
				seen[job.ID] = true
				if !reviewed[job.ID] && job.applicationEligibility().CanApply && matchesPreferences(job, prefs) {
					matched = append(matched, job)
				}
			}
			if len(page.Jobs) == 0 || int64(offset)+int64(len(page.Jobs)) >= page.Total {
				break
			}
		}
	}
	if len(matched) == 0 {
		return matched, nil, nil
	}
	reasons, err := h.applySkipReasons(ctx, profileID, matched)
	if err != nil {
		return nil, nil, err
	}
	candidates := make([]JobSummary, 0, len(matched))
	var skipped []skippedApplyCandidate
	for _, job := range matched {
		if reason := reasons[job.ID]; reason != "" {
			skipped = append(skipped, skippedApplyCandidate{Job: job, Reason: reason})
			continue
		}
		candidates = append(candidates, job)
	}
	return candidates, skipped, nil
}

// reviewDeckCard is a review-deck card; SkipReason (an applySkip code) says
// why approving it saves the job without queueing AI Apply.
type reviewDeckCard struct {
	ReviewCard
	SkipReason string `json:"skipReason,omitempty"`
}

// withSkippedCandidates deals the skipped jobs into the deck too, so the
// candidate sees why AI Apply holds them back, and returns their reasons.
func withSkippedCandidates(candidates []JobSummary, skipped []skippedApplyCandidate) ([]JobSummary, map[string]string) {
	reasons := make(map[string]string, len(skipped))
	for _, s := range skipped {
		reasons[s.Job.ID] = s.Reason
		candidates = append(candidates, s.Job)
	}
	return candidates, reasons
}

// reviewDeckOrder ranks cards AI Apply may take ahead of skipped ones, then
// by the blended rank.
func reviewDeckOrder(a, b reviewDeckCard) bool {
	if (a.SkipReason == "") != (b.SkipReason == "") {
		return a.SkipReason == ""
	}
	return a.Rank.Score > b.Rank.Score
}
