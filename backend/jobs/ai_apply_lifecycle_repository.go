package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const aiApplyPossibleSubmitSQL = `(
  coalesce((select max(n) from jsonb_array_elements(r.steps) with ordinality as event(value, n)
    where value->>'step' in ('submit', 'confirm')), 0)
  > coalesce((select max(n) from jsonb_array_elements(r.steps) with ordinality as event(value, n)
    where value->>'step' = 'retry'), 0)
)`

// aiApplyLeaseAttemptsSQL is how many claims a run gets before a lapsed lease
// or a browser restart fails it instead of queueing it again.
const aiApplyLeaseAttemptsSQL = `3`

// releaseExpiredRunsUpdateSQL releases running runs whose lease lapsed; the
// per-profile release and the all-profile sweep add their own scope.
const releaseExpiredRunsUpdateSQL = `
update jobs.jobtrace_ai_apply_runs r
set status = case when ` + aiApplyPossibleSubmitSQL + `
      then 'needs_user' when r.attempts >= ` + aiApplyLeaseAttemptsSQL + ` then 'failed' else 'queued' end,
    reason = case when ` + aiApplyPossibleSubmitSQL + `
      then 'uncertain-submit' when r.attempts >= ` + aiApplyLeaseAttemptsSQL + ` then 'timeout' else r.reason end,
    finished_at = case when r.attempts >= ` + aiApplyLeaseAttemptsSQL + ` and not ` + aiApplyPossibleSubmitSQL + `
      then now() else r.finished_at end,
    started_at = case when r.attempts < ` + aiApplyLeaseAttemptsSQL + ` and not ` + aiApplyPossibleSubmitSQL + `
      then null else r.started_at end,
    queued_at = case when r.attempts < ` + aiApplyLeaseAttemptsSQL + ` and not ` + aiApplyPossibleSubmitSQL + `
      then now() else r.queued_at end,
    lease_expires_at = null, updated_at = now()
where r.status = 'running' and r.lease_expires_at < now()`

const releaseExpiredRunsSQL = releaseExpiredRunsUpdateSQL + ` and r.profile_id = $1`

// ReleaseExpiredAIApplyRuns requeues stale work, but hands a possible submit
// to the candidate so an uncertain employer submission is never retried blindly.
func (r *Repository) ReleaseExpiredAIApplyRuns(ctx context.Context, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, releaseExpiredRunsSQL, pid)
	return err
}

// ClaimAIApplyRun leases the oldest queued run with no pacing; see
// ClaimPacedAIApplyRun.
func (r *Repository) ClaimAIApplyRun(ctx context.Context, profileID, runnerID string, lease time.Duration, maxRunning int) (*AIApplyRun, error) {
	run, _, err := r.ClaimPacedAIApplyRun(ctx, profileID, runnerID, lease, maxRunning, nil)
	return run, err
}

