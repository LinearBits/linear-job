package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// The tracker flags Applied and Interviewing rows quiet this long for a
// follow-up (and twice as long as stale), counted from pipeline activity, never
// updated_at.
const pipelineFollowUpQuietDays = 7

type PipelinePolicy struct {
	AutoClose      bool `json:"autoClose"`
	NoResponseDays int  `json:"noResponseDays"`
}

type pipelinePolicyStore interface {
	PipelinePolicy(context.Context, string) (PipelinePolicy, error)
	SavePipelinePolicy(context.Context, string, PipelinePolicy) error
	ReviewTentativeApplication(context.Context, string, string, string, string, string, *time.Time) (*Application, error)
}

func (r *Repository) PipelinePolicy(ctx context.Context, profileID string) (PipelinePolicy, error) {
	p := PipelinePolicy{AutoClose: true, NoResponseDays: 60}
	err := r.db.Pool().QueryRow(ctx, `select coalesce((select auto_close from linear_job.jobtrace_pipeline_policy where profile_id=$1::uuid),true), coalesce((select no_response_days from linear_job.jobtrace_pipeline_policy where profile_id=$1::uuid),60)`, profileID).Scan(&p.AutoClose, &p.NoResponseDays)
	return p, err
}
func (r *Repository) SavePipelinePolicy(ctx context.Context, profileID string, p PipelinePolicy) error {
	_, err := r.db.Pool().Exec(ctx, `insert into linear_job.jobtrace_pipeline_policy(profile_id,auto_close,no_response_days) values($1::uuid,$2,$3) on conflict(profile_id) do update set auto_close=excluded.auto_close,no_response_days=excluded.no_response_days,updated_at=now()`, profileID, p.AutoClose, p.NoResponseDays)
	return err
}
func (h *Handler) handlePipelinePolicy(w http.ResponseWriter, r *http.Request) {
	owner, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(pipelinePolicyStore)
	if !ok {
		httputil.WriteErr(w, 503, "pipeline settings unavailable")
		return
	}
	if r.Method == http.MethodPut {
		var p PipelinePolicy
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&p); err != nil || p.NoResponseDays < 14 || p.NoResponseDays > 365 {
			httputil.WriteErr(w, 400, "Choose 14–365 days")
			return
		}
		if err := store.SavePipelinePolicy(r.Context(), owner.ID, p); err != nil {
			httputil.WriteErr(w, 500, "Could not save pipeline settings")
			return
		}
	}
	p, err := store.PipelinePolicy(r.Context(), owner.ID)
	if err != nil {
		httputil.WriteErr(w, 500, "Could not load pipeline settings")
		return
	}
	httputil.WriteJSON(w, 200, p)
}

func (h *Handler) RunPipelineLifecycleWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil {
		return
	}
	store, ok := h.repo.(interface {
		CloseUnansweredApplications(context.Context, time.Time) (int64, error)
	})
	if !ok {
		return
	}
	run := func() {
		if !enabled.On(ctx) {
			return
		}
		pass, cancel := context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
		if pruner, ok := h.repo.(interface{ PruneExpiredRecords(context.Context) error }); ok {
			if err := pruner.PruneExpiredRecords(pass); err != nil {
				slog.Warn("jobs: retention pass failed", "error", err)
			}
		}
		// Drain the backlog a batch at a time until a short batch says it is
		// empty, so a large backlog does not take one batch per hour.
		for range maxCloseBatchesPerPass {
			closed, err := store.CloseUnansweredApplications(pass, time.Now().UTC())
			if err != nil {
				slog.Warn("jobs: pipeline lifecycle pass failed", "error", err)
				return
			}
			if closed < closeBatchSize {
				return
			}
		}
	}
	run()
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run()
		}
	}
}

const (
	closeBatchSize         = 500
	maxCloseBatchesPerPass = 20
)

