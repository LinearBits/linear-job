package jobs

import (
	"context"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
)

var _ autopilotRunStore = (*Repository)(nil)

func (r *Repository) StartAutopilotRun(ctx context.Context, profileID string) error {
	_, err := r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_autopilot_runs(
		  profile_id, state, started_at, candidates, queued, last_error, updated_at
		) values ($1::uuid, 'running', now(), 0, 0, '', now())
		on conflict (profile_id) do update
		set state='running', started_at=now(), candidates=0, queued=0,
		  last_error='', updated_at=now()`,
		profileID,
	)
	return err
}

func (r *Repository) UpdateAutopilotRunProgress(ctx context.Context, profileID string, candidates, queued int) error {
	_, err := r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_autopilot_runs(
		  profile_id, state, started_at, candidates, queued, updated_at
		) values ($1::uuid, 'running', now(), $2, $3, now())
		on conflict (profile_id) do update
		set candidates=excluded.candidates, queued=excluded.queued, updated_at=now()`,
		profileID, candidates, queued,
	)
	return err
}

// FinishAutopilotRun records a finished pass; a pause made while it ran stays.
func (r *Repository) FinishAutopilotRun(ctx context.Context, profileID string, runErr error) error {
	state := "idle"
	lastError := ""
	if runErr != nil {
		state = "failed"
		lastError = autopilotFailedMessage
	}
	_, err := r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_autopilot_runs(
		  profile_id, state, last_run_at, runs, last_error, updated_at
		) values ($1::uuid, $2, now(), 1, $3, now())
		on conflict (profile_id) do update
		set state=case when jobtrace_autopilot_runs.state='paused' then 'paused' else excluded.state end,
		  last_run_at=now(), runs=jobtrace_autopilot_runs.runs+1,
		  last_error=excluded.last_error, updated_at=now()`,
		profileID, state, lastError,
	)
	return err
}

func (r *Repository) SetAutopilotRunPaused(ctx context.Context, profileID string, paused bool) error {
	state := "idle"
	if paused {
		state = "paused"
	}
	_, err := r.db.Pool().Exec(ctx, `
		insert into linear_job.jobtrace_autopilot_runs(profile_id, state, updated_at)
		values ($1::uuid, $2, now())
		on conflict (profile_id) do update
		set state=excluded.state, updated_at=now()`,
		profileID, state,
	)
	return err
}

func (r *Repository) GetAutopilotRun(ctx context.Context, profileID string) (AutopilotRun, error) {
	run := AutopilotRun{
		State:       "idle",
		IntervalSec: int(autopilotInterval.Seconds()),
	}
	var startedAt, lastRunAt pgtype.Timestamptz
	err := r.db.Pool().QueryRow(ctx, `
		select
		  case
		    when state='running' and updated_at < now() - interval '1 hour' then 'failed'
		    else state
		  end,
		  started_at, last_run_at, candidates, queued, runs,
		  case
		    when state='running' and updated_at < now() - interval '1 hour'
		      then 'worker interrupted before the run completed'
		    else last_error
		  end
		from linear_job.jobtrace_autopilot_runs
		where profile_id=$1::uuid`,
		profileID,
	).Scan(
		&run.State, &startedAt, &lastRunAt, &run.Candidates,
		&run.Queued, &run.Runs, &run.Error,
	)
	if database.IsNoRows(err) {
		return run, nil
	}
	if err != nil {
		return AutopilotRun{}, err
	}
	if startedAt.Valid {
		value := startedAt.Time
		run.StartedAt = &value
	}
	if lastRunAt.Valid {
		value := lastRunAt.Time
		run.LastRunAt = &value
	}
	return run, nil
}

// CountBoardApplicationsSince counts the profile's applications for board
// jobs created since since: the autopilot daily cap's spend.
func (r *Repository) CountBoardApplicationsSince(ctx context.Context, profileID string, since time.Time) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `
select count(*)::int from linear_job.jobtrace_applications
 where profile_id = $1 and job_id is not null and created_at >= $2`, pid, since).Scan(&n)
	return n, err
}