// AppendAIApplyStep logs a step and extends a live lease. A nil run means
// the runner can no longer renew it.
func (r *Repository) AppendAIApplyStep(ctx context.Context, profileID, id, runnerID string, step AIApplyStep, lease time.Duration) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	entry, err := json.Marshal([]AIApplyStep{step})
	if err != nil {
		return nil, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set steps = case when jsonb_array_length(steps) >= $4 then (steps - 0) || $3::jsonb else steps || $3::jsonb end,
    ai_providers = array(select distinct value from unnest(ai_providers || coalesce($7::text[], '{}'::text[])) as provider(value)),
    lease_expires_at = now() + make_interval(secs => $5), updated_at = now()
where profile_id = $1 and id = $2 and status = 'running' and runner_id = $6
  and lease_expires_at > now()
  and exists (select 1 from jobs.jobtrace_applications a
    where a.id = jobs.jobtrace_ai_apply_runs.application_id
      and a.profile_id = $1 and a.status = 'saved')`,
		pid, rid, string(entry), aiApplyMaxSteps, lease.Seconds(), clampLen(runnerID, 100), step.Providers)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, nil
	}
	return r.GetAIApplyRun(ctx, profileID, id)
}

// aiApplyEndsAfterSubmitSQL: a failure or cancel ($3) of a run that may have
// submitted waits for the candidate as needs_user/uncertain-submit. A run the
// candidate already holds as needs_user can still be canceled; its steps keep
// refusing a fresh queue (aiApplyApplicationPossibleSubmitSQL).
const aiApplyEndsAfterSubmitSQL = `$3 in ('failed', 'canceled') and r.status <> 'needs_user' and ` + aiApplyPossibleSubmitSQL

// FinishAIApplyRun moves a run whose status is one of from to a final (or
// needs_user) status; a non-empty runnerID also requires a live running lease.
// A nil result means the run was not in an allowed state.
func (r *Repository) FinishAIApplyRun(ctx context.Context, profileID, id, status, reason, confirmation string, creditCharged bool, from []string, runnerID string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	finished, err := finishAIApplyRun(ctx, r.db.Pool(), pid, rid, status, reason, confirmation, creditCharged, from, runnerID)
	if err != nil || !finished {
		return nil, err
	}
	return r.GetAIApplyRun(ctx, profileID, id)
}

func finishAIApplyRun(ctx context.Context, db postgres.DBTX, pid, rid pgtype.UUID, status, reason, confirmation string, creditCharged bool, from []string, runnerID string) (bool, error) {
	tag, err := db.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
set status = case when `+aiApplyEndsAfterSubmitSQL+` then 'needs_user' else $3 end,
    reason = case when `+aiApplyEndsAfterSubmitSQL+` then 'uncertain-submit' else $4 end,
    confirmation = case when $5 <> '' then $5 else r.confirmation end,
    credit_charged = r.credit_charged or $6,
    lease_expires_at = null,
    finished_at = case
      when `+aiApplyEndsAfterSubmitSQL+` then r.finished_at
      when $3 in ('submitted', 'failed', 'canceled') then now()
      else r.finished_at end,
    updated_at = now()
where r.profile_id = $1 and r.id = $2 and r.status = any($7::text[])
  and ($8::text = '' or (r.runner_id = $8 and r.status = 'running' and r.lease_expires_at > now()))`,
		pid, rid, status, clampLen(reason, 500), clampLen(confirmation, 500), creditCharged, from, clampLen(runnerID, 100))
	return tag.RowsAffected() > 0, err
}

// SubmitRunnerAIApplyRun updates the application and its leased run together
// and spends the credit the run reserved in the same transaction (the rule is
// aiApplySentDuringRunTx's): a committed submit is paid exactly once, and a
// failed charge cannot leave the employer holding a free application. A
// canceled or expired run cannot mark an application applied.
// The returned run's CreditCharged reports whether the credit was spent.
func (r *Repository) SubmitRunnerAIApplyRun(ctx context.Context, profileID, id, runnerID, confirmation string) (*AIApplyRun, bool, error) {
	return r.submitRunnerAIApplyRun(ctx, profileID, id, runnerID, confirmation, submitLiveRunSQL)
}

// SubmitLateRunnerAIApplyRun records a submission the run's own runner
// reports after its lease lapsed, as long as nobody else took the run over and
// the candidate has not settled it: it is still running, was released to the
// queue or to needs_user/uncertain-submit, or timed out. The charge is the
// same once-per-run charge as SubmitRunnerAIApplyRun, and the application's
// other open runs are canceled as they are on any submit.
func (r *Repository) SubmitLateRunnerAIApplyRun(ctx context.Context, profileID, id, runnerID, confirmation string) (*AIApplyRun, bool, error) {
	return r.submitRunnerAIApplyRun(ctx, profileID, id, runnerID, confirmation, submitLateRunSQL)
}

const submitLiveRunSQL = `
select application_id::text, created_at from jobs.jobtrace_ai_apply_runs
where id = $1 and profile_id = $2 and status = 'running'
  and runner_id = $3 and lease_expires_at > now()
for update`

const submitLateRunSQL = `
select application_id::text, created_at from jobs.jobtrace_ai_apply_runs
where id = $1 and profile_id = $2 and channel = 'browser' and runner_id = $3 and runner_id <> ''
  and ((status = 'running' and lease_expires_at <= now()) or status = 'queued'
    or (status = 'needs_user' and reason = 'uncertain-submit') or (status = 'failed' and reason = 'timeout'))
for update`

