package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/pgtext"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

func liveJobFromApplicationRow(row postgres.GetJobtraceApplicationRow) *JobSummary {
	job := JobSummary{
		ID:             row.LiveJobID.String(),
		CompanyID:      database.PgUUIDString(row.LiveCompanyID),
		CompanyName:    database.PgTextString(row.CompanyName),
		CompanySlug:    database.PgTextString(row.CompanySlug),
		CompanyLogoURL: database.PgTextString(row.CompanyLogoUrl),
		Source:         database.PgTextString(row.CompanyAtsProvider),
		Title:          database.PgTextString(row.LiveTitle),
		Location:       database.PgTextString(row.Location),
		Remote:         row.Remote.Valid && row.Remote.Bool,
		Department:     database.PgTextString(row.Department),
		ApplyURL:       database.PgTextString(row.ApplyUrl),
		ApplyEmail:     firstNonEmpty(database.PgTextString(row.ApplyEmail), ExtractMailto(database.PgTextString(row.ApplyUrl))),
		Status:         database.PgTextString(row.JobStatus),
		GhostScore:     database.PgInt4Int(row.GhostScore),
		RoleCategory: servedRoleCategory(database.PgTextString(row.RoleCategory),
			database.PgTextString(row.LiveTitle), database.PgTextString(row.Department)),
		FirstSeenAt:   database.PgTimestamptzTime(row.FirstSeenAt),
		LastSeenAt:    database.PgTimestamptzTime(row.LastSeenAt),
		LastChangedAt: database.PgTimestamptzTime(row.LastChangedAt),
	}
	if row.DisappearedAt.Valid {
		t := row.DisappearedAt.Time
		job.DisappearedAt = &t
	}
	return &job
}

var (
	applicationPriorities  = map[string]bool{"high": true, "medium": true, "low": true}
	applicationLeadSources = map[string]bool{
		"": true, "job_board": true, "company_site": true, "referral": true,
		"recruiter_inbound": true, "hiring_post": true, "staffing_agency": true,
		"cold_outreach": true, "extension": true, "ai_apply": true, "email_forward": true, "other": true,
	}
	applicationEmploymentTypes = map[string]bool{
		"": true, "full_time": true, "part_time": true, "contract": true, "temporary": true, "internship": true,
	}
	applicationContractTypes = map[string]bool{
		"": true, "w2": true, "c2c": true, "1099": true, "contract_to_hire": true, "freelance": true, "fractional": true,
	}
	applicationWorkModes = map[string]bool{
		"": true, "remote": true, "hybrid": true, "on_site": true,
	}
	applicationCompUnits = map[string]bool{
		"": true, "hour": true, "day": true, "week": true, "month": true, "year": true,
	}
	contactLeadStatuses = map[string]bool{
		"new": true, "reached_out": true, "replied": true, "referred": true, "active": true, "cold": true,
	}
)

const (
	maxLeadTags      = 16
	maxLeadTagLen    = 40
	maxNextActionLen = 240
)

func normalizeLeadTags(raw []string) []string {
	out := make([]string, 0, min(len(raw), maxLeadTags))
	seen := make(map[string]bool, len(raw))
	for _, item := range raw {
		tag := strings.TrimSpace(strings.TrimPrefix(pgtext.Text(item), "#"))
		if tag == "" {
			continue
		}
		tag = clampLen(tag, maxLeadTagLen)
		key := strings.ToLower(tag)
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, tag)
		if len(out) >= maxLeadTags {
			break
		}
	}
	return out
}

func validLeadStatus(v string) bool {
	return contactLeadStatuses[strings.ToLower(strings.TrimSpace(v))]
}

func normalizeLeadStatus(v string) string {
	v = strings.ToLower(strings.TrimSpace(v))
	if contactLeadStatuses[v] {
		return v
	}
	return "new"
}

