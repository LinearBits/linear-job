package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/jackc/pgx/v5/pgtype"
)

// SuggestSearch returns at most limit typeahead rows for q, companies first
// then titles then skills. The query fills each bucket up to limit so that
// dropping duplicates here (a skill token and a title can read the same) still
// leaves a full list.
func (r *Repository) SuggestSearch(ctx context.Context, q string, limit int) ([]SearchSuggestion, error) {
	rows, err := r.db.Q.SuggestJobtraceSearch(ctx, postgres.SuggestJobtraceSearchParams{
		Column1: likeEscaper.Replace(q), // "%" or "_" must not match the whole catalog
		Column2: int32(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]SearchSuggestion, 0, limit)
	seen := make(map[string]bool, limit)
	for _, row := range rows {
		key := strings.ToLower(strings.TrimSpace(row.Label))
		if key == "" || seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, SearchSuggestion{
			Kind:        row.Kind,
			Label:       row.Label,
			CompanySlug: row.CompanySlug,
		})
		if len(out) == limit {
			break
		}
	}
	return out, nil
}

func (r *Repository) GetJob(ctx context.Context, id string) (*JobDetail, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	row, err := r.db.Q.GetJobtraceJob(ctx, uid)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	eventJobUID := uid
	if resolvedUID, perr := database.ParseUUID(row.JID); perr == nil {
		eventJobUID = resolvedUID
	}
	evtRows, err := r.db.Q.ListJobtraceEvents(ctx, eventJobUID)
	if err != nil {
		return nil, err
	}
	events := make([]JobEvent, 0, len(evtRows))
	for _, ev := range evtRows {
		var payload map[string]any
		if len(ev.Payload) > 0 {
			_ = json.Unmarshal(ev.Payload, &payload)
		}
		events = append(events, JobEvent{
			ID:         ev.ID,
			JobID:      ev.JobID,
			Kind:       ev.Kind,
			OccurredAt: database.PgTimestamptzTime(ev.OccurredAt),
			Payload:    payload,
		})
	}
	sum := JobSummary{
		ID:                 row.JID,
		CompanyID:          row.JCompanyID,
		CompanyName:        row.CompanyName,
		CompanySlug:        row.CompanySlug,
		CompanyLogoURL:     row.CompanyLogoUrl,
		Source:             row.CompanyAtsProvider,
		Title:              row.Title,
		Location:           row.Location,
		Country:            row.Country,
		Remote:             row.Remote,
		Department:         row.Department,
		WorkMode:           row.WorkMode,
		EmploymentType:     row.EmploymentType,
		Seniority:          row.Seniority,
		SalaryCurrency:     row.SalaryCurrency,
		Benefits:           row.Benefits,
		Industry:           row.Industry,
		CompanySize:        row.CompanySize,
		ApplicationChannel: row.ApplicationChannel,
		ApplyURL:           row.ApplyUrl,
		ApplyEmail:         firstNonEmpty(row.ApplyEmail, ExtractMailto(row.ApplyUrl)),
		Status:             row.Status,
		GhostScore:         int(row.GhostScore),
		RoleCategory:       servedRoleCategory(row.RoleCategory, row.Title, row.Department),
		SponsorshipDetails: row.SponsorshipDetails,
		IsCanonical:        row.IsCanonical,
		CanonicalJobID:     row.CanonicalJobID,
		SourceCount:        int(row.SourceCount),
		IsPersonal:         row.OwnerProfileID != "",
		FirstSeenAt:        database.PgTimestamptzTime(row.FirstSeenAt),
		LastSeenAt:         database.PgTimestamptzTime(row.LastSeenAt),
		LastChangedAt:      database.PgTimestamptzTime(row.LastChangedAt),
	}
	if row.PostedAt.Valid {
		t := row.PostedAt.Time
		sum.PostedAt = &t
	}
	if row.SalaryMin.Valid {
		value := int(row.SalaryMin.Int32)
		sum.SalaryMin = &value
	}
	if row.SalaryMax.Valid {
		value := int(row.SalaryMax.Int32)
		sum.SalaryMax = &value
	}
	if row.Sponsorship.Valid {
		value := row.Sponsorship.Bool
		sum.Sponsorship = &value
	}
	if row.Latitude.Valid {
		value := row.Latitude.Float64
		sum.Latitude = &value
	}
	if row.Longitude.Valid {
		value := row.Longitude.Float64
		sum.Longitude = &value
	}
	if row.DisappearedAt.Valid {
		t := row.DisappearedAt.Time
		sum.DisappearedAt = &t
	}
	r.attachPostedPay(ctx, []*JobSummary{&sum})
	detail := &JobDetail{
		JobSummary: sum, Description: ingest.NormalizeDescription(row.Description), ContentHash: row.ContentHash,
		ScreeningQuestions: json.RawMessage(row.ScreeningQuestions), Events: events,
		Skills: row.Skills, Role: row.Role, CompSource: row.CompSource,
		OwnerProfileID: row.OwnerProfileID,
	}
	r.attachDetailSources(ctx, detail)
	r.attachContentPolicy(ctx, detail)
	return detail, nil
}