func (r *Repository) submitRunnerAIApplyRun(ctx context.Context, profileID, id, runnerID, confirmation, lockSQL string) (*AIApplyRun, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, false, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer database.RollbackTx(ctx, tx)
	var applicationID string
	var runCreatedAt time.Time
	err = tx.QueryRow(ctx, lockSQL, rid, pid, clampLen(runnerID, 100)).Scan(&applicationID, &runCreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	sentDuringRun, err := aiApplySentDuringRunTx(ctx, tx, pid, applicationID, runCreatedAt)
	if err != nil {
		return nil, false, err
	}
	tag, err := tx.Exec(ctx, `
update jobs.jobtrace_applications
set status = 'applied', apply_method = 'ai',
    applied_at = coalesce(applied_at, now()), updated_at = now()
where id = $1::uuid and profile_id = $2 and status = 'saved'`, applicationID, pid)
	if err != nil {
		return nil, false, err
	}
	claimed := tag.RowsAffected() == 1
	charged := false
	if claimed || sentDuringRun {
		if charged, err = chargeAIApplyCreditTx(ctx, tx, pid, rid); err != nil {
			return nil, false, err
		}
	}
	tag, err = tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set status = 'submitted', reason = '', confirmation = $3,
    credit_charged = credit_charged or $4, hold_reason = '', hold_until = null,
    lease_expires_at = null, finished_at = now(), updated_at = now()
where id = $1 and profile_id = $2`, rid, pid, clampLen(confirmation, 500), charged)
	if err != nil {
		return nil, false, err
	}
	if tag.RowsAffected() != 1 {
		return nil, false, fmt.Errorf("AI Apply submission lost its locked run")
	}
	// A late submit can land after a newer run for the application was
	// queued; that one must not submit again or keep holding a credit. A run
	// that may itself have submitted stays for its own outcome and charge.
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
set status = 'canceled', reason = 'application already submitted',
    lease_expires_at = null, finished_at = now(), updated_at = now()
where r.profile_id = $1 and r.application_id = $2::uuid and r.id <> $3
  and r.status in ('queued', 'running', 'needs_user') and not `+aiApplyPossibleSubmitSQL, pid, applicationID, rid); err != nil {
		return nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, false, err
	}
	run, err := r.GetAIApplyRun(ctx, profileID, id)
	return run, claimed, err
}

// chargeAIApplyCreditTx spends one application credit for runID inside the
// caller's transaction. The ledger key (profile, 'ai_apply', run) is unique,
// so a run is never charged twice. When the balance is already empty (a
// support deduction or an email apply spent it after the run was reserved)
// it writes a zero-delta credit_debt row instead, which the next monthly
// grant settles, and returns false.
func chargeAIApplyCreditTx(ctx context.Context, tx pgx.Tx, pid, rid pgtype.UUID) (bool, error) {
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_apply_credits (profile_id, balance)
values ($1, 0) on conflict (profile_id) do nothing`, pid); err != nil {
		return false, err
	}
	var balance int
	if err := tx.QueryRow(ctx, `
select balance from jobs.jobtrace_apply_credits where profile_id = $1 for update`, pid).Scan(&balance); err != nil {
		return false, err
	}
	trial, err := tx.Exec(ctx, `
update jobs.jobtrace_credit_ledger set reason = 'ai_apply_trial_used', created_at = now()
where profile_id = $1 and reason = 'ai_apply_trial' and ref_id = $2::uuid::text`, pid, rid)
	if err != nil {
		return false, err
	}
	if trial.RowsAffected() > 0 {
		return true, nil
	}
	var already bool
	if err := tx.QueryRow(ctx, `
select exists(select 1 from jobs.jobtrace_credit_ledger
  where profile_id = $1 and reason in ('ai_apply', 'ai_apply_trial_used') and ref_id = $2::uuid::text)`, pid, rid).Scan(&already); err != nil {
		return false, err
	}
	if already {
		return true, nil
	}
	if balance < 1 {
		_, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
select $1, 0, 'credit_debt', $2::uuid::text
where not exists (select 1 from jobs.jobtrace_credit_ledger
  where profile_id = $1 and reason = 'credit_debt' and ref_id = $2::uuid::text)`, pid, rid)
		return false, err
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_apply_credits set balance = balance - 1, updated_at = now()
where profile_id = $1`, pid); err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1, -1, 'ai_apply', $2::uuid::text)`, pid, rid); err != nil {
		return false, err
	}
	return true, nil
}

// aiApplySentDuringRunTx reports whether the application is still saved or
// was recorded as sent no earlier than the run was created. The charge rule
// for a run that submitted, or may have: it spends its one credit (the ledger
// is keyed by run) whatever stage the candidate or the extension's tracker
// moved the application to meanwhile, unless the application already carried
// an applied date from before this run existed.
func aiApplySentDuringRunTx(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, applicationID string, runCreatedAt time.Time) (bool, error) {
	var during bool
	err := tx.QueryRow(ctx, `
select status = 'saved' or applied_at is null or applied_at >= $3
from jobs.jobtrace_applications where id = $1::uuid and profile_id = $2
for update`, applicationID, pid, runCreatedAt).Scan(&during)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return during, err
}

