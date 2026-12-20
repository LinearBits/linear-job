package jobs

import (
	"context"
	"fmt"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

// jobTarget is the part of a posting that decides whether and how to apply.
// Job is the canonical posting; the stored email and link belong to the row
// that was asked for, which is what employerApplyEmail reads.
type jobTarget struct {
	Job              JobSummary
	VisibleToViewer  bool
	StoredApplyEmail string
	StoredApplyURL   string
}

// jobTargetStore is optional so handler fakes need not implement it.
type jobTargetStore interface {
	ListJobTargets(ctx context.Context, ids []string, profileID string) (map[string]jobTarget, error)
}

// loadJobTargets returns the postings profileID may read, keyed by the id as
// given. An id that is missing, hidden or another member's is absent.
func (h *Handler) loadJobTargets(ctx context.Context, ids []string, profileID string) (map[string]jobTarget, error) {
	if len(ids) == 0 {
		return map[string]jobTarget{}, nil
	}
	if store, ok := h.repo.(jobTargetStore); ok {
		return store.ListJobTargets(ctx, ids, profileID)
	}
	out := make(map[string]jobTarget, len(ids))
	for _, id := range ids {
		if _, done := out[id]; done {
			continue
		}
		job, err := h.repo.GetJob(ctx, id)
		if err != nil || job == nil || (job.OwnerProfileID != "" && job.OwnerProfileID != profileID) {
			continue
		}
		visible, err := h.jobVisibleTo(ctx, id, profileID)
		out[id] = jobTarget{
			Job:              job.JobSummary,
			VisibleToViewer:  err == nil && visible,
			StoredApplyEmail: job.ApplyEmail,
			StoredApplyURL:   job.ApplyURL,
		}
	}
	return out, nil
}

func (r *Repository) ListJobTargets(ctx context.Context, ids []string, profileID string) (map[string]jobTarget, error) {
	viewer, err := optionalProfileUUID(profileID)
	if err != nil {
		return nil, err
	}
	uids := make([]pgtype.UUID, 0, len(ids))
	rawByID := make(map[string][]string, len(ids))
	for _, raw := range ids {
		uid, ok := database.ResourceUUID(raw)
		if !ok {
			continue
		}
		key := database.PgUUIDString(uid)
		if _, dup := rawByID[key]; !dup {
			uids = append(uids, uid)
		}
		rawByID[key] = append(rawByID[key], raw)
	}
	out := make(map[string]jobTarget, len(ids))
	if len(uids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  asked.id::text, asked.apply_email, asked.apply_url,
  (asked.owner_profile_id is null or coalesce(asked.owner_profile_id = $2::uuid, false)),
  j.id::text, c.name, c.ats_provider, j.title, j.apply_url, j.apply_email,
  j.status, j.posted_at, j.first_seen_at, j.last_seen_at
from linear_job.jobtrace_jobs asked
join linear_job.jobtrace_jobs j on j.id = coalesce(asked.canonical_job_id, asked.id)
join linear_job.jobtrace_companies c on c.id = j.company_id
where asked.id = any($1::uuid[]) and not asked.hidden and not j.hidden
  and (j.owner_profile_id is null or coalesce(j.owner_profile_id = $2::uuid, false))`, uids, viewer)
	if err != nil {
		return nil, fmt.Errorf("job target lookup: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var askedID, applyEmail string
		var target jobTarget
		var postedAt, firstSeenAt, lastSeenAt pgtype.Timestamptz
		job := &target.Job
		if err := rows.Scan(
			&askedID, &target.StoredApplyEmail, &target.StoredApplyURL, &target.VisibleToViewer,
			&job.ID, &job.CompanyName, &job.Source, &job.Title, &job.ApplyURL, &applyEmail,
			&job.Status, &postedAt, &firstSeenAt, &lastSeenAt,
		); err != nil {
			return nil, fmt.Errorf("job target lookup: %w", err)
		}
		job.ApplyEmail = firstNonEmpty(applyEmail, ExtractMailto(job.ApplyURL))
		job.PostedAt = pgTimestamptzPtr(postedAt)
		job.FirstSeenAt = database.PgTimestamptzTime(firstSeenAt)
		job.LastSeenAt = database.PgTimestamptzTime(lastSeenAt)
		for _, raw := range rawByID[askedID] {
			out[raw] = target
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("job target lookup: %w", err)
	}
	return out, nil
}

// applicationsByID reads profileID's applications in one lookup, keyed by the
// id as given. An id that is missing or another member's is absent.
func (h *Handler) applicationsByID(ctx context.Context, profileID string, ids []string) (map[string]*Application, error) {
	out := make(map[string]*Application, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	apps, err := h.repo.ListApplicationsByIDs(ctx, profileID, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]*Application, len(apps))
	for i := range apps {
		byID[apps[i].ID] = &apps[i]
	}
	for _, raw := range ids {
		key := raw
		if uid, ok := database.ResourceUUID(raw); ok {
			key = database.PgUUIDString(uid)
		}
		if app := byID[key]; app != nil {
			out[raw] = app
		}
	}
	return out, nil
}