// parseNullableTimestamp decodes a tri-state JSON RFC3339 or YYYY-MM-DD field:
// absent -> untouched, null or "" -> clear, valid timestamp/date -> set.
func parseNullableTimestamp(raw json.RawMessage) (set bool, ts *time.Time, err error) {
	if raw == nil {
		return false, nil, nil
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return true, nil, nil
	}
	var s string
	if err := json.Unmarshal(trimmed, &s); err != nil {
		return false, nil, err
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return true, nil, nil
	}
	if parsed, perr := time.Parse(time.RFC3339, s); perr == nil {
		u := parsed.UTC()
		return true, &u, nil
	}
	if parsed, perr := time.Parse(time.DateOnly, s); perr == nil {
		// Date-only follow-ups default to 09:00 UTC so they surface cleanly on the due date.
		u := time.Date(parsed.Year(), parsed.Month(), parsed.Day(), 9, 0, 0, 0, time.UTC)
		return true, &u, nil
	}
	return false, nil, fmt.Errorf("invalid timestamp")
}

// parseNullableNonNegInt decodes a tri-state non-negative integer JSON field.
func parseNullableNonNegInt(raw json.RawMessage, maxVal int) (set bool, val *int, err error) {
	if raw == nil {
		return false, nil, nil
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" {
		return true, nil, nil
	}
	var n int
	if err := json.Unmarshal(trimmed, &n); err != nil {
		return false, nil, err
	}
	if n < 0 || n > maxVal {
		return false, nil, fmt.Errorf("out of range")
	}
	return true, &n, nil
}

func (upd ApplicationUpdate) hasLeadFieldUpdates() bool {
	return upd.EmploymentType != nil ||
		upd.ContractType != nil ||
		upd.WorkMode != nil ||
		upd.SetCompMin ||
		upd.SetCompMax ||
		upd.CompCurrency != nil ||
		upd.CompUnit != nil ||
		upd.Priority != nil ||
		upd.LeadSource != nil ||
		upd.SetTags ||
		upd.SetNextFollowUpAt ||
		upd.NextAction != nil ||
		upd.SetSnoozedUntil
}

// applicationLeadPatchPayload holds the optional lead/type fields shared by
// PATCH /api/jobs/applications/{id} and PATCH /api/extension/v1/applications/{id}.
type applicationLeadPatchPayload struct {
	EmploymentType *string         `json:"employmentType"`
	ContractType   *string         `json:"contractType"`
	WorkMode       *string         `json:"workMode"`
	CompMin        json.RawMessage `json:"compMin"`
	CompMax        json.RawMessage `json:"compMax"`
	CompCurrency   *string         `json:"compCurrency"`
	CompUnit       *string         `json:"compUnit"`
	Priority       *string         `json:"priority"`
	LeadSource     *string         `json:"leadSource"`
	Tags           *[]string       `json:"tags"`
	NextFollowUpAt json.RawMessage `json:"nextFollowUpAt"`
	FollowUpAt     json.RawMessage `json:"followUpAt"`
	NextAction     *string         `json:"nextAction"`
	SnoozedUntil   json.RawMessage `json:"snoozedUntil"`
}