// aiApplySentApplicationStatuses are the application stages that already say
// the application went out: the extension or the candidate recorded the send
// (or what followed it) while the run waited.
var aiApplySentApplicationStatuses = map[string]bool{
	"applied": true, "interviewing": true, "offer": true, "accepted": true, "rejected": true, "no_response": true,
}

// CompleteAIApplyRun records a candidate-confirmed submission in one
// transaction, so cancellation cannot win between the run and application.
// A saved application becomes applied by AI; one already recorded as sent
// keeps its stage and method, and the run simply finishes as submitted.
// When the run may have pressed Submit it spends the run's credit under
// aiApplySentDuringRunTx's rule, as SubmitRunnerAIApplyRun does.
func (r *Repository) CompleteAIApplyRun(ctx context.Context, profileID, id string) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer database.RollbackTx(ctx, tx)
	var applicationID string
	var possibleSubmit bool
	var runCreatedAt time.Time
	err = tx.QueryRow(ctx, `
select r.application_id::text, `+aiApplyPossibleSubmitSQL+`, r.created_at from jobs.jobtrace_ai_apply_runs r
where r.id = $1 and r.profile_id = $2
  and (r.status = 'needs_user' or (r.status in ('failed', 'canceled')
    and (r.reason = 'uncertain-submit' or `+aiApplyPossibleSubmitSQL+`)))
for update`, rid, pid).Scan(&applicationID, &possibleSubmit, &runCreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var applicationStatus string
	err = tx.QueryRow(ctx, `
select status from jobs.jobtrace_applications
where id = $1::uuid and profile_id = $2
for update`, applicationID, pid).Scan(&applicationStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	sentDuringRun, err := aiApplySentDuringRunTx(ctx, tx, pid, applicationID, runCreatedAt)
	if err != nil {
		return nil, err
	}
	charged := false
	switch {
	case applicationStatus == "saved":
		if _, err := tx.Exec(ctx, `
update jobs.jobtrace_applications
set status = 'applied', apply_method = 'ai',
    applied_at = coalesce(applied_at, now()), updated_at = now()
where id = $1::uuid and profile_id = $2`, applicationID, pid); err != nil {
			return nil, err
		}
	case aiApplySentApplicationStatuses[applicationStatus]:
		// Already recorded as sent: finishing the run must not rewrite its stage.
	default:
		// Withdrawn or awaiting review: the candidate settles it on the application.
		return nil, nil
	}
	if possibleSubmit && sentDuringRun {
		if charged, err = chargeAIApplyCreditTx(ctx, tx, pid, rid); err != nil {
			return nil, err
		}
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set status = 'canceled', reason = 'application already submitted',
    lease_expires_at = null, finished_at = now(), updated_at = now()
where profile_id = $1 and application_id = $2::uuid and id <> $3
  and status in ('queued', 'running', 'needs_user')`, pid, applicationID, rid); err != nil {
		return nil, err
	}
	tag, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set status = 'submitted', reason = 'finished by you', credit_charged = credit_charged or $3,
    lease_expires_at = null, finished_at = now(), updated_at = now()
where id = $1 and profile_id = $2`, rid, pid, charged)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() != 1 {
		return nil, fmt.Errorf("AI Apply completion lost its locked run")
	}
	run, err := scanAIApplyRun(tx.QueryRow(ctx, selectRunByID, pid, rid))
	if err != nil {
		return nil, err
	}
	if err := r.recordManualCompletionAlert(ctx, tx, pid, &run); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &run, nil
}

// SaveAIApplySubmissionProof stores the cryptographic proof receipt and
// confirmation artifacts on a submitted run.
func (r *Repository) SaveAIApplySubmissionProof(ctx context.Context, profileID, runID string, proof AIApplySubmissionProofRecord) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return err
	}
	payload := "{}"
	if len(proof.Payload) > 0 {
		payload = string(proof.Payload)
	}
	capturedAt := proof.CapturedAt
	if capturedAt.IsZero() {
		capturedAt = time.Now().UTC()
	}
	_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set confirmation_url = $3,
    confirmation_snippet = $4,
    proof_hash = $5,
    proof_signature = $6,
    proof_captured_at = $7,
    proof_payload = $8::jsonb,
    updated_at = now()
where profile_id = $1 and id = $2 and status = 'submitted'`,
		pid, rid, clampLen(proof.ConfirmationURL, 500), clampLen(proof.ConfirmationSnippet, 1000),
		clampLen(proof.ProofHash, 128), clampLen(proof.ProofSignature, 128), capturedAt, payload)
	return err
}

// RequeueAIApplyRun puts a failed, canceled, or waiting run back in the queue.
func (r *Repository) RequeueAIApplyRun(ctx context.Context, profileID, id string, confirmedNotSubmitted bool) (*AIApplyRun, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(id)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var applicationID string
	var status, channel string
	var holdsCredit, approvedReview, trial bool
	err = tx.QueryRow(ctx, `select application_id::text, status, channel, `+aiApplyHoldsCreditSQL+`, approved and reason = $3, `+trialReservationSQL+`