// CloseUnansweredApplications moves up to closeBatchSize silent entries to
// "No response" and reports how many it closed. Applied
// waits the owner's full window; Interviewing waits half of it (never under 14
// days), counted from the last stage move, meaningful email or interview slot.
// A row from before pipeline_activity_at existed, or one in Interviewing, also
// reads its stage events and mail, because neither bumps that column there.
// updated_at never counts: notes, drafts and catalog matches move it.
func (r *Repository) CloseUnansweredApplications(ctx context.Context, now time.Time) (int64, error) {
	result, err := r.db.Pool().Exec(ctx, `with eligible as (
 select a.id,a.profile_id,a.status,w.days
 from linear_job.jobtrace_applications a
 left join linear_job.jobtrace_pipeline_policy p on p.profile_id=a.profile_id
 cross join lateral (select case when a.status='interviewing' then greatest(14,coalesce(p.no_response_days,60)/2) else coalesce(p.no_response_days,60) end as days) w
 where coalesce(p.auto_close,true)
 and ((a.status='applied' and a.applied_at is not null) or a.status='interviewing')
 and greatest(a.applied_at,a.pipeline_activity_at,
 (select max(e.created_at) from linear_job.jobtrace_application_events e where (a.pipeline_activity_at is null or a.status='interviewing') and e.application_id=a.id and e.profile_id=a.profile_id and e.kind in ('status_change','stage_change')),
 (select max(m.received_at) from linear_job.jobtrace_email_threads t join linear_job.jobtrace_email_messages m on m.thread_id=t.id and m.profile_id=a.profile_id
 where (a.pipeline_activity_at is null or a.status='interviewing') and t.application_id=a.id and t.profile_id=a.profile_id and m.subject !~* '^(fw|fwd):'
 and (m.direction='outbound' or m.label in ('interview','offer','rejection','recruiter','assessment_invite','incomplete_application'))),
 (select max(coalesce(i.ends_at,i.starts_at+interval '90 minutes')) from linear_job.jobtrace_interview_events i
 where a.status='interviewing' and i.application_id=a.id and i.profile_id=a.profile_id and i.status<>'dismissed')) <= $1::timestamptz-make_interval(days=>w.days)
 and not exists(select 1 from linear_job.jobtrace_application_events e where e.application_id=a.id and e.profile_id=a.profile_id and e.kind='reminder' and e.completed_at is null and e.due_at>$1)
 and not exists(select 1 from linear_job.jobtrace_interview_events i where i.application_id=a.id and i.profile_id=a.profile_id and (i.status='action_required' or (i.status='scheduled' and coalesce(i.ends_at,i.starts_at+interval '90 minutes')>$1)))
 and not exists(select 1 from linear_job.employer_interviews i join linear_job.employer_application_submissions s on s.id=i.submission_id and s.organization_id=i.organization_id
 where s.private_application_id=a.id and s.candidate_profile_id=a.profile_id and i.status='scheduled' and coalesce(i.ends_at,i.starts_at+interval '90 minutes')>$1)
 and not exists(select 1 from linear_job.jobtrace_ai_apply_runs run where run.application_id=a.id and run.status in ('queued','running','needs_user'))
 order by a.pipeline_activity_at nulls first,a.id limit $2 for update of a skip locked
 ), closed as (
 update linear_job.jobtrace_applications a set status='no_response',updated_at=$1 from eligible e where a.id=e.id and a.status=e.status returning a.id,a.profile_id,e.days,e.status as from_status
 ) insert into linear_job.jobtrace_application_events(application_id,profile_id,kind,from_status,to_status,note,created_at)
 select id,profile_id,'stage_change',from_status,'no_response',case when from_status='interviewing'
 then 'Closed after '||days||' days with no word since the last interview step. This is not a rejection.'
 else 'Closed after '||days||' days without a meaningful reply or follow-up. This is not a rejection.' end,$1 from closed`, now, closeBatchSize)
	return result.RowsAffected(), err
}

func (r *Repository) RecordRecruiterActivity(ctx context.Context, profileID, applicationID, label string, at time.Time) error {
	if applicationID == "" {
		return nil
	}
	next := ""
	switch label {
	case "interview", "assessment_invite":
		next = "interviewing"
	case "offer":
		next = "offer"
	case "rejection":
		next = "rejected"
	case "recruiter", "incomplete_application":
		next = "applied"
	default:
		return nil
	}
	_, err := r.db.Pool().Exec(ctx, `with prior as (
 select id,profile_id,status from linear_job.jobtrace_applications where id=$1::uuid and profile_id=$2::uuid for update
 ), changed as (
 update linear_job.jobtrace_applications set pipeline_activity_at=greatest(pipeline_activity_at,$4),
 status=case when jobtrace_applications.status='no_response' and $3='applied' then coalesce((select e.from_status from linear_job.jobtrace_application_events e where e.application_id=prior.id and e.profile_id=prior.profile_id and e.kind='stage_change' and e.to_status='no_response' and e.from_status in ('applied','interviewing') order by e.created_at desc limit 1),$3) when jobtrace_applications.status='no_response' then $3 when jobtrace_applications.status in ('saved','applied') and $3 in ('interviewing','offer','rejected') then $3 when jobtrace_applications.status='interviewing' and $3 in ('offer','rejected') then $3 else jobtrace_applications.status end,
 updated_at=now()
 from prior where jobtrace_applications.id=prior.id and jobtrace_applications.status in ('saved','applied','interviewing','offer','no_response')
 returning jobtrace_applications.id,jobtrace_applications.profile_id,jobtrace_applications.status,prior.status as old_status
 ) insert into linear_job.jobtrace_application_events(application_id,profile_id,kind,from_status,to_status,note)
 select id,profile_id,case when old_status<>status then 'stage_change' else 'email' end,old_status,status,'Recruiter message received: '||$5 from changed`, applicationID, profileID, next, at, label)
	return err
}

