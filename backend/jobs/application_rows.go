package jobs

import (
	"encoding/json"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

// applicationSelectSQL is the one select list and set of joins every read of a
// tracked application uses, single or in a list; scanApplicationRows reads it.
// The second half holds the organizer's fields, which fall back to the live
// job's when the application has none of its own.
const applicationSelectSQL = `
select
  a.id::text,
  coalesce(a.job_id::text, '')::text as job_id,
  a.status,
  a.notes,
  a.resume_id,
  a.resume_variant_id,
  (select r.id::text from jobs.jobtrace_ai_apply_runs r
   where r.application_id = a.id and r.profile_id = a.profile_id and r.status = 'submitted'
   order by r.updated_at desc, r.id desc limit 1) as submitted_run_id,
  a.cover_letter_id,
  a.kit_ready,
  a.apply_method,
  a.answers_snapshot,
  a.source_url,
  a.canonical_url,
  a.ats_provider,
  a.external_job_id,
  coalesce(a.capture_payload->>'location', '')::text as captured_location,
  coalesce(a.capture_payload->>'description', '')::text as captured_description,
  a.pipeline_activity_at,
  jobs.application_history_reason(a),
  coalesce(a.capture_payload->>'source','')::text as capture_source,
  (a.capture_payload->'forwardedEmail')::jsonb as forwarded_email,
  a.job_title,
  a.job_company,
  a.applied_at,
  a.created_at,
  a.updated_at,
  j.id as live_job_id,
  j.company_id as live_company_id,
  c.name as company_name,
  c.slug as company_slug,
  c.ats_provider as company_ats_provider,
  c.logo_url as company_logo_url,
  j.title as live_title,
  j.location,
  j.remote,
  j.department,
  j.apply_url,
  j.apply_email,
  j.role_category,
  j.status as job_status,
  j.ghost_score,
  j.first_seen_at,
  j.last_seen_at,
  j.last_changed_at,
  j.disappeared_at,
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
from jobs.jobtrace_applications a
left join jobs.jobtrace_jobs j on j.id = a.job_id
left join jobs.jobtrace_companies c on c.id = j.company_id`

// applicationRow is one applicationSelectSQL row, in column order.
type applicationRow struct {
	AID                 string
	JobID               string
	Status              string
	Notes               string
	ResumeID            pgtype.UUID
	ResumeVariantID     pgtype.UUID
	SubmittedRunID      pgtype.Text
	CoverLetterID       pgtype.UUID
	KitReady            bool
	ApplyMethod         string
	AnswersSnapshot     []byte
	SourceURL           string
	CanonicalURL        string
	ATSProvider         string
	ExternalJobID       string
	CapturedLocation    string
	CapturedDescription string
	PipelineActivityAt  pgtype.Timestamptz
	HistoryReason       string
	CaptureSource       string
	ForwardedEmail      []byte
	JobTitle            string
	JobCompany          string
	AppliedAt           pgtype.Timestamptz
	CreatedAt           pgtype.Timestamptz
	UpdatedAt           pgtype.Timestamptz
	LiveJobID           pgtype.UUID
	LiveCompanyID       pgtype.UUID
	CompanyName         pgtype.Text
	CompanySlug         pgtype.Text
	CompanyATSProvider  pgtype.Text
	CompanyLogoURL      pgtype.Text
	LiveTitle           pgtype.Text
	Location            pgtype.Text
	Remote              pgtype.Bool
	Department          pgtype.Text
	ApplyURL            pgtype.Text
	ApplyEmail          pgtype.Text
	RoleCategory        pgtype.Text
	JobStatus           pgtype.Text
	GhostScore          pgtype.Int4
	FirstSeenAt         pgtype.Timestamptz
	LastSeenAt          pgtype.Timestamptz
	LastChangedAt       pgtype.Timestamptz
	DisappearedAt       pgtype.Timestamptz

	lead applicationLeadRow
}

// applicationLeadRow is the organizer half of an application row: lead source,
// job type and pay, and the synced follow-up and snooze dates.
type applicationLeadRow struct {
	employmentType, contractType, workMode                        string
	compMin, compMax                                              *int32
	compCurrency, compUnit                                        string
	priority, leadSource                                          string
	tags                                                          []string
	nextFollowUpAt                                                pgtype.Timestamptz
	nextAction                                                    string
	snoozedUntil                                                  pgtype.Timestamptz
	jobEmploymentType, jobContractType, jobWorkMode, jobSeniority string
	postedAt                                                      pgtype.Timestamptz
	website, applyURL, datePosted, jobDescription                 string
	seenOn                                                        json.RawMessage
}

func (l *applicationLeadRow) columns() []any {
	return []any{
		&l.employmentType, &l.contractType, &l.workMode,
		&l.compMin, &l.compMax, &l.compCurrency, &l.compUnit,
		&l.priority, &l.leadSource, &l.tags,
		&l.nextFollowUpAt, &l.nextAction, &l.snoozedUntil,
		&l.jobEmploymentType, &l.jobContractType, &l.jobWorkMode, &l.jobSeniority, &l.postedAt,
		&l.website, &l.applyURL, &l.datePosted, &l.jobDescription, &l.seenOn,
	}
}

func (l *applicationLeadRow) apply(app *Application) {
	app.EmploymentType = l.employmentType
	app.ContractType = l.contractType
	app.WorkMode = l.workMode
	if l.compMin != nil {
		v := int(*l.compMin)
		app.CompMin = &v
	}
	if l.compMax != nil {
		v := int(*l.compMax)
		app.CompMax = &v
	}
	app.CompCurrency = l.compCurrency
	app.CompUnit = l.compUnit
	app.Priority = l.priority
	app.LeadSource = l.leadSource
	if len(l.tags) > 0 {
		app.Tags = l.tags
	}
	app.NextFollowUpAt = pgTimestamptzPtr(l.nextFollowUpAt)
	app.NextAction = l.nextAction
	app.SnoozedUntil = pgTimestamptzPtr(l.snoozedUntil)
	app.CompanyWebsite = employerWebsite(l.website)
	app.ApplyURL = l.applyURL
	app.jobDescription = l.jobDescription
	app.SeenOn = decodeJobSightings(l.seenOn)
	if app.PostedAt = pgTimestamptzPtr(l.postedAt); app.PostedAt == nil {
		app.PostedAt = capturedPostedAt(l.datePosted)
	}
	if app.Job != nil {
		app.Job.PostedAt = pgTimestamptzPtr(l.postedAt)
		eligibility := app.Job.applicationEligibility()
		app.Job.ApplicationEligibility = &eligibility
		if app.Job.EmploymentType == "" && l.jobEmploymentType != "" {
			app.Job.EmploymentType = l.jobEmploymentType
		}
		if app.Job.ContractType == "" && l.jobContractType != "" {
			app.Job.ContractType = l.jobContractType
		}
		if app.Job.WorkMode == "" && l.jobWorkMode != "" {
			app.Job.WorkMode = l.jobWorkMode
		}
		if app.Job.Seniority == "" && l.jobSeniority != "" {
			app.Job.Seniority = l.jobSeniority
		}
	}
}

// scanApplicationRows reads applicationSelectSQL rows and closes them.
func scanApplicationRows(rows pgx.Rows, sizeHint int) ([]Application, error) {
	defer rows.Close()
	out := make([]Application, 0, sizeHint)
	for rows.Next() {
		var i applicationRow
		if err := rows.Scan(append([]any{
			&i.AID,
			&i.JobID,
			&i.Status,
			&i.Notes,
			&i.ResumeID,
			&i.ResumeVariantID,
			&i.SubmittedRunID,
			&i.CoverLetterID,
			&i.KitReady,
			&i.ApplyMethod,
			&i.AnswersSnapshot,
			&i.SourceURL,
			&i.CanonicalURL,
			&i.ATSProvider,
			&i.ExternalJobID,
			&i.CapturedLocation,
			&i.CapturedDescription,
			&i.PipelineActivityAt,
			&i.HistoryReason,
			&i.CaptureSource,
			&i.ForwardedEmail,
			&i.JobTitle,
			&i.JobCompany,
			&i.AppliedAt,
			&i.CreatedAt,
			&i.UpdatedAt,
			&i.LiveJobID,
			&i.LiveCompanyID,
			&i.CompanyName,
			&i.CompanySlug,
			&i.CompanyATSProvider,
			&i.CompanyLogoURL,
			&i.LiveTitle,
			&i.Location,
			&i.Remote,
			&i.Department,
			&i.ApplyURL,
			&i.ApplyEmail,
			&i.RoleCategory,
			&i.JobStatus,
			&i.GhostScore,
			&i.FirstSeenAt,
			&i.LastSeenAt,
			&i.LastChangedAt,
			&i.DisappearedAt,
		}, i.lead.columns()...)...); err != nil {
			return nil, err
		}
		out = append(out, applicationFromRow(i))
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func applicationFromRow(row applicationRow) Application {
	app := Application{
		ID:                  row.AID,
		SubmittedRunID:      database.PgTextString(row.SubmittedRunID),
		CaptureSource:       row.CaptureSource,
		HistoryReason:       row.HistoryReason,
		ForwardedEmail:      row.ForwardedEmail,
		JobID:               row.JobID,
		Status:              row.Status,
		Notes:               row.Notes,
		KitReady:            row.KitReady,
		ApplyMethod:         row.ApplyMethod,
		SourceURL:           row.SourceURL,
		CanonicalURL:        row.CanonicalURL,
		ATSProvider:         row.ATSProvider,
		ExternalJobID:       row.ExternalJobID,
		CapturedLocation:    row.CapturedLocation,
		CapturedDescription: jobparse.NormalizeDescription(row.CapturedDescription),
		JobTitle:            row.JobTitle,
		JobCompany:          row.JobCompany,
		CreatedAt:           database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:           database.PgTimestamptzTime(row.UpdatedAt),
	}
	if len(row.AnswersSnapshot) > 0 && string(row.AnswersSnapshot) != "{}" {
		app.AnswersSnapshot = json.RawMessage(row.AnswersSnapshot)
	}
	if row.ResumeID.Valid {
		s := row.ResumeID.String()
		app.ResumeID = &s
	}
	if row.ResumeVariantID.Valid {
		s := row.ResumeVariantID.String()
		app.ResumeVariantID = &s
	}
	if row.CoverLetterID.Valid {
		s := row.CoverLetterID.String()
		app.CoverLetterID = &s
	}
	if row.PipelineActivityAt.Valid {
		t := row.PipelineActivityAt.Time
		app.PipelineActivityAt = &t
	}
	if row.AppliedAt.Valid {
		t := row.AppliedAt.Time
		app.AppliedAt = &t
	}
	if row.LiveJobID.Valid {
		app.Job = liveJobFromApplicationRow(row)
	}
	row.lead.apply(&app)
	return app
}

func liveJobFromApplicationRow(row applicationRow) *JobSummary {
	job := JobSummary{
		ID:             row.LiveJobID.String(),
		CompanyID:      database.PgUUIDString(row.LiveCompanyID),
		CompanyName:    database.PgTextString(row.CompanyName),
		CompanySlug:    database.PgTextString(row.CompanySlug),
		CompanyLogoURL: database.PgTextString(row.CompanyLogoURL),
		Source:         database.PgTextString(row.CompanyATSProvider),
		Title:          database.PgTextString(row.LiveTitle),
		Location:       database.PgTextString(row.Location),
		Remote:         row.Remote.Valid && row.Remote.Bool,
		Department:     database.PgTextString(row.Department),
		ApplyURL:       database.PgTextString(row.ApplyURL),
		ApplyEmail:     firstNonEmpty(database.PgTextString(row.ApplyEmail), ExtractMailto(database.PgTextString(row.ApplyURL))),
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
