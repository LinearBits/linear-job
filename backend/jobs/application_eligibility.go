package jobs

import (
	"context"
	"fmt"
	"time"

	"github.com/LinearBits/linear-job/eligibility"
)

type applicationUnavailableError struct{ reason string }

func (e *applicationUnavailableError) Error() string { return e.reason }

func (j JobSummary) applicationEligibility() eligibility.Result {
	return eligibility.EvaluateWithLastSeen(j.Status, j.PostedAt, j.FirstSeenAt, j.LastSeenAt, time.Now())
}

func (h *Handler) applicationEligibilityReason(ctx context.Context, jobID, profileID string) (string, error) {
	if jobID == "" {
		return "", nil
	}
	job, err := h.repo.GetJob(ctx, jobID)
	if err != nil {
		return "", fmt.Errorf("could not verify job availability: %w", err)
	}
	if job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != profileID) {
		return "This posting is no longer available.", nil
	}
	if result := job.applicationEligibility(); !result.CanApply {
		return result.Reason, nil
	}
	return "", nil
}
