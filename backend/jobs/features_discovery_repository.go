package jobs

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// --- Repository implementations ---

func (r *Repository) ListCountryFacets(ctx context.Context, status string) ([]FeatureCountryFacet, error) {
	rows, err := r.db.Q.FacetCountJobtraceCountries(ctx, status)
	if err != nil {
		return nil, err
	}
	out := make([]FeatureCountryFacet, len(rows))
	for i, row := range rows {
		out[i] = FeatureCountryFacet{Country: row.Value, Count: row.Count}
	}
	return out, nil
}

func (r *Repository) resolveCanonicalUUID(ctx context.Context, id string) (pgtype.UUID, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return pgtype.UUID{}, err
	}
	cid, err := r.db.Q.ResolveCanonicalJobID(ctx, uid)
	if err == nil && cid != "" {
		if cuid, perr := database.ParseUUID(cid); perr == nil {
			return cuid, nil
		}
	}
	return uid, nil
}

// errBookmarkTargetNotFound is a bookmark whose target job does not exist,
// is hidden, or belongs to another member's private clip.
var errBookmarkTargetNotFound = errors.New("bookmark target not found")

func (r *Repository) UpsertJobBookmark(ctx context.Context, profileID, jobID, collection, note string, priority int) (JobBookmarkDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return JobBookmarkDTO{}, err
	}
	rawID, err := database.ParseUUID(jobID)
	if err != nil {
		return JobBookmarkDTO{}, err
	}
	jid, err := r.resolveCanonicalUUID(ctx, jobID)
	if err != nil {
		return JobBookmarkDTO{}, err
	}
	var visible bool
	err = r.db.Pool().QueryRow(ctx, `
select not hidden and (owner_profile_id is null or owner_profile_id = $2::uuid)
from linear_job.jobtrace_jobs where id = $1::uuid`, jid, pid).Scan(&visible)
	if database.IsNoRows(err) || (err == nil && !visible) {
		return JobBookmarkDTO{}, errBookmarkTargetNotFound
	}
	if err != nil {
		return JobBookmarkDTO{}, err
	}
	if rawID != jid {
		var rawVisible bool
		err = r.db.Pool().QueryRow(ctx, `
select owner_profile_id is null or owner_profile_id = $2::uuid
from linear_job.jobtrace_jobs where id = $1::uuid`, rawID, pid).Scan(&rawVisible)
		if database.IsNoRows(err) || (err == nil && !rawVisible) {
			return JobBookmarkDTO{}, errBookmarkTargetNotFound
		}
		if err != nil {
			return JobBookmarkDTO{}, err
		}
	}
	row, err := r.db.Q.UpsertJobBookmark(ctx, postgres.UpsertJobBookmarkParams{
		ProfileID:  pid,
		JobID:      jid,
		Collection: collection,
		Note:       note,
		Priority:   int16(priority),
	})
	if err != nil {
		return JobBookmarkDTO{}, err
	}
	return JobBookmarkDTO{
		ID:         row.ID,
		JobID:      row.JobID,
		Collection: row.Collection,
		Note:       row.Note,
		Priority:   int(row.Priority),
		CreatedAt:  database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:  database.PgTimestamptzTime(row.UpdatedAt),
	}, nil
}

