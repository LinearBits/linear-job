package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

const aiApplyRunColumns = `r.id::text, r.application_id::text, coalesce(a.status, ''), coalesce(r.job_id::text, ''), r.origin, r.channel,
  r.status, r.apply_url, r.ats_provider, r.site_key, r.attempts, r.total_attempts,
  r.reason, r.confirmation, r.confirmation_url, r.confirmation_snippet,
  r.proof_hash, r.proof_signature, r.proof_captured_at, r.proof_payload, r.steps,
  r.credit_charged, coalesce(a.job_title, ''), coalesce(a.job_company, ''), r.lease_expires_at,
  r.queued_at, r.started_at, r.finished_at, r.updated_at, r.runner_id,
  case when r.status = 'queued' then r.hold_reason else '' end,
  case when r.status = 'queued' then r.hold_until end,
  r.approved, r.approved_answers, r.review_answers, r.proof_screenshots, r.resume_snapshot`

func scanAIApplyRun(row pgx.Row) (AIApplyRun, error) {
	var run AIApplyRun
	var steps []byte
	var proofPayload []byte
	var approved, review, screenshots []byte
	err := row.Scan(&run.ID, &run.ApplicationID, &run.ApplicationStatus, &run.JobID, &run.Origin, &run.Channel,
		&run.Status, &run.ApplyURL, &run.ATSProvider, &run.SiteKey, &run.Attempts, &run.TotalAttempts,
		&run.Reason, &run.Confirmation, &run.ConfirmationURL, &run.ConfirmationSnippet,
		&run.ProofHash, &run.ProofSignature, &run.ProofCapturedAt, &proofPayload, &steps,
		&run.CreditCharged, &run.JobTitle, &run.JobCompany, &run.LeaseExpiresAt,
		&run.QueuedAt, &run.StartedAt, &run.FinishedAt, &run.UpdatedAt, &run.runnerID,
		&run.HoldReason, &run.HoldUntil,
		&run.Approved, &approved, &review, &screenshots, &run.ResumeSnapshot)
	if err != nil {
		return run, err
	}
	run.ApprovedAnswers, run.ReviewAnswers = reviewedAnswersJSON(approved), reviewedAnswersJSON(review)
	run.ProofScreenshots = aiApplyScreenshotsJSON(run.ID, screenshots)
	if len(proofPayload) > 0 && string(proofPayload) != "{}" {
		run.ProofPayload = json.RawMessage(proofPayload)
	}
	run.Steps = []AIApplyStep{}
	if len(steps) > 0 {
		if err := json.Unmarshal(steps, &run.Steps); err != nil {
			run.Steps = []AIApplyStep{}
		}
	}
	run.JobCompany = normalizeRunCompany(run.JobCompany, run.ApplyURL)
	return run, nil
}