func (r *Repository) ListJobsForMatch(ctx context.Context, ids []string) ([]JobMatchData, error) {
	return r.ListJobsForMatchForOwner(ctx, ids, "")
}

func (r *Repository) ListJobsForMatchForOwner(ctx context.Context, ids []string, ownerProfileID string) ([]JobMatchData, error) {
	uids, err := database.ParseUUIDs(ids)
	if err != nil {
		return nil, err
	}
	owner, err := optionalProfileUUID(ownerProfileID)
	if err != nil {
		owner = pgtype.UUID{}
	}
	rows, err := r.db.Q.ListJobtraceJobsByIDs(ctx, postgres.ListJobtraceJobsByIDsParams{
		Ids:            uids,
		OwnerProfileID: owner,
	})
	if err != nil {
		return nil, err
	}
	out := make([]JobMatchData, len(rows))
	for i, row := range rows {
		out[i] = JobMatchData{
			ID:          row.JID,
			Title:       row.Title,
			Department:  row.Department,
			Description: ingest.NormalizeDescription(row.Description),
			CompanyName: row.CompanyName,
		}
	}
	return out, nil
}

// CountMatchesAtOrAbove counts every active, visible job scored at or above
// minScore against a résumé. Asked in SQL over the whole board rather than the
// loaded page — counting a page could only ever report the page.
func (r *Repository) CountMatchesAtOrAbove(ctx context.Context, resumeID string, minScore int) (int, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.CountJobtraceMatchScoresAtOrAbove(ctx, postgres.CountJobtraceMatchScoresAtOrAboveParams{
		Column1: rid,
		Column2: clampScore(minScore),
	})
	return int(n), err
}

// CountMatchScoresForResume counts any stored score for an active visible job.
func (r *Repository) CountMatchScoresForResume(ctx context.Context, resumeID string) (int, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.CountJobtraceMatchScoresForResume(ctx, rid)
	return int(n), err
}

// ListTopMatchesForResume returns hybrid-ranked matches for ResumeLab.
func (r *Repository) ListTopMatchesForResume(ctx context.Context, resumeID, country string, minScore, limit int) ([]ResumeJobMatch, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = defaultMatchesLimit
	}
	if limit > maxMatchesLimit {
		limit = maxMatchesLimit
	}
	rows, err := r.db.Q.ListTopJobtraceMatchesForResume(ctx, postgres.ListTopJobtraceMatchesForResumeParams{
		Column1: rid,
		Column2: clampScore(minScore),
		Column3: int32(limit),
		Column4: strings.TrimSpace(country),
	})
	if err != nil {
		return nil, err
	}
	out := make([]ResumeJobMatch, len(rows))
	for i, row := range rows {
		job := JobSummary{
			ID:             row.Jid,
			CompanyID:      row.JCompanyID,
			CompanyName:    row.CompanyName,
			CompanySlug:    row.CompanySlug,
			CompanyLogoURL: row.CompanyLogoUrl,
			Source:         row.CompanyAtsProvider,
			Title:          row.Title,
			Location:       row.Location,
			Remote:         row.Remote,
			Department:     row.Department,
			ApplyURL:       row.ApplyUrl,
			ApplyEmail:     firstNonEmpty(row.ApplyEmail, ExtractMailto(row.ApplyUrl)),
			Status:         row.Status,
			GhostScore:     int(row.GhostScore),
			RoleCategory:   servedRoleCategory(row.RoleCategory, row.Title, row.Department),
			FirstSeenAt:    database.PgTimestamptzTime(row.FirstSeenAt),
			LastSeenAt:     database.PgTimestamptzTime(row.LastSeenAt),
			LastChangedAt:  database.PgTimestamptzTime(row.LastChangedAt),
			MatchVerdict:   row.Verdict,
		}
		score := int(row.Score)
		job.MatchScore = &score
		if row.PostedAt.Valid {
			t := row.PostedAt.Time
			job.PostedAt = &t
		}
		if row.DisappearedAt.Valid {
			t := row.DisappearedAt.Time
			job.DisappearedAt = &t
		}
		if row.Latitude.Valid {
			lat := row.Latitude.Float64
			job.Latitude = &lat
		}
		if row.Longitude.Valid {
			lng := row.Longitude.Float64
			job.Longitude = &lng
		}
		out[i] = ResumeJobMatch{
			Job: job,
			Match: MatchResult{
				Score:            int(row.Score),
				SkillScore:       int(row.SkillScore),
				RoleScore:        int(row.RoleScore),
				VectorScore:      int(row.VectorScore),
				Verdict:          row.Verdict,
				Confidence:       row.Confidence,
				RequirementCount: int(row.RequirementCount),
				MatchedSkills:    nonNilSlice(row.MatchedSkills),
				MissingSkills:    nonNilSlice(row.MissingSkills),
				ScorerVersion:    row.ScorerVersion,
			},
		}
	}
	return out, nil
}