from jobs.jobtrace_ai_apply_runs r where profile_id=$1 and id=$2 for update`, pid, rid, aiApplyReviewReason).
		Scan(&applicationID, &status, &channel, &holdsCredit, &approvedReview, &trial)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	// An email run goes back to the email worker only from an approved review.
	if channel != "browser" && (status != aiRunNeedsUser || !approvedReview) ||
		(status != aiRunFailed && status != aiRunCanceled && status != aiRunNeedsUser) {
		return nil, nil
	}
	var applicationStatus string
	err = tx.QueryRow(ctx, `select status from jobs.jobtrace_applications
where id=$1::uuid and profile_id=$2 for no key update`, applicationID, pid).Scan(&applicationStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if applicationStatus != "saved" {
		return nil, nil
	}
	appID, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	var otherPossibleSubmit bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from jobs.jobtrace_ai_apply_runs r
where r.profile_id = $1 and r.application_id = $2 and r.id <> $3 and `+aiApplyUnsettledSubmitSQL+`)`,
		pid, appID, rid).Scan(&otherPossibleSubmit); err != nil {
		return nil, err
	}
	if otherPossibleSubmit && !confirmedNotSubmitted {
		return nil, errAIApplyPossibleSubmit
	}
	// A waiting run still holding its credit keeps it; any other run needs a
	// free one (an expired needs_user run released its own).
	if trial {
		if _, err := r.lockApplyCredits(ctx, tx, pid, applyCreditRequest{}); err != nil {
			return nil, err
		}
		capacity, err := readTrialCapacity(ctx, tx, pid, appID)
		if err != nil {
			return nil, err
		}
		if capacity.AvailableBalance == 0 {
			return nil, errAIApplyQueueCapacity
		}
	} else if !holdsCredit {
		credits, err := r.lockApplyCredits(ctx, tx, pid, applyCreditRequest{})
		if err != nil {
			return nil, err
		}
		if credits.available == 0 {
			return nil, errAIApplyQueueCapacity
		}
	}
	tag, err := tx.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
set status = 'queued', reason = '',
    steps = (case when jsonb_array_length(r.steps) >= $4 then r.steps - 0 else r.steps end)
      || jsonb_build_array(jsonb_build_object('at', now(), 'step', 'retry',
        'detail', 'Candidate requested another attempt')),
    attempts = 0, runner_id = '', started_at = null,
    lease_expires_at = null, finished_at = null,
    queued_at = now(), updated_at = now()
where r.profile_id = $1 and r.id = $2
  and r.status in ('failed', 'canceled', 'needs_user')
  and ($3 or (r.reason <> 'uncertain-submit' and not `+aiApplyPossibleSubmitSQL+`))`,
		pid, rid, confirmedNotSubmitted, aiApplyMaxSteps)
	if err != nil {
		if database.IsUniqueViolation(err) {
			return nil, errAIApplyRunOpen
		}
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, nil
	}
	if otherPossibleSubmit {
		if _, err := tx.Exec(ctx, confirmNotSubmittedSQL, pid, appID, aiApplyMaxSteps); err != nil {
			return nil, err
		}
	}
	if err := clearRunAlerts(ctx, tx, pid, applicationID, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return r.GetAIApplyRun(ctx, profileID, id)
}

func (r *Repository) RecentInboundApplyMail(ctx context.Context, profileID string, since time.Time, limit int) ([]inboundApplyMail, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 50 {
		limit = 10
	}
	// Uses idx_jobtrace_email_messages_profile_received_id (profile_id, received_at DESC, id DESC)
	// directly instead of scanning all threads for the profile.
	rows, err := r.db.Pool().Query(ctx, `
select m.from_address, m.subject, m.body_text, m.body_html, m.received_at, m.sender_verified
from jobs.jobtrace_email_messages m
where m.profile_id = $1
  and m.received_at >= $2
  and m.direction = 'inbound'
order by m.received_at desc, m.id desc
limit $3`, pid, since, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []inboundApplyMail{}
	for rows.Next() {
		var m inboundApplyMail
		if err := rows.Scan(&m.From, &m.Subject, &m.BodyText, &m.BodyHTML, &m.ReceivedAt, &m.SenderVerified); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