// applyLeadPatchPayload copies every valid field onto upd and returns the
// first problem, so a strict caller can refuse while a lenient one keeps the rest.
func applyLeadPatchPayload(upd *ApplicationUpdate, p applicationLeadPatchPayload) string {
	problem := ""
	fail := func(msg string) {
		if problem == "" {
			problem = msg
		}
	}
	enum := func(raw *string, allowed map[string]bool, name string, dst **string) {
		if raw == nil {
			return
		}
		v := normalizeLeadEnum(*raw)
		if !allowed[v] {
			fail("invalid " + name)
			return
		}
		*dst = &v
	}
	enum(p.EmploymentType, applicationEmploymentTypes, "employmentType", &upd.EmploymentType)
	enum(p.ContractType, applicationContractTypes, "contractType", &upd.ContractType)
	enum(p.WorkMode, applicationWorkModes, "workMode", &upd.WorkMode)
	enum(p.CompUnit, applicationCompUnits, "compUnit", &upd.CompUnit)
	if p.Priority != nil && strings.TrimSpace(*p.Priority) != "" { // "" means unchanged; every lead has one
		enum(p.Priority, applicationPriorities, "priority", &upd.Priority)
	}
	enum(p.LeadSource, applicationLeadSources, "leadSource", &upd.LeadSource)
	if p.CompMin != nil {
		if set, val, err := parseNullableNonNegInt(p.CompMin, maxSalaryValue); err != nil {
			fail("invalid compMin")
		} else {
			upd.SetCompMin, upd.CompMin = set, val
		}
	}
	if p.CompMax != nil {
		if set, val, err := parseNullableNonNegInt(p.CompMax, maxSalaryValue); err != nil {
			fail("invalid compMax")
		} else {
			upd.SetCompMax, upd.CompMax = set, val
		}
	}
	if p.CompCurrency != nil {
		if v := strings.ToUpper(strings.TrimSpace(*p.CompCurrency)); v != "" && !payCurrencies[v] {
			fail("invalid compCurrency")
		} else {
			upd.CompCurrency = &v
		}
	}
	if p.Tags != nil {
		upd.SetTags = true
		upd.Tags = normalizeLeadTags(*p.Tags)
	}
	rawFollowUp := p.NextFollowUpAt
	if rawFollowUp == nil {
		rawFollowUp = p.FollowUpAt
	}
	if rawFollowUp != nil {
		if set, ts, err := parseNullableTimestamp(rawFollowUp); err != nil {
			fail("invalid nextFollowUpAt")
		} else {
			upd.SetNextFollowUpAt, upd.NextFollowUpAt = set, ts
		}
	}
	if p.NextAction != nil {
		v := clampLen(strings.TrimSpace(pgtext.Text(*p.NextAction)), maxNextActionLen)
		upd.NextAction = &v
	}
	if p.SnoozedUntil != nil {
		if set, ts, err := parseNullableTimestamp(p.SnoozedUntil); err != nil {
			fail("invalid snoozedUntil")
		} else {
			upd.SetSnoozedUntil, upd.SnoozedUntil = set, ts
		}
	}
	return problem
}

// normalizeLeadEnum lower-cases a lead value and maps the spellings older
// extension builds sent ("onsite", "recruiter", "inbound").
func normalizeLeadEnum(v string) string {
	v = strings.ToLower(strings.TrimSpace(v))
	switch v {
	case "onsite", "on-site":
		return "on_site"
	case "recruiter", "inbound":
		return "recruiter_inbound"
	}
	return v
}

// attachApplicationLeadFields hydrates lead organization, job-type/rate, and
// synced follow-up/snooze fields onto a slice of applications in one query.
func appPointers(apps []Application) []*Application {
	refs := make([]*Application, len(apps))
	for i := range apps {
		refs[i] = &apps[i]
	}
	return refs
}

func (r *Repository) attachApplicationsLeadFields(ctx context.Context, apps []Application) {
	r.attachApplicationLeadFields(ctx, appPointers(apps))
}

