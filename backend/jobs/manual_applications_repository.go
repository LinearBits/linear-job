package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) CreateManualApplication(ctx context.Context, profileID string, in ManualApplicationInput) (*Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if !applicationStatuses[in.Status] || in.Status == "tentative" {
		return nil, fmt.Errorf("invalid status %q", in.Status)
	}
	if !applicationPriorities[in.Priority] {
		in.Priority = "medium"
	}
	tags := normalizeLeadTags(in.Tags)
	if tags == nil {
		tags = []string{}
	}
	capture := map[string]any{
		"source":   "manual",
		"title":    in.Title,
		"company":  in.Company,
		"location": in.Location,
	}
	if in.URL != "" {
		capture["applyUrl"] = in.URL
	}
	if in.Description != "" {
		capture["description"] = in.Description
	}
	captureJSON, _ := json.Marshal(capture)
	var appliedAt pgtype.Timestamptz
	submitted := in.Status == "applied" || in.Status == "interviewing" || in.Status == "offer"
	if in.AppliedAt != nil && (submitted || terminalApplicationStatus(in.Status)) {
		appliedAt = pgtype.Timestamptz{Time: in.AppliedAt.UTC(), Valid: true}
	} else if submitted {
		appliedAt = pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}
	}
	var compMin, compMax pgtype.Int4
	if in.CompMin != nil {
		compMin = pgtype.Int4{Int32: database.Int32Clamp(*in.CompMin), Valid: true}
	}
	if in.CompMax != nil {
		compMax = pgtype.Int4{Int32: database.Int32Clamp(*in.CompMax), Valid: true}
	}
	var id string
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (
  profile_id, status, notes, job_title, job_company, applied_at, apply_method,
  source_url, canonical_url, capture_payload,
  employment_type, contract_type, work_mode,
  comp_min, comp_max, comp_currency, comp_unit,
  priority, lead_source, tags, next_follow_up_at, next_action, pipeline_activity_at
) values (
  $1, $2, $3, $4, $5, $6, 'manual',
  $7, $7, $8::jsonb,
  $9, $10, $11,
  $12, $13, $14, $15,
  $16, $17, $18::text[], $19, $20, now()
)
returning id::text`,
		pid, in.Status, in.Notes, in.Title, in.Company, appliedAt,
		in.URL, string(captureJSON),
		in.EmploymentType, in.ContractType, in.WorkMode,
		compMin, compMax, in.CompCurrency, in.CompUnit,
		in.Priority, in.LeadSource, tags, optTimestamptz(in.NextFollowUpAt), in.NextAction,
	).Scan(&id)
	if err != nil {
		return nil, err
	}
	return r.GetApplication(ctx, id, profileID)
}
