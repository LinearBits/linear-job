package jobs

import "context"

// savedSameJobStore finds the application already saved for a catalog job from
// another website. Handler fakes may leave it out.
type savedSameJobStore interface {
	FindSavedSameJob(ctx context.Context, profileID, jobID string) (applicationID string, err error)
}

// savedSameJob keeps one application per job: a job saved from Indeed is not
// tracked a second time when it is found again in search.
func (h *Handler) savedSameJob(ctx context.Context, profileID, jobID string) (*Application, error) {
	finder, ok := h.repo.(savedSameJobStore)
	if !ok {
		return nil, nil
	}
	id, err := finder.FindSavedSameJob(ctx, profileID, jobID)
	if err != nil || id == "" {
		return nil, err
	}
	return h.repo.GetApplication(ctx, id, profileID)
}
