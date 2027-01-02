package jobs

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func (r *Repository) RecordAIApplyConsent(ctx context.Context, profileID, version, actor string) (*AIApplyConsent, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var row aiApplyConsentRow
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_settings as s (profile_id, consent_at, consent_version, consent_actor)
values ($1, now(), $2, $3)
on conflict (profile_id) do update set
  consent_at = now(), consent_version = excluded.consent_version, consent_actor = excluded.consent_actor, updated_at = now()
returning s.consent_at, s.consent_version, s.consent_actor`, pid, version, actor).Scan(&row.at, &row.version, &row.actor)
	if err != nil {
		return nil, err
	}
	return row.record(), nil
}

// SetAIApplyReviewAnswers records the answers a review hold waits on, while
// runnerID still holds the run's lease.
func (r *Repository) SetAIApplyReviewAnswers(ctx context.Context, profileID, runID, runnerID string, answers []ReviewedAnswer) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	payload, err := json.Marshal(answers)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
   set review_answers = $4::jsonb, updated_at = now()
 where profile_id = $1 and id = $2 and status = 'running' and runner_id = $3 and lease_expires_at > now()`,
		pid, rid, clampLen(runnerID, 100), payload)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// ApproveAIApplyRun stores the candidate's approved answers on a run held for
// review. False when the run is not waiting on that review.
func (r *Repository) ApproveAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	return approveAIApplyRunTx(ctx, r.db.Pool(), pid, rid, answers)
}

func approveAIApplyRunTx(ctx context.Context, db postgres.DBTX, pid, rid pgtype.UUID, answers []ReviewedAnswer) (bool, error) {
	payload, err := json.Marshal(answers)
	if err != nil {
		return false, err
	}
	tag, err := db.Exec(ctx, `
update jobs.jobtrace_ai_apply_runs r
   set approved = true, approved_answers = $3::jsonb,
       steps = (case when jsonb_array_length(r.steps) >= $5 then r.steps - 0 else r.steps end)
         || jsonb_build_array(jsonb_build_object('at', now(), 'step', 'approved',
           'detail', 'Candidate approved ' || jsonb_array_length($3::jsonb) ||
             case when jsonb_array_length($3::jsonb) = 1 then ' answer' else ' answers' end)),
       updated_at = now()
 where r.profile_id = $1 and r.id = $2 and r.status = 'needs_user' and r.reason = $4`,
		pid, rid, payload, aiApplyReviewReason, aiApplyMaxSteps)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// ApproveAndRequeueAIApplyRun stores the candidate's approved answers and
// requeues the run in a single transaction, so a failed requeue never leaves
// an approval persisted without queueing the run.
func (r *Repository) ApproveAndRequeueAIApplyRun(ctx context.Context, profileID, runID string, answers []ReviewedAnswer) (*AIApplyRun, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	approved, err := approveAIApplyRunTx(ctx, tx, pid, rid, answers)
	if err != nil || !approved {
		return nil, false, err
	}
	requeued, err := r.requeueAIApplyRunTx(ctx, tx, pid, rid, runID, false)
	if err != nil || !requeued {
		return nil, true, err
	}
	run, err := getAIApplyRunTx(ctx, tx, pid, rid)
	if err != nil {
		return nil, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, true, err
	}
	return run, true, nil
}

// needsYouRun is one run a needs-you digest names.
type needsYouRun struct {
	ProfileID, RunID, ApplicationID, Reason, LastStep, JobTitle, JobCompany string
}

// ClaimNeedsYouDigests claims, for up to limit accounts whose last digest is
// older than needsYouDigestInterval, every waiting run not yet announced since
// it was last queued. The account's stamp and the runs' marks are written in
// the same statement, so concurrent sweeps never send one twice.
func (r *Repository) ClaimNeedsYouDigests(ctx context.Context, limit int) ([]needsYouRun, error) {
	rows, err := r.db.Pool().Query(ctx, `
with due as (
  select r.profile_id
    from jobs.jobtrace_ai_apply_runs r
    left join jobs.jobtrace_ai_apply_settings s on s.profile_id = r.profile_id
   where r.status = 'needs_user' and r.reason <> 'email-pending'
     and (r.needs_you_alerted_at is null or r.needs_you_alerted_at < r.queued_at)
     and (s.needs_you_digest_at is null or s.needs_you_digest_at <= now() - $2::float8 * interval '1 second')
   group by r.profile_id
   limit $1
),
stamped as (
  insert into jobs.jobtrace_ai_apply_settings as s (profile_id, needs_you_digest_at)
  select profile_id, now() from due
  on conflict (profile_id) do update set needs_you_digest_at = now()
   where s.needs_you_digest_at is null or s.needs_you_digest_at <= now() - $2::float8 * interval '1 second'
  returning s.profile_id
),
marked as (
  update jobs.jobtrace_ai_apply_runs r
     set needs_you_alerted_at = now()
    from stamped
   where r.profile_id = stamped.profile_id and r.status = 'needs_user' and r.reason <> 'email-pending'
     and (r.needs_you_alerted_at is null or r.needs_you_alerted_at < r.queued_at)
  returning r.profile_id, r.id, r.application_id, r.reason, coalesce(r.steps -> -1 ->> 'step', '') as last_step
)
select m.profile_id::text, m.id::text, m.application_id::text, m.reason, m.last_step,
       coalesce(a.job_title, ''), coalesce(a.job_company, '')
  from marked m
  left join jobs.jobtrace_applications a on a.id = m.application_id
 order by m.profile_id, m.id`, limit, needsYouDigestInterval.Seconds())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []needsYouRun
	for rows.Next() {
		var run needsYouRun
		if err := rows.Scan(&run.ProfileID, &run.RunID, &run.ApplicationID, &run.Reason, &run.LastStep, &run.JobTitle, &run.JobCompany); err != nil {
			return nil, err
		}
		out = append(out, run)
	}
	return out, rows.Err()
}

// AppendAIApplyScreenshot lists a stored capture on a run the runner still
// holds, keeping at most aiApplyMaxScreenshots per run.
func (r *Repository) AppendAIApplyScreenshot(ctx context.Context, profileID, runID, runnerID string, shot AIApplyScreenshot) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	payload, err := json.Marshal(aiApplyStoredScreenshot{
		ID: shot.ID, Kind: shot.Kind, ContentType: shot.ContentType, Size: shot.Size, SHA256: shot.SHA256, CapturedAt: shot.CapturedAt,
	})
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
   set proof_screenshots = proof_screenshots || jsonb_build_array($4::jsonb), updated_at = now()
 where profile_id = $1 and id = $2 and runner_id = $3 and status in ('running', 'needs_user', 'submitted')
   and jsonb_array_length(proof_screenshots) < $5`,
		pid, rid, clampLen(runnerID, 100), payload, aiApplyMaxScreenshots)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// AIApplyScreenshot returns one capture listed on the profile's run.
func (r *Repository) AIApplyScreenshot(ctx context.Context, profileID, runID, shotID string) (*AIApplyScreenshot, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return nil, err
	}
	var raw []byte
	err = r.db.Pool().QueryRow(ctx, `
select proof_screenshots from jobs.jobtrace_ai_apply_runs where profile_id = $1 and id = $2`, pid, rid).Scan(&raw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	for _, shot := range aiApplyScreenshotsJSON(runID, raw) {
		if shot.ID == shotID {
			return &shot, nil
		}
	}
	return nil, nil
}
