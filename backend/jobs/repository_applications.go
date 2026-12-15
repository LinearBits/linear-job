package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
)

func (r *Repository) ListApplications(ctx context.Context, profileID string, limit, offset int, status, search string) (ApplicationsPage, error) {
	uid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicationsPage{}, err
	}
	if limit <= 0 {
		limit = 30
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	statusParam := pgtype.Text{String: status, Valid: status != ""}
	searchParam := pgtype.Text{String: search, Valid: search != ""}
	var total int64
	if search == "" {
		total, err = r.db.Q.CountJobtraceApplications(ctx, postgres.CountJobtraceApplicationsParams{
			ProfileID: uid,
			Status:    statusParam,
		})
	} else {
		total, err = r.db.Q.CountJobtraceApplicationsSearch(ctx, postgres.CountJobtraceApplicationsSearchParams{
			ProfileID:   uid,
			Status:      statusParam,
			SearchQuery: search,
		})
	}
	if err != nil {
		return ApplicationsPage{}, err
	}
	rows, err := r.db.Q.ListJobtraceApplications(ctx, postgres.ListJobtraceApplicationsParams{
		ProfileID:   uid,
		Status:      statusParam,
		SearchQuery: searchParam,
		PageLimit:   int32(limit),
		PageOffset:  int32(offset),
	})
	if err != nil {
		return ApplicationsPage{}, err
	}
	out := make([]Application, len(rows))
	for i, row := range rows {
		out[i] = applicationFromRow(postgres.GetJobtraceApplicationRow(row))
	}
	r.attachApplicationsLeadFields(ctx, out)
	return ApplicationsPage{
		Applications: out,
		Total:        int(total),
		Limit:        limit,
		Offset:       offset,
	}, nil
}

// applicationSelectSQL is GetJobtraceApplication's select list and joins, in
// the same column order, so each row scans into that row type and maps like a
// single read.
const applicationSelectSQL = `
select
  a.id::text,
  coalesce(a.job_id::text, '')::text as job_id,
  a.status,
  a.notes,
  a.resume_id,
  a.resume_variant_id,
  a.cover_letter_id,
  a.kit_ready,
  a.apply_method,
  a.answers_snapshot,
  a.source_url,
  a.canonical_url,
  a.ats_provider,
  a.external_job_id,
  coalesce(a.capture_payload->>'location', '')::text as captured_location,
  coalesce(a.capture_payload->>'description', '')::text as captured_description, a.pipeline_activity_at,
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
  j.disappeared_at
from linear_job.jobtrace_applications a
left join linear_job.jobtrace_jobs j on j.id = a.job_id
left join linear_job.jobtrace_companies c on c.id = j.company_id`

// applicationsByJobSQL reads the caller's applications for a set of catalog
// jobs in one query.
const applicationsByJobSQL = applicationSelectSQL + `
where a.profile_id = $1 and (
  a.job_id = any($2::uuid[])
  or coalesce(j.canonical_job_id, j.id) = any(
    select coalesce(jj.canonical_job_id, jj.id)
    from linear_job.jobtrace_jobs jj
    where jj.id = any($2::uuid[])
  )
)
order by a.updated_at desc, a.id desc`

// ListApplicationsByJobIDs looks the caller's applications up by catalog job,
// in one query scoped to the caller. Malformed ids (guest "local-…" pointers)
// are skipped rather than failing the whole read; the caller caps how many ids
// one request may carry.
func (r *Repository) ListApplicationsByJobIDs(ctx context.Context, profileID string, jobIDs []string) ([]Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	ids := make([]pgtype.UUID, 0, len(jobIDs))
	for _, raw := range jobIDs {
		if id, ok := database.ResourceUUID(raw); ok {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return []Application{}, nil
	}
	rows, err := r.db.Pool().Query(ctx, applicationsByJobSQL, pid, ids)
	if err != nil {
		return nil, fmt.Errorf("applications by job: %w", err)
	}
	out, err := scanApplicationRows(rows, len(ids))
	if err != nil {
		return nil, fmt.Errorf("applications by job: %w", err)
	}
	r.attachApplicationsLeadFields(ctx, out)
	return out, nil
}

// applicationsExportSQL reads a whole pipeline in one statement, so the export
// is one snapshot: paging by offset duplicated or skipped any row whose
// updated_at moved while the pages were read.
const applicationsExportSQL = applicationSelectSQL + `
where a.profile_id = $1 and ($2::text = '' or a.status = $2::text)
order by a.updated_at desc, a.id desc
limit $3`

// ExportApplications returns up to limit of the caller's applications, newest
// first, optionally narrowed to one status.
func (r *Repository) ExportApplications(ctx context.Context, profileID, status string, limit int) ([]Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, applicationsExportSQL, pid, status, limit)
	if err != nil {
		return nil, fmt.Errorf("export applications: %w", err)
	}
	out, err := scanApplicationRows(rows, 0)
	if err != nil {
		return nil, fmt.Errorf("export applications: %w", err)
	}
	r.attachApplicationsLeadFields(ctx, out)
	return out, nil
}

