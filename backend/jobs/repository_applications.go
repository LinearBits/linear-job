package jobs

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func (r *Repository) ListApplications(ctx context.Context, profileID string, limit, offset int, status, search string) (ApplicationsPage, error) {
	return r.listApplicationPage(ctx, profileID, limit, offset, status, search, true)
}

func (r *Repository) listApplicationPage(
	ctx context.Context, profileID string, limit, offset int, status, search string, needTotal bool,
) (ApplicationsPage, error) {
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
	rows, err := r.db.Pool().Query(ctx, applicationsPageSQL, uid, status, search, limit, offset)
	if err != nil {
		return ApplicationsPage{}, err
	}
	out, err := scanApplicationRows(rows, limit)
	if err != nil {
		return ApplicationsPage{}, err
	}
	page := ApplicationsPage{Applications: out, Limit: limit, Offset: offset}
	if !needTotal {
		return page, nil
	}
	if len(out) < limit && (len(out) > 0 || offset == 0) {
		page.Total = offset + len(out)
		return page, nil
	}
	page.Total, err = r.countApplications(ctx, uid, status, search)
	if err != nil {
		return ApplicationsPage{}, err
	}
	return page, nil
}

func (r *Repository) countApplications(ctx context.Context, profileID pgtype.UUID, status, search string) (int, error) {
	statusParam := pgtype.Text{String: status, Valid: status != ""}
	if search == "" {
		total, err := r.db.Q.CountJobtraceApplications(ctx, postgres.CountJobtraceApplicationsParams{
			ProfileID: profileID,
			Status:    statusParam,
		})
		return int(total), err
	}
	total, err := r.db.Q.CountJobtraceApplicationsSearch(ctx, postgres.CountJobtraceApplicationsSearchParams{
		ProfileID:   profileID,
		Status:      statusParam,
		SearchQuery: search,
	})
	return int(total), err
}

// applicationsPageSQL is one page of the caller's applications, newest first,
// optionally narrowed to a status and a search text.
const applicationsPageSQL = applicationSelectSQL + `
where a.profile_id = $1
  and ($2::text = '' or a.status = $2::text)
  and ($3::text = ''
    or strpos(lower(a.job_title), lower($3::text)) > 0
    or strpos(lower(a.job_company), lower($3::text)) > 0
    or strpos(lower(a.notes), lower($3::text)) > 0
    or strpos(lower(a.canonical_url), lower($3::text)) > 0
    or strpos(lower(a.capture_payload->>'location'), lower($3::text)) > 0
    or strpos(lower(j.title), lower($3::text)) > 0
    or strpos(lower(j.location), lower($3::text)) > 0
    or strpos(lower(c.name), lower($3::text)) > 0)
order by a.updated_at desc, a.id desc
limit $4 offset $5`

// applicationsByJobSQL reads the caller's applications for a set of catalog
// jobs in one query.
const applicationsByJobSQL = applicationSelectSQL + `
where a.profile_id = $1 and (
  a.job_id = any($2::uuid[])
  or coalesce(j.canonical_job_id, j.id) = any(
    select coalesce(jj.canonical_job_id, jj.id)
    from jobs.jobtrace_jobs jj
    where jj.id = any($2::uuid[])
  )
)
order by a.updated_at desc, a.id desc`

// ListApplicationsByJobIDs looks the caller's applications up by catalog job,
// in one query scoped to the caller. Malformed ids (guest "local-…" pointers)
// are skipped rather than failing the whole read; the caller caps how many ids
// one request may carry.
func (r *Repository) ListApplicationsByJobIDs(ctx context.Context, profileID string, jobIDs []string) ([]Application, error) {
	return r.listApplicationsByIDs(ctx, applicationsByJobSQL, profileID, jobIDs)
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
	return out, nil
}

// sentDatesLimit bounds one answer; nobody sends this many in a year.
const sentDatesLimit = 5000