func (r *Repository) attachApplicationLeadFields(ctx context.Context, apps []*Application) {
	if r == nil || r.db == nil || len(apps) == 0 {
		return
	}
	ids := make([]string, 0, len(apps))
	byID := make(map[string]*Application, len(apps))
	for _, app := range apps {
		if app == nil || app.ID == "" {
			continue
		}
		ids = append(ids, app.ID)
		byID[app.ID] = app
	}
	if len(ids) == 0 {
		return
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  a.id::text,
  coalesce(nullif(a.employment_type, ''), coalesce(j.employment_type, '')),
  coalesce(nullif(a.contract_type, ''), coalesce(j.contract_type, '')),
  coalesce(nullif(a.work_mode, ''), nullif(j.work_mode, ''), case when coalesce(j.remote, false) then 'remote' else '' end),
  coalesce(a.comp_min, j.comp_min, j.salary_min),
  coalesce(a.comp_max, j.comp_max, j.salary_max),
  coalesce(nullif(a.comp_currency, ''), nullif(j.comp_currency, ''), coalesce(j.salary_currency, '')),
  coalesce(nullif(a.comp_unit, ''), nullif(j.comp_unit, ''), case when j.salary_min is not null or j.salary_max is not null then 'year' else '' end),
  a.priority,
  a.lead_source,
  a.tags,
  a.next_follow_up_at,
  a.next_action,
  a.snoozed_until,
  coalesce(j.employment_type, ''),
  coalesce(j.contract_type, ''),
  coalesce(j.work_mode, ''),
  coalesce(j.seniority, ''),
  j.posted_at,
  coalesce(nullif(a.capture_payload->>'companyWebsite', ''), nullif(c.domain, ''), a.detection_payload->'insights'->>'companyDomain', ''),
  coalesce(nullif(a.capture_payload->>'applyUrl', ''), j.apply_url, ''),
  coalesce(a.detection_payload->>'datePosted', ''),
  case when coalesce(a.capture_payload->>'description', '') = '' then left(coalesce(j.description, ''), 20000) else '' end,
  coalesce(a.capture_payload->'seenOn', '[]'::jsonb)
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id
where a.id = any($1::uuid[])`, ids)
	if err != nil {
		slog.Warn("jobs: application lead fields lookup", "err", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var (
			id, empType, contractType, workMode    string
			compMin, compMax                       *int32
			compCurrency, compUnit                 string
			priority, leadSource                   string
			tags                                   []string
			nextFollowUpAt, snoozedUntil, postedAt pgtype.Timestamptz
			nextAction                             string
			jobEmp, jobContract, jobMode, jobSen   string
			website, applyURL, datePosted, jobDesc string
			seenOn                                 json.RawMessage
		)
		if err := rows.Scan(
			&id, &empType, &contractType, &workMode,
			&compMin, &compMax, &compCurrency, &compUnit,
			&priority, &leadSource, &tags,
			&nextFollowUpAt, &nextAction, &snoozedUntil,
			&jobEmp, &jobContract, &jobMode, &jobSen, &postedAt,
			&website, &applyURL, &datePosted, &jobDesc, &seenOn,
		); err != nil {
			slog.Warn("jobs: application lead fields scan", "err", err)
			return
		}
		app := byID[id]
		if app == nil {
			continue
		}
		app.EmploymentType = empType
		app.ContractType = contractType
		app.WorkMode = workMode
		if compMin != nil {
			v := int(*compMin)
			app.CompMin = &v
		}
		if compMax != nil {
			v := int(*compMax)
			app.CompMax = &v
		}
		app.CompCurrency = compCurrency
		app.CompUnit = compUnit
		app.Priority = priority
		app.LeadSource = leadSource
		if len(tags) > 0 {
			app.Tags = tags
		}
		app.NextFollowUpAt = pgTimestamptzPtr(nextFollowUpAt)
		app.NextAction = nextAction
		app.SnoozedUntil = pgTimestamptzPtr(snoozedUntil)
		app.CompanyWebsite = employerWebsite(website)
		app.ApplyURL = applyURL
		app.jobDescription = jobDesc
		app.SeenOn = decodeJobSightings(seenOn)
		if app.PostedAt = pgTimestamptzPtr(postedAt); app.PostedAt == nil {
			app.PostedAt = capturedPostedAt(datePosted)
		}
		if app.Job != nil {
			app.Job.PostedAt = pgTimestamptzPtr(postedAt)
			eligibility := app.Job.applicationEligibility()
			app.Job.ApplicationEligibility = &eligibility
			if app.Job.EmploymentType == "" && jobEmp != "" {
				app.Job.EmploymentType = jobEmp
			}
			if app.Job.ContractType == "" && jobContract != "" {
				app.Job.ContractType = jobContract
			}
			if app.Job.WorkMode == "" && jobMode != "" {
				app.Job.WorkMode = jobMode
			}
			if app.Job.Seniority == "" && jobSen != "" {
				app.Job.Seniority = jobSen
			}
		}
	}
	if err := rows.Err(); err != nil {
		slog.Warn("jobs: application lead fields rows err", "err", err)
	}
}

func applyApplicationLeadUpdate(ctx context.Context, q rowQuerier, uid, pid pgtype.UUID, upd ApplicationUpdate) error {
	if !upd.hasLeadFieldUpdates() {
		return nil
	}
	var compMin pgtype.Int4
	if upd.SetCompMin && upd.CompMin != nil {
		compMin = pgtype.Int4{Int32: int32(*upd.CompMin), Valid: true}
	}
	var compMax pgtype.Int4
	if upd.SetCompMax && upd.CompMax != nil {
		compMax = pgtype.Int4{Int32: int32(*upd.CompMax), Valid: true}
	}
	tags := upd.Tags
	if tags == nil {
		tags = []string{}
	}
	_, err := q.Exec(ctx, `
update linear_job.jobtrace_applications
   set employment_type   = coalesce($3::text, employment_type),
       contract_type     = coalesce($4::text, contract_type),
       work_mode         = coalesce($5::text, work_mode),
       comp_min          = case when $6::bool then $7::int else comp_min end,
       comp_max          = case when $8::bool then $9::int else comp_max end,
       comp_currency     = coalesce($10::text, comp_currency),
       comp_unit         = coalesce($11::text, comp_unit),
       priority          = coalesce($12::text, priority),
       lead_source       = coalesce($13::text, lead_source),
       tags              = case when $14::bool then $15::text[] else tags end,
       next_follow_up_at = case when $16::bool then $17::timestamptz else next_follow_up_at end,
       next_action       = coalesce($18::text, next_action),
       snoozed_until     = case when $19::bool then $20::timestamptz else snoozed_until end,
       updated_at        = now()
 where id = $1::uuid and profile_id = $2::uuid`,
		uid, pid,
		database.OptionalText(upd.EmploymentType),
		database.OptionalText(upd.ContractType),
		database.OptionalText(upd.WorkMode),
		upd.SetCompMin, compMin,
		upd.SetCompMax, compMax,
		database.OptionalText(upd.CompCurrency),
		database.OptionalText(upd.CompUnit),
		database.OptionalText(upd.Priority),
		database.OptionalText(upd.LeadSource),
		upd.SetTags, tags,
		upd.SetNextFollowUpAt, optTimestamptz(upd.NextFollowUpAt),
		database.OptionalText(upd.NextAction),
		upd.SetSnoozedUntil, optTimestamptz(upd.SnoozedUntil),
	)
	return err
}

// applicationLeadDefaults are lead values inferred from a captured page.
type applicationLeadDefaults struct {
	EmploymentType, ContractType, WorkMode string
	CompMin, CompMax                       *int
	CompCurrency, CompUnit, LeadSource     string
}

// fillApplicationLeadDefaults sets each inferred value only where the
// application has none yet; unknown values are skipped.
func (r *Repository) fillApplicationLeadDefaults(ctx context.Context, id, profileID string, d applicationLeadDefaults) error {
	aid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	allowed := func(v string, set map[string]bool) string {
		if set[v] {
			return v
		}
		return ""
	}
	currency := strings.ToUpper(strings.TrimSpace(d.CompCurrency))
	if !payCurrencies[currency] {
		currency = ""
	}
	validComp := func(v *int) *int {
		if v == nil || *v < 0 || *v > maxSalaryValue {
			return nil
		}
		return v
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications
   set employment_type = case when employment_type = '' then $3 else employment_type end,
       contract_type   = case when contract_type = '' then $4 else contract_type end,
       work_mode       = case when work_mode = '' then $5 else work_mode end,
       comp_min        = coalesce(comp_min, $6::int),
       comp_max        = coalesce(comp_max, $7::int),
       comp_currency   = case when comp_currency = '' then $8 else comp_currency end,
       comp_unit       = case when comp_unit = '' then $9 else comp_unit end,
       lead_source     = case when lead_source = '' then $10 else lead_source end
 where id = $1::uuid and profile_id = $2::uuid`,
		aid, pid,
		allowed(d.EmploymentType, applicationEmploymentTypes),
		allowed(d.ContractType, applicationContractTypes),
		allowed(d.WorkMode, applicationWorkModes),
		validComp(d.CompMin), validComp(d.CompMax), currency,
		allowed(d.CompUnit, applicationCompUnits),
		allowed(d.LeadSource, applicationLeadSources),
	)
	return err
}