// interviewLoopApplicationsSQL reads every application an interview loop can
// show: those in an interview or offer stage, and those a prep note or an
// interview event names, however long ago they were last touched.
const interviewLoopApplicationsSQL = applicationSelectSQL + `
where a.profile_id = $1 and (a.status in ('interviewing', 'offer') or a.id = any($2::uuid[]))
order by a.updated_at desc, a.id desc
limit $3`

// ListInterviewLoopApplications returns up to limit of the caller's
// interview-stage applications plus the ones applicationIDs name.
func (r *Repository) ListInterviewLoopApplications(ctx context.Context, profileID string, applicationIDs []string, limit int) ([]Application, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	ids := make([]pgtype.UUID, 0, len(applicationIDs))
	for _, raw := range applicationIDs {
		if id, ok := database.ResourceUUID(raw); ok {
			ids = append(ids, id)
		}
	}
	rows, err := r.db.Pool().Query(ctx, interviewLoopApplicationsSQL, pid, ids, limit)
	if err != nil {
		return nil, fmt.Errorf("interview loop applications: %w", err)
	}
	out, err := scanApplicationRows(rows, 0)
	if err != nil {
		return nil, fmt.Errorf("interview loop applications: %w", err)
	}
	r.attachApplicationsLeadFields(ctx, out)
	return out, nil
}