func scanAIApplyRuns(rows pgx.Rows) ([]AIApplyRun, error) {
	defer rows.Close()
	out := []AIApplyRun{}
	for rows.Next() {
		run, err := scanAIApplyRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, rows.Err()
}

// selectRunByID reads one run joined to its application for the title/company.
const selectRunByID = `select ` + aiApplyRunColumns + `
from jobs.jobtrace_ai_apply_runs r
left join jobs.jobtrace_applications a on a.id = r.application_id
where r.profile_id = $1 and r.id = $2`

const insertAIApplyRunSQL = `
insert into jobs.jobtrace_ai_apply_runs
  (profile_id, application_id, job_id, origin, channel, status, apply_url, ats_provider, site_key, reason, confirmation,
   credit_charged, finished_at, hold_reason, hold_until, resume_snapshot)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
  case when $6 in ('submitted', 'failed', 'canceled') then now() end, $13, $14, $15::jsonb)
on conflict (application_id) where status in ('queued', 'running', 'needs_user') do nothing
returning id::text`

func clearRunAlerts(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, applicationID, runID string) error {
	_, err := tx.Exec(ctx, `
delete from jobs.jobtrace_notifications n
where n.profile_id = $1 and n.application_id = $2::uuid and n.kind = 'ai_apply'
  and (split_part(n.body, chr(10), 1) = $3
    or (n.body not like 'ai-apply-run:%'
      and (n.title like 'AI Apply needs you: %' or n.title like 'AI Apply stopped waiting: %')
      and exists (
        select 1 from jobs.jobtrace_ai_apply_runs r
        where r.profile_id = n.profile_id and r.application_id = n.application_id and r.id = $4::uuid
          and n.created_at >= r.created_at
          and not exists (
            select 1 from jobs.jobtrace_ai_apply_runs other
            where other.profile_id = r.profile_id and other.application_id = r.application_id and other.id <> r.id
          )
      )))`, pid, applicationID, "ai-apply-run:"+runID, runID)
	return err
}

func (r *Repository) recordManualCompletionAlert(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, run *AIApplyRun) error {
	// A fresh ID wakes the bell's live cursor, even when the handoff was already read.
	if err := clearRunAlerts(ctx, tx, pid, run.ApplicationID, run.ID); err != nil {
		return fmt.Errorf("replace AI Apply handoff: %w", err)
	}
	title := "Applied: " + firstNonBlank(run.JobTitle, "Application")
	body := "You marked your application to " + firstNonBlank(run.JobCompany, "the employer") + " as applied."
	jobID, body := runNotificationDetails(run, body)
	_, err := createJobNotification(ctx, r.db.Q.WithTx(tx), database.PgUUIDString(pid), "ai_apply",
		clampLen(title, 200), body, jobID, &run.ApplicationID)
	return err
}

func insertAIApplyRun(ctx context.Context, db postgres.DBTX, pid, appID pgtype.UUID, jobID any, in AIApplyRunInput) (string, error) {
	var reason string
	var until *time.Time
	if in.InitialHold != nil {
		reason = in.InitialHold.Reason
		until = &in.InitialHold.Until
	}
	var id string
	err := db.QueryRow(ctx, insertAIApplyRunSQL,
		pid, appID, jobID, in.Origin, in.Channel, in.Status, in.ApplyURL, in.ATSProvider, in.SiteKey,
		clampLen(in.Reason, 500), clampLen(in.Confirmation, 500), in.CreditCharged, reason, until, in.ResumeSnapshot).Scan(&id)
	return id, err
}

func (r *Repository) CreateAIApplyRun(ctx context.Context, in AIApplyRunInput) (AIApplyRun, bool, error) {
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	appID, err := database.ParseUUID(in.ApplicationID)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	var jobID any
	if strings.TrimSpace(in.JobID) != "" {
		jid, err := database.ParseUUID(in.JobID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		jobID = jid
	}
	if in.Status == "" {
		in.Status = aiRunQueued
	}
	if in.Channel == "" {
		in.Channel = "browser"
	}
	if in.Origin == "" {
		in.Origin = "manual"
	}
	id, err := insertAIApplyRun(ctx, r.db.Pool(), pid, appID, jobID, in)
	if errors.Is(err, pgx.ErrNoRows) {
		existing, err := r.GetOpenAIApplyRunForApplication(ctx, in.ProfileID, in.ApplicationID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if existing == nil {
			return AIApplyRun{}, false, pgx.ErrNoRows
		}
		return *existing, false, nil
	}
	if err != nil {
		return AIApplyRun{}, false, err
	}
	run, err := r.GetAIApplyRun(ctx, in.ProfileID, id)
	if err != nil || run == nil {
		return AIApplyRun{}, false, fmt.Errorf("read created run: %w", err)
	}
	return *run, true, nil
}

// ListAIApplyRuns and ListAIApplyActiveRuns put queued runs in the order they
// start, oldest first as ClaimPacedAIApplyRun takes them; every other status is
// newest first.
func (r *Repository) ListAIApplyRuns(ctx context.Context, profileID string, limit int) ([]AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := r.db.Pool().Query(ctx, `
with active as materialized (
  select r.id, case r.status when 'needs_user' then 0 when 'running' then 1 else 2 end as priority,
    r.queued_at as sort_at, case when r.status = 'queued' then r.queued_at end as run_order
  from jobs.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('needs_user', 'running', 'queued')
  order by priority, run_order, r.queued_at desc, r.id desc
  limit $2
), finished as materialized (
  select r.id, coalesce(r.finished_at, r.queued_at) as sort_at
  from jobs.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('submitted', 'failed', 'canceled')
  order by coalesce(r.finished_at, r.queued_at) desc, r.id desc
  limit greatest($2 - (select count(*) from active), 0)
), picked as (
  select id, priority, sort_at, run_order from active
  union all
  select id, 3 as priority, sort_at, null from finished
)
select `+aiApplyRunColumns+`
from picked p
cross join lateral (
  select * from jobs.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join jobs.jobtrace_applications a on a.id = r.application_id
order by p.priority, p.run_order, p.sort_at desc, p.id desc
limit $2`, pid, limit)
	if err != nil {
		return nil, err
	}
	return scanAIApplyRuns(rows)
}

func (r *Repository) ListAIApplyActiveRuns(ctx context.Context, profileID string, limit int) ([]AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit < 1 || limit > aiApplyActivePageMax {
		return nil, fmt.Errorf("invalid active limit")
	}
	rows, err := r.db.Pool().Query(ctx, `
with picked as materialized (
  select r.id, case r.status when 'needs_user' then 0 when 'running' then 1 else 2 end as priority,
    r.queued_at, case when r.status = 'queued' then r.queued_at end as run_order
  from jobs.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('needs_user', 'running', 'queued')
  order by priority, run_order, r.queued_at desc, r.id desc
  limit $2
)
select `+aiApplyRunColumns+`
from picked p
cross join lateral (
  select * from jobs.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join jobs.jobtrace_applications a on a.id = r.application_id
order by p.priority, p.run_order, p.queued_at desc, p.id desc`, pid, limit)
	if err != nil {
		return nil, err
	}
	return scanAIApplyRuns(rows)
}

func (r *Repository) AIApplyActiveCursor(ctx context.Context, profileID string) (time.Time, int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return time.Time{}, 0, err
	}
	var at time.Time
	var total int
	err = r.db.Pool().QueryRow(ctx, `
select now(), count(*)::int
from jobs.jobtrace_ai_apply_runs r
where r.profile_id = $1 and r.status in ('needs_user', 'running', 'queued')`, pid).Scan(&at, &total)
	return at, total, err
}

// ListAIApplyActiveChanges backs the incremental expanded-queue refresh: runs
// written after `since` that are open, or that left the open set since then.
// Every run write sets updated_at = now() and every move out of the open set
// also sets finished_at, so one range on the profile's updated_at index
// (migration 389) finds them, bounded by the changes rather than the queue.
func (r *Repository) ListAIApplyActiveChanges(ctx context.Context, profileID string, since time.Time, limit int) ([]AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit < 1 || limit > aiApplyActivePageMax+1 {
		return nil, fmt.Errorf("invalid active change limit")
	}
	rows, err := r.db.Pool().Query(ctx, `
with changed as materialized (
  select r.id
  from jobs.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.updated_at > $2
    and (r.status in ('needs_user', 'running', 'queued')
      or coalesce(r.finished_at, r.queued_at) > $2)
  limit $3
)
select `+aiApplyRunColumns+`
from changed c
cross join lateral (
  select * from jobs.jobtrace_ai_apply_runs where id = c.id limit 1
) r
left join jobs.jobtrace_applications a on a.id = r.application_id`, pid, since, limit)
	if err != nil {
		return nil, err
	}
	return scanAIApplyRuns(rows)
}

func (r *Repository) ListOpenAIApplyApplications(ctx context.Context, profileID string) ([]AIApplyOpenApplication, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select application_id::text, id::text, status
from jobs.jobtrace_ai_apply_runs
where profile_id = $1 and status in ('needs_user', 'running', 'queued')`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]AIApplyOpenApplication, 0)
	for rows.Next() {
		var item AIApplyOpenApplication
		if err := rows.Scan(&item.ApplicationID, &item.RunID, &item.Status); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *Repository) ListAIApplyHistory(ctx context.Context, profileID string, beforeAt *time.Time, beforeID string, limit int) ([]AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	query := `select ` + aiApplyRunColumns + `
from jobs.jobtrace_ai_apply_runs r
left join jobs.jobtrace_applications a on a.id = r.application_id
where r.profile_id = $1 and r.status in ('submitted', 'failed', 'canceled')`
	args := []any{pid}
	if beforeAt != nil {
		id, err := database.ParseUUID(beforeID)
		if err != nil {
			return nil, err
		}
		query += ` and (coalesce(r.finished_at, r.queued_at), r.id) < ($2, $3)`
		args = append(args, *beforeAt, id)
	}
	query += ` order by coalesce(r.finished_at, r.queued_at) desc, r.id desc limit $` + fmt.Sprint(len(args)+1)
	args = append(args, limit)
	rows, err := r.db.Pool().Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return scanAIApplyRuns(rows)
}

func matchingAIProviders(query string) []string {
	if len(query) < 3 {
		return nil
	}
	providers := []string{}
	for _, item := range [...]struct{ id, label string }{
		{"platform", "linearbits ai"},
		{"openai", "openai"},
		{"anthropic", "anthropic"},
		{"gemini", "google gemini"},
		{"xai", "xai"},
		{"mistral", "mistral"},
		{"groq", "groq"},
		{"openrouter", "openrouter"},
	} {
		if strings.Contains(item.id, query) || strings.Contains(item.label, query) {
			providers = append(providers, item.id)
		}
	}
	return providers
}

// likeEscaper makes text match itself in a LIKE pattern, escaping with
// backslash, LIKE's default escape character.
var likeEscaper = strings.NewReplacer(`\`, `\\`, "%", `\%`, "_", `\_`)

func aiApplySearchPattern(query string) string {
	return "%" + likeEscaper.Replace(query) + "%"
}

func (r *Repository) SearchAIApplyRuns(ctx context.Context, profileID string, search AIApplyRunSearch) ([]AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if search.Limit < 1 || search.Limit > 200 {
		return nil, fmt.Errorf("invalid AI Apply search limit")
	}
	where := "r.profile_id = $1"
	args := []any{pid}
	if search.Status != "" {
		args = append(args, search.Status)
		where += fmt.Sprintf(" and r.status = $%d", len(args))
	}
	if search.Origin != "" {
		args = append(args, search.Origin)
		where += fmt.Sprintf(" and r.origin = $%d", len(args))
	}
	if search.BeforeAt != nil {
		id, err := database.ParseUUID(search.BeforeID)
		if err != nil {
			return nil, err
		}
		args = append(args, *search.BeforeAt, id)
		order := "<"
		if search.OldestFirst {
			order = ">"
		}
		where += fmt.Sprintf(" and (r.updated_at, r.id) %s ($%d, $%d)", order, len(args)-1, len(args))
	}
	order := "desc"
	if search.OldestFirst {
		order = "asc"
	}
	needle := strings.ToLower(strings.TrimSpace(search.Query))
	query := ""
	if needle == "" {
		args = append(args, search.Limit)
		query = fmt.Sprintf(`select %s
from jobs.jobtrace_ai_apply_runs r
left join jobs.jobtrace_applications a on a.id = r.application_id
where %s
order by r.updated_at %s, r.id %s limit $%d`,
			aiApplyRunColumns, where, order, order, len(args))
	} else {
		args = append(args, aiApplySearchPattern(needle), search.Limit)
		patternArg, limitArg := fmt.Sprintf("$%d", len(args)-1), fmt.Sprintf("$%d", len(args))
		appText := "lower(coalesce(a.job_title, '') || ' ' || coalesce(a.job_company, ''))"
		runText := "lower(coalesce(r.site_key, '') || ' ' || coalesce(r.ats_provider, '') || ' ' || coalesce(r.reason, ''))"
		matches := "select id, updated_at from app_matches union select id, updated_at from run_matches"
		providerMatches := ""
		if providers := matchingAIProviders(needle); len(providers) > 0 {
			args = append(args, providers)
			providerArg := fmt.Sprintf("$%d", len(args))
			providerMatches = fmt.Sprintf(`,
provider_matches as materialized (
  select r.id, r.updated_at
  from jobs.jobtrace_ai_apply_runs r
  where %s and r.ai_providers && %s::text[]
  order by r.updated_at %s, r.id %s limit %s
)`, where, providerArg, order, order, limitArg)
			matches += " union select id, updated_at from provider_matches"
		}
		query = fmt.Sprintf(`with app_matches as materialized (
  select matched.id, matched.updated_at
  from jobs.jobtrace_applications a
  cross join lateral (
    select r.id, r.updated_at
    from jobs.jobtrace_ai_apply_runs r
    where r.application_id = a.id and %s
    order by r.updated_at %s, r.id %s limit %s
  ) matched
  where a.profile_id = $1 and %s like %s escape E'\\'
  order by matched.updated_at %s, matched.id %s limit %s
),
run_matches as materialized (
  select r.id, r.updated_at
  from jobs.jobtrace_ai_apply_runs r
  where %s and %s like %s escape E'\\'
  order by r.updated_at %s, r.id %s limit %s
)%s,
picked as materialized (
  select id, updated_at from (%s) matches
  order by updated_at %s, id %s limit %s
)
select %s
from picked p
cross join lateral (
  select * from jobs.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join jobs.jobtrace_applications a on a.id = r.application_id
order by p.updated_at %s, p.id %s`,
			where, order, order, limitArg, appText, patternArg, order, order, limitArg,
			where, runText, patternArg, order, order, limitArg, providerMatches,
			matches, order, order, limitArg, aiApplyRunColumns, order, order)
	}
	rows, err := r.db.Pool().Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return scanAIApplyRuns(rows)
}

func getAIApplyRunTx(ctx context.Context, tx pgx.Tx, pid, rid pgtype.UUID) (*AIApplyRun, error) {
	run, err := scanAIApplyRun(tx.QueryRow(ctx, selectRunByID, pid, rid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func (r *Repository) GetAIApplyRun(ctx context.Context, profileID, id string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	run, err := scanAIApplyRun(r.db.Pool().QueryRow(ctx, selectRunByID, pid, rid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

const selectOpenRunByApplication = `select ` + aiApplyRunColumns + `
from jobs.jobtrace_ai_apply_runs r
left join jobs.jobtrace_applications a on a.id = r.application_id
where r.profile_id = $1 and r.application_id = $2 and r.status in ('queued', 'running', 'needs_user')`

func getOpenAIApplyRunForApplicationTx(ctx context.Context, tx pgx.Tx, pid, appID pgtype.UUID) (*AIApplyRun, error) {
	run, err := scanAIApplyRun(tx.QueryRow(ctx, selectOpenRunByApplication, pid, appID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func (r *Repository) GetOpenAIApplyRunForApplication(ctx context.Context, profileID, applicationID string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	appID, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	run, err := scanAIApplyRun(r.db.Pool().QueryRow(ctx, selectOpenRunByApplication, pid, appID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func (r *Repository) CountAIApplyRuns(ctx context.Context, profileID string) (map[string]int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select status, count(*)::int from jobs.jobtrace_ai_apply_runs
where profile_id = $1
group by status`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var status string
		var n int
		if err := rows.Scan(&status, &n); err != nil {
			return nil, err
		}
		out[status] = n
	}
	return out, rows.Err()
}

func (r *Repository) MarkResumeSnapshotUploaded(ctx context.Context, profileID, runID, runnerID, digest string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
   set resume_snapshot = resume_snapshot || jsonb_build_object('uploadedAt', now()), updated_at = now()
 where profile_id = $1 and id = $2 and runner_id = $3
   and status = 'running' and lease_expires_at > now()
   and resume_snapshot->>'sha256' = $4`, pid, rid, clampLen(runnerID, 100), digest)
	if err != nil {
		return false, fmt.Errorf("record résumé snapshot: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}
