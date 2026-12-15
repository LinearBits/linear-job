package jobs

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// jobVisibilityStore is optional so handler fakes need not implement it.
type jobVisibilityStore interface {
	JobVisibleTo(ctx context.Context, jobID, profileID string) (bool, error)
}

// jobsForMatchByOwnerStore filters batch job lookups by hidden/owner in SQL.
type jobsForMatchByOwnerStore interface {
	ListJobsForMatchForOwner(ctx context.Context, ids []string, ownerProfileID string) ([]JobMatchData, error)
}

// jobVisibleTo reports whether profileID may track jobID: any shared-catalog
// job, or one of the member's own private extension clips. Hidden rows and
// another member's clip answer false, exactly like a job that does not exist.
func (h *Handler) jobVisibleTo(ctx context.Context, jobID, profileID string) (bool, error) {
	store, ok := h.repo.(jobVisibilityStore)
	if !ok {
		return true, nil
	}
	return store.JobVisibleTo(ctx, jobID, profileID)
}

// listJobsForMatch returns match rows for ids that are visible to profileID
// (non-hidden shared catalog jobs plus profileID's own private clips).
func (h *Handler) listJobsForMatch(ctx context.Context, ids []string, profileID string) ([]JobMatchData, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	if store, ok := h.repo.(jobsForMatchByOwnerStore); ok {
		return store.ListJobsForMatchForOwner(ctx, ids, profileID)
	}
	jobs, err := h.repo.ListJobsForMatch(ctx, ids)
	if err != nil {
		return nil, err
	}
	vis, hasVis := h.repo.(jobVisibilityStore)
	if !hasVis {
		return jobs, nil
	}
	filtered := make([]JobMatchData, 0, len(jobs))
	for _, job := range jobs {
		ok, verr := vis.JobVisibleTo(ctx, job.ID, profileID)
		if verr != nil {
			return nil, verr
		}
		if ok {
			filtered = append(filtered, job)
		}
	}
	return filtered, nil
}

// optionalProfileUUID is a profile id as a nullable UUID: "" is NULL, which
// matches no owner, so only shared-catalog rows qualify.
func optionalProfileUUID(profileID string) (pgtype.UUID, error) {
	if profileID == "" {
		return pgtype.UUID{}, nil
	}
	return database.ParseUUID(profileID)
}

func (r *Repository) JobVisibleTo(ctx context.Context, jobID, profileID string) (bool, error) {
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, nil
	}
	var viewer pgtype.UUID
	if profileID != "" {
		if viewer, err = database.ParseUUID(profileID); err != nil {
			return false, nil
		}
	}
	var visible bool
	err = r.db.Pool().QueryRow(ctx, `
select not hidden and (owner_profile_id is null or coalesce(owner_profile_id = $2::uuid, false))
from linear_job.jobtrace_jobs where id = $1`, jid, viewer).Scan(&visible)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return visible, err
}
