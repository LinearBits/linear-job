package jobs

import "context"

func (h *Handler) listApplyCandidates(ctx context.Context, resumeID, profileID, remote string, prefs ApplyPreferences, reviewed map[string]bool) ([]JobSummary, error) {
	workMode := ""
	if prefs.RemotePref == "hybrid" {
		workMode = "hybrid"
	}
	seen := make(map[string]bool)
	candidates := make([]JobSummary, 0, maxReviewCandidateScan)
	for _, sortOrder := range []string{"match", "fresh"} {
		maxScan := maxReviewCandidateScan
		if sortOrder == "match" {
			maxScan = reviewCandidatePoolSize
		}
		for offset := 0; offset < maxScan; offset += reviewCandidatePoolSize {
			page, err := h.repo.ListJobs(ctx, JobFilter{
				SkipAggregates: true,
				Status:         "active", Remote: remote, WorkMode: workMode, Sort: sortOrder,
				ResumeID: resumeID, MutedBy: profileID,
				Limit: reviewCandidatePoolSize, Offset: int32(offset),
			})
			if err != nil {
				return nil, err
			}
			for _, job := range page.Jobs {
				if seen[job.ID] {
					continue
				}
				seen[job.ID] = true
				if !reviewed[job.ID] && job.applicationEligibility().CanApply && matchesPreferences(job, prefs) {
					candidates = append(candidates, job)
				}
			}
			if len(page.Jobs) == 0 || int64(offset)+int64(len(page.Jobs)) >= page.Total {
				break
			}
		}
	}
	return candidates, nil
}