func (r *Repository) ReviewTentativeApplication(ctx context.Context, profileID, id, title, company, status string, appliedAt *time.Time) (*Application, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	result, err := tx.Exec(ctx, `update linear_job.jobtrace_applications set job_id=case when job_title=$3 and job_company=$4 then job_id else null end, capture_payload=case when job_id is not null and (job_title<>$3 or job_company<>$4) then capture_payload-'description'-'location' else capture_payload end, job_title=$3,job_company=$4,status=$5,applied_at=$6,updated_at=now() where id=$1::uuid and profile_id=$2::uuid and status='tentative'`, id, profileID, title, company, status, appliedAt)
	if err != nil {
		return nil, err
	}
	if result.RowsAffected() == 0 {
		return nil, nil
	}
	if _, err = tx.Exec(ctx, `insert into linear_job.jobtrace_application_events(application_id,profile_id,kind,from_status,to_status,note) values($1::uuid,$2::uuid,'stage_change','tentative',$3,'Forwarded application reviewed and confirmed by owner.')`, id, profileID, status); err != nil {
		return nil, err
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, err
	}
	return r.GetApplication(ctx, id, profileID)
}
func (h *Handler) handleReviewTentative(w http.ResponseWriter, r *http.Request) {
	owner, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.repo.(pipelinePolicyStore)
	if !ok {
		httputil.WriteErr(w, 503, "Review unavailable")
		return
	}
	if _, ok := database.ResourceUUID(r.PathValue("id")); !ok {
		httputil.WriteErr(w, 404, "Application not found")
		return
	}
	var input struct {
		Title     string     `json:"title"`
		Company   string     `json:"company"`
		Status    string     `json:"status"`
		AppliedAt *time.Time `json:"appliedAt"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&input); err != nil {
		httputil.WriteErr(w, 400, "Invalid review")
		return
	}
	input.Title = strings.TrimSpace(input.Title)
	input.Company = strings.TrimSpace(input.Company)
	if input.Title == "" || len(input.Title) > 300 || input.Company == "" || len(input.Company) > 300 || !applicationStatuses[input.Status] || input.Status == "tentative" {
		httputil.WriteErr(w, 400, "Confirm a role, company and stage")
		return
	}
	if input.Status != "saved" && (input.AppliedAt == nil || input.AppliedAt.After(time.Now().Add(time.Minute))) {
		httputil.WriteErr(w, 400, "Confirm the actual application date")
		return
	}
	if input.Status == "saved" {
		input.AppliedAt = nil
	}
	app, err := store.ReviewTentativeApplication(r.Context(), owner.ID, r.PathValue("id"), input.Title, input.Company, input.Status, input.AppliedAt)
	if err != nil {
		httputil.WriteErr(w, 500, "Could not confirm application")
		return
	}
	if app == nil {
		httputil.WriteErr(w, 409, "Application is no longer tentative; refresh the pipeline")
		return
	}
	h.publishApplication(owner.ID, app, ApplicationChangeSourceWeb)
	httputil.WriteJSON(w, 200, map[string]any{"application": app})
}

func (r *Repository) ListStaleApplications(ctx context.Context, profileID string) ([]StaleApplicationNudgeDTO, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListStaleApplicationsForNudge(ctx, postgres.ListStaleApplicationsForNudgeParams{ProfileID: pid, QuietDays: pipelineFollowUpQuietDays})
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	out := make([]StaleApplicationNudgeDTO, len(rows))
	for i, row := range rows {
		since := database.PgTimestamptzTime(row.StageSince)
		days := 0
		if !since.IsZero() && now.After(since) {
			days = int(now.Sub(since).Hours() / 24)
		}
		note := fmt.Sprintf("No change for %d days in %s — send a short follow-up check-in.", days, applicationStatusLabel(row.Status))
		out[i] = StaleApplicationNudgeDTO{
			ApplicationID: row.ApplicationID,
			JobTitle:      row.JobTitle,
			JobCompany:    row.JobCompany,
			Status:        row.Status,
			DaysInStage:   days,
			StageSince:    since,
			UpdatedAt:     database.PgTimestamptzTime(row.UpdatedAt),
			SuggestedNote: note,
		}
	}
	return out, nil
}