// ListSentDates returns when each of the caller's applications was sent, from
// since on, newest first.
func (r *Repository) ListSentDates(ctx context.Context, profileID string, since time.Time) ([]time.Time, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select applied_at
from jobs.jobtrace_applications
where profile_id = $1 and applied_at >= $2
order by applied_at desc
limit $3`, pid, since, sentDatesLimit)
	if err != nil {
		return nil, fmt.Errorf("sent dates: %w", err)
	}
	return pgx.CollectRows(rows, pgx.RowTo[time.Time])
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
	return out, nil
}

func getApplicationTx(ctx context.Context, tx pgx.Tx, uid, pid pgtype.UUID) (*Application, error) {
	rows, err := tx.Query(ctx, applicationSelectSQL+`
where a.id = $1 and a.profile_id = $2`, uid, pid)
	if err != nil {
		return nil, err
	}
	apps, err := scanApplicationRows(rows, 1)
	if err != nil || len(apps) == 0 {
		return nil, err
	}
	return &apps[0], nil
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
	rows, err := r.db.Pool().Query(ctx, applicationSelectSQL+`
where a.id = $1 and a.profile_id = $2`, uid, pid)
	if err != nil {
		return nil, err
	}
	apps, err := scanApplicationRows(rows, 1)
	if err != nil || len(apps) == 0 {
		return nil, err
	}
	return &apps[0], nil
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
			if _, err := tx.Exec(ctx, `update jobs.jobtrace_applications set applied_at=$3 where id=$1::uuid and profile_id=$2`, id, pid, at.UTC()); err != nil {
				return nil, false, err
			}
		}
		uid, ok := database.ResourceUUID(id)
		var app *Application
		if ok {
			app, err = getApplicationTx(ctx, tx, uid, pid)
			if err != nil {
				return nil, false, err
			}
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, false, err
		}
		return app, created, nil
	}
	app, err := r.GetApplication(ctx, id, profileID)
	return app, created, err
}

func (r *Repository) UpdateApplication(ctx context.Context, id, profileID string, upd ApplicationUpdate) (*Application, error) {
	return r.updateApplication(ctx, id, profileID, upd, nil, "", nil)
}

// AdvanceApplicationFromMail moves an application forward from a reply and
// writes its timeline event in the same transaction.
func (r *Repository) AdvanceApplicationFromMail(ctx context.Context, id, profileID, status string) (*Application, error) {
	return r.advanceApplicationFromMail(ctx, id, profileID, status, nil)
}

func (r *Repository) advanceApplicationFromMail(ctx context.Context, id, profileID, status string, receivedAt *time.Time) (*Application, error) {
	if status != "applied" && status != "interviewing" && status != "offer" && status != "rejected" {
		return nil, fmt.Errorf("unsupported mail application status %q", status)
	}
	return r.updateApplication(ctx, id, profileID, ApplicationUpdate{Status: &status}, func(current string) (bool, error) {
		return stageAdvances(current, status) && current != "offer", nil
	}, movedStageNote(status)+" from mail", receivedAt)
}

// AdvanceApplicationStatusFromMail is AdvanceApplicationFromMail for the mail
// webhook, which cannot import this package's Application type.
func (r *Repository) AdvanceApplicationStatusFromMail(ctx context.Context, id, profileID, status string, receivedAt time.Time) error {
	_, err := r.advanceApplicationFromMail(ctx, id, profileID, status, &receivedAt)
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
	app, err := r.updateApplication(ctx, id, profileID, ApplicationUpdate{Status: &status}, func(current string) (bool, error) {
		return stageAdvances(current, status), nil
	}, "", nil)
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
func (r *Repository) updateApplication(ctx context.Context, id, profileID string, upd ApplicationUpdate, checkStage func(string) (bool, error), stageNote string, receivedAt *time.Time) (*Application, error) {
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
	readStage := upd.Status != nil || upd.ExpectedUpdatedAt != nil || checkStage != nil
	if readStage || upd.hasLeadFieldUpdates() {
		tx, err := r.db.Pool().Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		if cancelRuns {
			var activeRunID string
			err = tx.QueryRow(ctx, `select id::text from jobs.jobtrace_ai_apply_runs
where application_id=$1::uuid and profile_id=$2::uuid
  and status in ('queued', 'running', 'needs_user') for update`, uid, pid).Scan(&activeRunID)
			if err != nil && !database.IsNoRows(err) {
				return nil, err
			}
		}
		var current string
		if readStage {
			var sameVersion, currentMail bool
			if err := tx.QueryRow(ctx, `select status,
       $3::timestamptz is null or date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', $3::timestamptz),
       $4::timestamptz is null or greatest(stage_entered_at, pipeline_activity_at) <= $4
from jobs.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid for update`,
				uid, pid, upd.ExpectedUpdatedAt, receivedAt).Scan(&current, &sameVersion, &currentMail); err != nil {
				if database.IsNoRows(err) {
					return nil, nil
				}
				return nil, err
			}
			if !sameVersion {
				return nil, errApplicationVersionConflict
			}
			if !currentMail {
				return nil, nil
			}
			if checkStage != nil {
				if allowed, err := checkStage(current); err != nil || !allowed {
					return nil, err
				}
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
			if _, err := tx.Exec(ctx, `update jobs.jobtrace_ai_apply_runs r
set status='canceled', reason=$3, lease_expires_at=null,
  finished_at=now(), updated_at=now()
where r.application_id=$1::uuid and r.profile_id=$2::uuid
  and r.status in ('queued', 'running', 'needs_user')
  and not `+aiApplyPossibleSubmitSQL+`
  and not `+aiApplyActiveEmailOpSQL,
				uid, pid, "application moved to "+*upd.Status); err != nil {
				return nil, err
			}
		}
		app, err := getApplicationTx(ctx, tx, uid, pid)
		if err != nil {
			return nil, err
		}
		if err := tx.Commit(ctx); err != nil {
			return nil, err
		}
		if app != nil {
			app.previousStatus = current
		}
		return app, nil
	}
	if _, err := r.db.Q.UpdateJobtraceApplication(ctx, params); err != nil {
		if database.IsNoRows(err) {
			return nil, nil
		}
		return nil, err
	}
	return r.GetApplication(ctx, id, profileID)
}