func (r *Repository) DeleteJobBookmark(ctx context.Context, profileID, jobID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	jid, err := r.resolveCanonicalUUID(ctx, jobID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobBookmark(ctx, postgres.DeleteJobBookmarkParams{ProfileID: pid, JobID: jid})
	if err != nil {
		return false, err
	}
	if n == 0 {
		rawID, _ := database.ParseUUID(jobID)
		if rawID != jid {
			n, err = r.db.Q.DeleteJobBookmark(ctx, postgres.DeleteJobBookmarkParams{ProfileID: pid, JobID: rawID})
		}
	}
	return n > 0, err
}

func (r *Repository) ListJobBookmarks(ctx context.Context, profileID, collection string, limit, offset int) ([]JobBookmarkDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobBookmarks(ctx, postgres.ListJobBookmarksParams{
		ProfileID:  pid,
		Collection: collection,
		Off:        int32(offset),
		Lim:        int32(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]JobBookmarkDTO, len(rows))
	for i, row := range rows {
		out[i] = JobBookmarkDTO{
			ID:             row.BID,
			JobID:          row.BJobID,
			Collection:     row.Collection,
			Note:           row.Note,
			Priority:       int(row.Priority),
			Title:          row.Title,
			CompanyName:    row.CompanyName,
			CompanySlug:    row.CompanySlug,
			CompanyLogoURL: row.CompanyLogoUrl,
			Location:       row.Location,
			Remote:         row.Remote,
			JobStatus:      row.JobStatus,
			ApplyURL:       row.ApplyUrl,
			SalaryMin:      pgInt4Ptr(row.SalaryMin),
			SalaryMax:      pgInt4Ptr(row.SalaryMax),
			SalaryCurrency: row.SalaryCurrency,
			RoleCategory:   row.RoleCategory,
			CreatedAt:      database.PgTimestamptzTime(row.CreatedAt),
			UpdatedAt:      database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

// errMuteTargetNotFound is a job or company mute whose target does not exist.
var errMuteTargetNotFound = errors.New("mute target not found")

// errUnknownCompany is a company id that names neither a board company nor a
// canonical employer with a board.
var errUnknownCompany = errors.New("company not found")

// resolveBoardCompanyID maps a client company id onto a jobtrace_companies row:
// a board id passes through, and a canonical employer id (the "id" that
// /companies/{id}/profile returns; job rows carry the board id) resolves to
// that employer's busiest board.
func (r *Repository) resolveBoardCompanyID(ctx context.Context, id pgtype.UUID) (pgtype.UUID, error) {
	var board pgtype.UUID
	err := r.db.Pool().QueryRow(ctx, `
select b.id
from linear_job.jobtrace_companies b
where b.id = $1::uuid or b.canonical_company_id = $1::uuid
order by (b.id = $1::uuid) desc,
  (select count(*) from linear_job.jobtrace_jobs j
   where j.company_id = b.id and j.status = 'active' and not j.hidden) desc,
  b.id
limit 1`, id).Scan(&board)
	if database.IsNoRows(err) {
		return pgtype.UUID{}, errUnknownCompany
	}
	return board, err
}

func (r *Repository) UpsertJobMute(ctx context.Context, profileID, kind, targetID, targetValue, reason string) (JobMuteDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return JobMuteDTO{}, err
	}
	tid, _ := optUUIDParam(targetID)
	// A mute on a missing job or company used to be stored and silently match
	// nothing; the target must exist when it is muted.
	switch kind {
	case "job":
		var exists bool
		if err := r.db.Pool().QueryRow(ctx,
			`select exists (select 1 from linear_job.jobtrace_jobs where id = $1::uuid)`, tid,
		).Scan(&exists); err != nil {
			return JobMuteDTO{}, err
		}
		if !exists {
			return JobMuteDTO{}, errMuteTargetNotFound
		}
	case "company":
		tid, err = r.resolveBoardCompanyID(ctx, tid)
		if errors.Is(err, errUnknownCompany) {
			return JobMuteDTO{}, errMuteTargetNotFound
		}
		if err != nil {
			return JobMuteDTO{}, err
		}
	}
	row, err := r.db.Q.UpsertJobMute(ctx, postgres.UpsertJobMuteParams{
		ProfileID:   pid,
		Kind:        kind,
		TargetID:    tid,
		TargetValue: targetValue,
		Reason:      reason,
	})
	if err != nil {
		return JobMuteDTO{}, err
	}
	return JobMuteDTO{
		ID:          row.ID,
		Kind:        row.Kind,
		TargetID:    row.TargetID,
		TargetValue: row.TargetValue,
		Reason:      row.Reason,
		CreatedAt:   database.PgTimestamptzTime(row.CreatedAt),
	}, nil
}

func (r *Repository) DeleteJobMute(ctx context.Context, id, profileID string) (bool, error) {
	mid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobMute(ctx, postgres.DeleteJobMuteParams{ID: mid, ProfileID: pid})
	return n > 0, err
}

func (r *Repository) ListJobMutes(ctx context.Context, profileID string) ([]JobMuteDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobMutes(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]JobMuteDTO, len(rows))
	for i, row := range rows {
		out[i] = JobMuteDTO{
			ID:          row.ID,
			Kind:        row.Kind,
			TargetID:    row.TargetID,
			TargetValue: row.TargetValue,
			Reason:      row.Reason,
			CreatedAt:   database.PgTimestamptzTime(row.CreatedAt),
		}
	}
	return out, nil
}

func (r *Repository) ListJobSourceSightings(ctx context.Context, jobID string) (string, []JobSourceSightingDTO, error) {
	cid, err := r.resolveCanonicalUUID(ctx, jobID)
	if err != nil {
		return "", nil, err
	}
	rows, err := r.db.Q.ListJobSourceSightings(ctx, cid)
	if err != nil {
		return "", nil, err
	}
	out := make([]JobSourceSightingDTO, len(rows))
	for i, row := range rows {
		out[i] = JobSourceSightingDTO{
			ID:             row.ID,
			CanonicalJobID: row.JsCanonicalJobID,
			SourceJobID:    row.JsSourceJobID,
			Source:         row.Source,
			CompanyName:    row.CompanyName,
			ExternalID:     row.ExternalID,
			ApplyURL:       row.ApplyUrl,
			JobStatus:      row.JobStatus,
			Hidden:         row.Hidden,
			FirstSeenAt:    database.PgTimestamptzTime(row.FirstSeenAt),
			LastSeenAt:     database.PgTimestamptzTime(row.LastSeenAt),
		}
	}
	return database.PgUUIDString(cid), out, nil
}

func (r *Repository) ListSimilarJobs(ctx context.Context, jobID string, limit int) ([]SimilarJobDTO, error) {
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListSimilarJobtraceJobs(ctx, postgres.ListSimilarJobtraceJobsParams{
		Lim:   int32(limit),
		JobID: jid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]SimilarJobDTO, len(rows))
	for i, row := range rows {
		skills := row.Skills
		if skills == nil {
			skills = []string{}
		}
		out[i] = SimilarJobDTO{
			ID:                 row.JID,
			CompanyID:          row.JCompanyID,
			CompanyName:        row.CompanyName,
			CompanySlug:        row.CompanySlug,
			CompanyATSProvider: row.CompanyAtsProvider,
			CompanyLogoURL:     row.CompanyLogoUrl,
			Title:              row.Title,
			Location:           row.Location,
			Remote:             row.Remote,
			Department:         row.Department,
			RoleCategory:       row.RoleCategory,
			Seniority:          row.Seniority,
			SalaryMin:          pgInt4Ptr(row.SalaryMin),
			SalaryMax:          pgInt4Ptr(row.SalaryMax),
			SalaryCurrency:     row.SalaryCurrency,
			ApplyURL:           row.ApplyUrl,
			GhostScore:         int(row.GhostScore),
			Skills:             skills,
			PostedAt:           pgTimestamptzPtr(row.PostedAt),
			FirstSeenAt:        database.PgTimestamptzTime(row.FirstSeenAt),
		}
	}
	return out, nil
}

func (r *Repository) UpdateSavedSearchFeedSettings(ctx context.Context, searchID, profileID, feedToken, webhookURL string, keepExisting bool) (SavedSearchFeedConfig, bool, error) {
	sid, err := database.ParseUUID(searchID)
	if err != nil {
		return SavedSearchFeedConfig{}, false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return SavedSearchFeedConfig{}, false, err
	}
	row, err := r.db.Q.UpdateSavedSearchFeedSettings(ctx, postgres.UpdateSavedSearchFeedSettingsParams{
		FeedToken:    feedToken,
		WebhookUrl:   webhookURL,
		ID:           sid,
		ProfileID:    pid,
		KeepExisting: keepExisting,
	})
	if database.IsNoRows(err) {
		return SavedSearchFeedConfig{}, false, nil
	}
	if err != nil {
		return SavedSearchFeedConfig{}, false, err
	}
	return SavedSearchFeedConfig{
		ID:         row.ID,
		FeedToken:  row.FeedToken,
		WebhookURL: row.WebhookUrl,
	}, true, nil
}

func (r *Repository) GetSavedSearchByFeedToken(ctx context.Context, feedToken string) (*SavedSearchPublicFeed, error) {
	row, err := r.db.Q.GetSavedSearchByFeedToken(ctx, feedToken)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &SavedSearchPublicFeed{
		SearchID:   row.ID,
		ProfileID:  row.ProfileID,
		Name:       row.Name,
		Filter:     row.Filter,
		ResumeID:   row.ResumeID,
		MatchFloor: int(row.MatchFloor),
	}, nil
}

func (r *Repository) GetSavedSearchWebhook(ctx context.Context, searchID string) (string, error) {
	sid, err := database.ParseUUID(searchID)
	if err != nil {
		return "", err
	}
	var webhook string
	err = r.db.Pool().QueryRow(ctx, `select coalesce(webhook_url, '') from linear_job.jobtrace_saved_searches where id = $1`, sid).Scan(&webhook)
	if database.IsNoRows(err) {
		return "", nil
	}
	return webhook, err
}