// scanApplicationRows reads applicationSelectSQL rows and closes them.
func scanApplicationRows(rows pgx.Rows, sizeHint int) ([]Application, error) {
	defer rows.Close()
	out := make([]Application, 0, sizeHint)
	for rows.Next() {
		var i postgres.GetJobtraceApplicationRow
		if err := rows.Scan(
			&i.AID,
			&i.JobID,
			&i.Status,
			&i.Notes,
			&i.ResumeID,
			&i.ResumeVariantID,
			&i.CoverLetterID,
			&i.KitReady,
			&i.ApplyMethod,
			&i.AnswersSnapshot,
			&i.SourceUrl,
			&i.CanonicalUrl,
			&i.AtsProvider,
			&i.ExternalJobID,
			&i.CapturedLocation,
			&i.CapturedDescription,
			&i.PipelineActivityAt,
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
			&i.CompanyAtsProvider,
			&i.CompanyLogoUrl,
			&i.LiveTitle,
			&i.Location,
			&i.Remote,
			&i.Department,
			&i.ApplyUrl,
			&i.ApplyEmail,
			&i.RoleCategory,
			&i.JobStatus,
			&i.GhostScore,
			&i.FirstSeenAt,
			&i.LastSeenAt,
			&i.LastChangedAt,
			&i.DisappearedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, applicationFromRow(i))
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return out, nil
}

func (r *Repository) GetApplication(ctx context.Context, id, profileID string) (*Application, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetJobtraceApplication(ctx, postgres.GetJobtraceApplicationParams{ID: uid, ProfileID: pid})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	app := applicationFromRow(row)
	r.attachApplicationLeadFields(ctx, []*Application{&app})
	return &app, nil
}

// CreateApplication upserts on (profile, job): the bool result reports
// whether a new row was created (false = an application already existed).
func (r *Repository) CreateApplication(ctx context.Context, profileID, jobID, status, jobTitle, jobCompany string) (*Application, bool, error) {
	return r.createApplication(ctx, profileID, jobID, status, jobTitle, jobCompany, nil)
}

func (r *Repository) CreateApplicationWithAppliedAt(ctx context.Context, profileID, jobID, status, jobTitle, jobCompany string, at time.Time) (*Application, bool, error) {
	return r.createApplication(ctx, profileID, jobID, status, jobTitle, jobCompany, &at)
}

func (r *Repository) createApplication(ctx context.Context, profileID, jobID, status, jobTitle, jobCompany string, at *time.Time) (*Application, bool, error) {
	if !applicationStatuses[status] || status == "tentative" {
		return nil, false, fmt.Errorf("invalid application creation status %q", status)
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, false, err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return nil, false, err
	}
	q := r.db.Q
	var tx pgx.Tx
	if at != nil && status == "applied" {
		tx, err = r.db.Pool().Begin(ctx)
		if err != nil {
			return nil, false, err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		q = q.WithTx(tx)
	}
	if resolved, rerr := q.ResolveCanonicalJobID(ctx, jid); rerr == nil && resolved != "" {
		if ruid, perr := database.ParseUUID(resolved); perr == nil {
			jid = ruid
		}
	}
	id, err := q.InsertJobtraceApplication(ctx, postgres.InsertJobtraceApplicationParams{
		ProfileID:  pid,
		JobID:      jid,
		Status:     status,
		JobTitle:   jobTitle,
		JobCompany: jobCompany,
	})
	created := true
	if database.IsNoRows(err) {
		created = false
		id, err = q.GetJobtraceApplicationIDByJob(ctx, postgres.GetJobtraceApplicationIDByJobParams{
			ProfileID: pid,
			JobID:     jid,
		})
	}
	if err != nil {
		return nil, false, err
	}
	if tx != nil {
		if created {
			if _, err := tx.Exec(ctx, `update linear_job.jobtrace_applications set applied_at=$3 where id=$1::uuid and profile_id=$2`, id, pid, at.UTC()); err != nil {
				return nil, false, err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, false, err
		}
	}
	app, err := r.GetApplication(ctx, id, profileID)
	return app, created, err
}

func (r *Repository) UpdateApplication(ctx context.Context, id, profileID string, upd ApplicationUpdate) (*Application, error) {
	return r.updateApplication(ctx, id, profileID, upd, nil, "")
}

// AdvanceApplicationFromMail moves an application forward from a reply and
// writes its timeline event in the same transaction.
func (r *Repository) AdvanceApplicationFromMail(ctx context.Context, id, profileID, status string) (*Application, error) {
	if status != "applied" && status != "interviewing" && status != "offer" && status != "rejected" {
		return nil, fmt.Errorf("unsupported mail application status %q", status)
	}
	return r.updateApplication(ctx, id, profileID, ApplicationUpdate{Status: &status}, func(current string) bool {
		return stageAdvances(current, status) && current != "offer"
	}, movedStageNote(status)+" from mail")
}

// AdvanceApplicationStatusFromMail is AdvanceApplicationFromMail for the mail
// webhook, which cannot import this package's Application type.
func (r *Repository) AdvanceApplicationStatusFromMail(ctx context.Context, id, profileID, status string) error {
	_, err := r.AdvanceApplicationFromMail(ctx, id, profileID, status)
	return err
}

func (r *Repository) AdvanceTrackedApplication(ctx context.Context, id, profileID, status string) (*Application, string, error) {
	if !applicationStatuses[status] || status == "tentative" {
		return nil, "", fmt.Errorf("unsupported tracked application status %q", status)
	}
	if status == "saved" {
		app, err := r.GetApplication(ctx, id, profileID)
		return app, "", err
	}
	app, err := r.updateApplication(ctx, id, profileID, ApplicationUpdate{Status: &status}, func(current string) bool {
		return stageAdvances(current, status)
	}, "")
	if err != nil {
		return nil, "", err
	}
	if app == nil {
		app, err = r.GetApplication(ctx, id, profileID)
		return app, "", err
	}
	return app, app.previousStatus, nil
}

// updateApplication reads the stage under the row lock and returns it as
// previousStatus; a non-empty stageNote writes that move's timeline event too.
func (r *Repository) updateApplication(ctx context.Context, id, profileID string, upd ApplicationUpdate, advanceAllowed func(string) bool, stageNote string) (*Application, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	params := postgres.UpdateJobtraceApplicationParams{
		Status:           database.OptionalText(upd.Status),
		Notes:            database.OptionalText(upd.Notes),
		SetResume:        upd.SetResume,
		SetResumeVariant: upd.SetResumeVariant,
		ID:               uid,
		ProfileID:        pid,
	}
	if upd.ResumeID != nil {
		rid, ok := database.ResourceUUID(*upd.ResumeID)
		if !ok {
			// Guest local-* resume ids are not cloud FKs — treat as absence.
			return nil, nil
		}
		params.ResumeID = rid
	}
	if upd.ResumeVariantID != nil {
		vid, ok := database.ResourceUUID(*upd.ResumeVariantID)
		if !ok {
			return nil, nil
		}
		params.ResumeVariantID = vid
	}
	if err := r.normalizeApplicationResumeSelection(ctx, &params); err != nil {
		return nil, err
	}
	cancelRuns := upd.Status != nil && *upd.Status != "saved"
	if upd.Status != nil || upd.ExpectedUpdatedAt != nil || upd.hasLeadFieldUpdates() {
		tx, err := r.db.Pool().Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if cancelRuns {
			var activeRunID string
			err = tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_ai_apply_runs
where application_id=$1::uuid and profile_id=$2::uuid
  and status in ('queued', 'running', 'needs_user') for update`, uid, pid).Scan(&activeRunID)
			if err != nil && !database.IsNoRows(err) {
				return nil, err
			}
		}
		var current string
		if upd.Status != nil || upd.ExpectedUpdatedAt != nil {
			var sameVersion bool
			if err := tx.QueryRow(ctx, `select status, $3::timestamptz is null or date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $3::timestamptz) from linear_job.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid for update`, uid, pid, upd.ExpectedUpdatedAt).Scan(&current, &sameVersion); err != nil {
				if database.IsNoRows(err) {
					return nil, nil
				}
				return nil, err
			}
			if !sameVersion {
				return nil, errApplicationVersionConflict
			}
			if advanceAllowed != nil && !advanceAllowed(current) {
				return nil, nil
			}
		}
		if _, err := postgres.New(tx).UpdateJobtraceApplication(ctx, params); err != nil {
			if database.IsNoRows(err) {
				return nil, nil
			}
			return nil, err
		}
		if err := applyApplicationLeadUpdate(ctx, tx, uid, pid, upd); err != nil {
			return nil, err
		}
		if stageNote != "" && current != *upd.Status {
			if _, err := postgres.New(tx).InsertApplicationEvent(ctx, postgres.InsertApplicationEventParams{
				ApplicationID: uid, ProfileID: pid, Kind: "stage_change",
				FromStatus: current, ToStatus: *upd.Status, Note: stageNote,
			}); err != nil {
				return nil, err
			}
		}
		if cancelRuns {
			if _, err := tx.Exec(ctx, `update linear_job.jobtrace_ai_apply_runs
set status='canceled', reason=$3, lease_expires_at=null,
  finished_at=now(), updated_at=now()
where application_id=$1::uuid and profile_id=$2::uuid
  and status in ('queued', 'running', 'needs_user')`,
				uid, pid, "application moved to "+*upd.Status); err != nil {
				return nil, err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		app, err := r.GetApplication(ctx, id, profileID)
		if app != nil {
			app.previousStatus = current
		}
		return app, err
	}
	if _, err := r.db.Q.UpdateJobtraceApplication(ctx, params); err != nil {
		if database.IsNoRows(err) {
			return nil, nil
		}
		return nil, err
	}
	return r.GetApplication(ctx, id, profileID)
}

func (r *Repository) DeleteApplication(ctx context.Context, id, profileID string) (bool, error) {
	uid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	// Avoid waiting on delivery locks while holding another delivery row.
	for _, query := range []string{
		`select id from linear_job.jobtrace_ai_apply_runs where application_id=$1 and profile_id=$2 for update nowait`,
		`select id from linear_job.jobtrace_email_apply_operations where application_id=$1 and profile_id=$2 for update nowait`,
	} {
		if _, err := tx.Exec(ctx, query, uid, pid); err != nil {
			return false, applicationDeleteError(err)
		}
	}
	var found string
	if err := tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_applications where id=$1 and profile_id=$2 for update nowait`, uid, pid).Scan(&found); err != nil {
		if database.IsNoRows(err) {
			return false, nil
		}
		return false, applicationDeleteError(err)
	}
	var active bool
	if err := tx.QueryRow(ctx, `select
		exists(select 1 from linear_job.jobtrace_ai_apply_runs where application_id=$1 and status in ('queued','running','needs_user'))
		or exists(select 1 from linear_job.jobtrace_email_apply_operations where application_id=$1 and completed_at is null)`, uid).Scan(&active); err != nil {
		return false, err
	}
	if active {
		return false, errApplicationDeliveryActive
	}
	n, err := postgres.New(tx).DeleteJobtraceApplication(ctx, postgres.DeleteJobtraceApplicationParams{ID: uid, ProfileID: pid})
	if err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return n > 0, nil
}

func applicationDeleteError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "55P03" {
		return errApplicationDeliveryActive
	}
	return err
}

func applicationFromRow(row postgres.GetJobtraceApplicationRow) Application {
	app := Application{
		ID:                  row.AID,
		CaptureSource:       row.CaptureSource,
		ForwardedEmail:      row.ForwardedEmail,
		JobID:               row.JobID,
		Status:              row.Status,
		Notes:               row.Notes,
		KitReady:            row.KitReady,
		ApplyMethod:         row.ApplyMethod,
		SourceURL:           row.SourceUrl,
		CanonicalURL:        row.CanonicalUrl,
		ATSProvider:         row.AtsProvider,
		ExternalJobID:       row.ExternalJobID,
		CapturedLocation:    row.CapturedLocation,
		CapturedDescription: ingest.NormalizeDescription(row.CapturedDescription),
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
	return app
}
