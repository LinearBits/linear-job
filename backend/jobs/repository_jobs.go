package jobs

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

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
		JobSummary: sum, Description: jobparse.NormalizeDescription(row.Description), ContentHash: row.ContentHash,
		ScreeningQuestions: json.RawMessage(row.ScreeningQuestions), Events: events,
		Skills: row.Skills, Role: row.Role, CompSource: row.CompSource,
		OwnerProfileID: row.OwnerProfileID,
	}
	r.attachDetailSources(ctx, detail)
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
			Description: jobparse.NormalizeDescription(row.Description),
			CompanyName: row.CompanyName,
		}
	}
	return out, nil
}