func jobSummaryFromListRow(row postgres.ListJobtraceJobsRow) JobSummary {
	s := JobSummary{
		ID:                 row.JID,
		CompanyID:          row.JCompanyID,
		CompanyName:        row.CompanyName,
		CompanySlug:        row.CompanySlug,
		CompanyLogoURL:     row.CompanyLogoUrl,
		Source:             row.CompanyAtsProvider,
		Title:              row.Title,
		Location:           row.Location,
		Remote:             row.Remote,
		Department:         row.Department,
		WorkMode:           row.WorkMode,
		EmploymentType:     row.EmploymentType,
		Seniority:          row.Seniority,
		SalaryCurrency:     row.SalaryCurrency,
		Benefits:           row.Benefits,
		Industry:           row.Industry,
		CompanySize:        row.CompanySize,
		ApplicationChannel: row.ApplicationChannel,
		ApplyURL:           row.ApplyUrl,
		ApplyEmail:         firstNonEmpty(row.ApplyEmail, ExtractMailto(row.ApplyUrl)),
		Status:             row.Status,
		GhostScore:         int(row.GhostScore),
		RoleCategory:       servedRoleCategory(row.RoleCategory, row.Title, row.Department),
		SponsorshipDetails: row.SponsorshipDetails,
		IsCanonical:        row.IsCanonical,
		CanonicalJobID:     row.CanonicalJobID,
		SourceCount:        int(row.SourceCount),
		IsPersonal:         row.OwnerProfileID != "",
		FirstSeenAt:        database.PgTimestamptzTime(row.FirstSeenAt),
		LastSeenAt:         database.PgTimestamptzTime(row.LastSeenAt),
		LastChangedAt:      database.PgTimestamptzTime(row.LastChangedAt),
	}
	if row.PostedAt.Valid {
		t := row.PostedAt.Time
		s.PostedAt = &t
	}
	if row.SalaryMin.Valid {
		value := int(row.SalaryMin.Int32)
		s.SalaryMin = &value
	}
	if row.SalaryMax.Valid {
		value := int(row.SalaryMax.Int32)
		s.SalaryMax = &value
	}
	if row.Sponsorship.Valid {
		value := row.Sponsorship.Bool
		s.Sponsorship = &value
	}
	if row.DisappearedAt.Valid {
		t := row.DisappearedAt.Time
		s.DisappearedAt = &t
	}
	if row.MatchScore.Valid {
		n := int(row.MatchScore.Int32)
		s.MatchScore = &n
	}
	s.MatchVerdict = database.PgTextString(row.MatchVerdict)
	if row.Latitude.Valid {
		lat := row.Latitude.Float64
		s.Latitude = &lat
	}
	if row.Longitude.Valid {
		lng := row.Longitude.Float64
		s.Longitude = &lng
	}
	if d := floatFromDB(row.DistanceKm); d != nil {
		s.DistanceKm = d
	}
	return s
}

func floatFromDB(v any) *float64 {
	switch n := v.(type) {
	case nil:
		return nil
	case float64:
		return &n
	case float32:
		f := float64(n)
		return &f
	case int64:
		f := float64(n)
		return &f
	case int32:
		f := float64(n)
		return &f
	case []byte:
		var f float64
		if _, err := fmt.Sscan(string(n), &f); err == nil {
			return &f
		}
	case string:
		var f float64
		if _, err := fmt.Sscan(n, &f); err == nil {
			return &f
		}
	}
	return nil
}
