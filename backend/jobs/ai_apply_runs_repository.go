package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
)

const aiApplyRunColumns = `r.id::text, r.application_id::text, coalesce(a.status, ''), coalesce(r.job_id::text, ''), r.origin, r.channel,
  r.status, r.apply_url, r.ats_provider, r.site_key, r.attempts, r.total_attempts,
  r.reason, r.confirmation, r.confirmation_url, r.confirmation_snippet,
  r.proof_hash, r.proof_signature, r.proof_captured_at, r.proof_payload, r.steps,
  r.credit_charged, coalesce(a.job_title, ''), coalesce(a.job_company, ''), r.lease_expires_at,
  r.queued_at, r.started_at, r.finished_at, r.updated_at, r.runner_id,
  case when r.status = 'queued' then r.hold_reason else '' end,
  case when r.status = 'queued' then r.hold_until end`

func scanAIApplyRun(row pgx.Row) (AIApplyRun, error) {
	var run AIApplyRun
	var steps []byte
	var proofPayload []byte
	err := row.Scan(&run.ID, &run.ApplicationID, &run.ApplicationStatus, &run.JobID, &run.Origin, &run.Channel,
		&run.Status, &run.ApplyURL, &run.ATSProvider, &run.SiteKey, &run.Attempts, &run.TotalAttempts,
		&run.Reason, &run.Confirmation, &run.ConfirmationURL, &run.ConfirmationSnippet,
		&run.ProofHash, &run.ProofSignature, &run.ProofCapturedAt, &proofPayload, &steps,
		&run.CreditCharged, &run.JobTitle, &run.JobCompany, &run.LeaseExpiresAt,
		&run.QueuedAt, &run.StartedAt, &run.FinishedAt, &run.UpdatedAt, &run.runnerID,
		&run.HoldReason, &run.HoldUntil)
	if err != nil {
		return run, err
	}
	if len(proofPayload) > 0 && string(proofPayload) != "{}" {
		run.ProofPayload = json.RawMessage(proofPayload)
	}
	run.Steps = []AIApplyStep{}
	if len(steps) > 0 {
		if err := json.Unmarshal(steps, &run.Steps); err != nil {
			run.Steps = []AIApplyStep{}
		}
	}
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
from linear_job.jobtrace_ai_apply_runs r
left join linear_job.jobtrace_applications a on a.id = r.application_id
where r.profile_id = $1 and r.id = $2`

const insertAIApplyRunSQL = `
insert into linear_job.jobtrace_ai_apply_runs
  (profile_id, application_id, job_id, origin, channel, status, apply_url, ats_provider, site_key, reason, confirmation,
   credit_charged, finished_at)
values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
  case when $6 in ('submitted', 'failed', 'canceled') then now() end)
on conflict (application_id) where status in ('queued', 'running', 'needs_user') do nothing
returning id::text`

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
	var id string
	err = r.db.Pool().QueryRow(ctx, insertAIApplyRunSQL,
		pid, appID, jobID, in.Origin, in.Channel, in.Status, in.ApplyURL, in.ATSProvider, in.SiteKey,
		clampLen(in.Reason, 500), clampLen(in.Confirmation, 500), in.CreditCharged).Scan(&id)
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

// ReserveAIApplyRun atomically enforces queueMax and credit balance under FOR UPDATE.
func (r *Repository) ReserveAIApplyRun(ctx context.Context, in AIApplyRunInput, initialGrant, queueMax int) (AIApplyRun, bool, error) {
	if (in.Channel != "browser" && in.Channel != "email") || in.Status != aiRunQueued || initialGrant < 0 {
		return AIApplyRun{}, false, fmt.Errorf("invalid AI Apply reservation")
	}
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
	if in.Origin == "" {
		in.Origin = "manual"
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var status string
	err = tx.QueryRow(ctx, `select status from linear_job.jobtrace_applications
where id=$1 and profile_id=$2 for no key update`, appID, pid).Scan(&status)
	if errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, errAIApplyApplicationChanged
	}
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if status != "saved" {
		return AIApplyRun{}, false, errAIApplyApplicationChanged
	}
	var existingID string
	err = tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_ai_apply_runs
where application_id=$1 and status in ('queued', 'running', 'needs_user') limit 1`, appID).Scan(&existingID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if existingID != "" {
		if err := tx.Commit(ctx); err != nil {
			return AIApplyRun{}, false, err
		}
		run, err := r.GetAIApplyRun(ctx, in.ProfileID, existingID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if run == nil {
			return AIApplyRun{}, false, fmt.Errorf("existing AI Apply run not found")
		}
		return *run, false, nil
	}
	if err := r.db.Q.WithTx(tx).EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: int32(initialGrant)}); err != nil {
		return AIApplyRun{}, false, err
	}
	var balance int
	if err := tx.QueryRow(ctx, `select balance from linear_job.jobtrace_apply_credits
where profile_id=$1 for update`, pid).Scan(&balance); err != nil {
		return AIApplyRun{}, false, err
	}
	var active, queued int
	if err := tx.QueryRow(ctx, `select count(*)::int, count(*) filter (where status='queued')::int from linear_job.jobtrace_ai_apply_runs where profile_id=$1 and status in ('queued','running','needs_user')`, pid).Scan(&active, &queued); err != nil {
		return AIApplyRun{}, false, err
	}
	if queueMax > 0 && queued >= queueMax {
		return AIApplyRun{}, false, errAIApplyQueueFull
	}
	if balance <= active {
		return AIApplyRun{}, false, errAIApplyQueueCapacity
	}
	var id string
	err = tx.QueryRow(ctx, insertAIApplyRunSQL,
		pid, appID, jobID, in.Origin, in.Channel, in.Status, in.ApplyURL, in.ATSProvider, in.SiteKey,
		clampLen(in.Reason, 500), clampLen(in.Confirmation, 500), in.CreditCharged).Scan(&id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return AIApplyRun{}, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return AIApplyRun{}, false, err
	}
	if id == "" {
		existing, err := r.GetOpenAIApplyRunForApplication(ctx, in.ProfileID, in.ApplicationID)
		if err != nil {
			return AIApplyRun{}, false, err
		}
		if existing == nil {
			return AIApplyRun{}, false, fmt.Errorf("conflicting AI Apply run not found")
		}
		return *existing, false, nil
	}
	run, err := r.GetAIApplyRun(ctx, in.ProfileID, id)
	if err != nil {
		return AIApplyRun{}, false, err
	}
	if run == nil {
		return AIApplyRun{}, false, fmt.Errorf("reserved AI Apply run not found")
	}
	return *run, true, nil
}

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
    r.queued_at as sort_at
  from linear_job.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('needs_user', 'running', 'queued')
  order by case r.status when 'needs_user' then 0 when 'running' then 1 else 2 end,
    r.queued_at desc, r.id desc
  limit $2
), finished as materialized (
  select r.id, coalesce(r.finished_at, r.queued_at) as sort_at
  from linear_job.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('submitted', 'failed', 'canceled')
  order by coalesce(r.finished_at, r.queued_at) desc, r.id desc
  limit greatest($2 - (select count(*) from active), 0)
), picked as (
  select id, priority, sort_at from active
  union all
  select id, 3 as priority, sort_at from finished
)
select `+aiApplyRunColumns+`
from picked p
cross join lateral (
  select * from linear_job.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join linear_job.jobtrace_applications a on a.id = r.application_id
order by p.priority, p.sort_at desc, p.id desc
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
    r.queued_at
  from linear_job.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.status in ('needs_user', 'running', 'queued')
  order by case r.status when 'needs_user' then 0 when 'running' then 1 else 2 end,
    r.queued_at desc, r.id desc
  limit $2
)
select `+aiApplyRunColumns+`
from picked p
cross join lateral (
  select * from linear_job.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join linear_job.jobtrace_applications a on a.id = r.application_id
order by p.priority, p.queued_at desc, p.id desc`, pid, limit)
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
from linear_job.jobtrace_ai_apply_runs r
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
  from linear_job.jobtrace_ai_apply_runs r
  where r.profile_id = $1 and r.updated_at > $2
    and (r.status in ('needs_user', 'running', 'queued')
      or coalesce(r.finished_at, r.queued_at) > $2)
  limit $3
)
select `+aiApplyRunColumns+`
from changed c
cross join lateral (
  select * from linear_job.jobtrace_ai_apply_runs where id = c.id limit 1
) r
left join linear_job.jobtrace_applications a on a.id = r.application_id`, pid, since, limit)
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
select application_id::text, id::text
from linear_job.jobtrace_ai_apply_runs
where profile_id = $1 and status in ('needs_user', 'running', 'queued')`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]AIApplyOpenApplication, 0)
	for rows.Next() {
		var item AIApplyOpenApplication
		if err := rows.Scan(&item.ApplicationID, &item.RunID); err != nil {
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
from linear_job.jobtrace_ai_apply_runs r
left join linear_job.jobtrace_applications a on a.id = r.application_id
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
from linear_job.jobtrace_ai_apply_runs r
left join linear_job.jobtrace_applications a on a.id = r.application_id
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
  from linear_job.jobtrace_ai_apply_runs r
  where %s and r.ai_providers && %s::text[]
  order by r.updated_at %s, r.id %s limit %s
)`, where, providerArg, order, order, limitArg)
			matches += " union select id, updated_at from provider_matches"
		}
		query = fmt.Sprintf(`with app_matches as materialized (
  select matched.id, matched.updated_at
  from linear_job.jobtrace_applications a
  cross join lateral (
    select r.id, r.updated_at
    from linear_job.jobtrace_ai_apply_runs r
    where r.application_id = a.id and %s
    order by r.updated_at %s, r.id %s limit %s
  ) matched
  where a.profile_id = $1 and %s like %s escape E'\\'
  order by matched.updated_at %s, matched.id %s limit %s
),
run_matches as materialized (
  select r.id, r.updated_at
  from linear_job.jobtrace_ai_apply_runs r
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
  select * from linear_job.jobtrace_ai_apply_runs where id = p.id limit 1
) r
left join linear_job.jobtrace_applications a on a.id = r.application_id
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

func (r *Repository) GetOpenAIApplyRunForApplication(ctx context.Context, profileID, applicationID string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	appID, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	run, err := scanAIApplyRun(r.db.Pool().QueryRow(ctx, `select `+aiApplyRunColumns+`
from linear_job.jobtrace_ai_apply_runs r
left join linear_job.jobtrace_applications a on a.id = r.application_id
where r.profile_id = $1 and r.application_id = $2 and r.status in ('queued', 'running', 'needs_user')`, pid, appID))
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
select status, count(*)::int from linear_job.jobtrace_ai_apply_runs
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
