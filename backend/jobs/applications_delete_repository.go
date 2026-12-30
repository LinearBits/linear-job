package jobs

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

func (r *Repository) DeleteApplication(ctx context.Context, id, profileID string) (bool, error) {
	return r.deleteApplicationIf(ctx, id, profileID, nil)
}

// UndoExtensionCapture deletes a job Job Companion added within the window, while
// nothing has been done with it. The row is locked first, so a note or a stage
// written meanwhile keeps the job (errCaptureInUse).
func (r *Repository) UndoExtensionCapture(ctx context.Context, id, profileID string, window time.Duration) (bool, error) {
	return r.deleteApplicationIf(ctx, id, profileID, func(tx pgx.Tx, uid, pid pgtype.UUID) error {
		var untouched bool
		err := tx.QueryRow(ctx, `
			select a.status = 'saved' and btrim(a.notes) = '' and a.created_at > now() - $3::float8 * interval '1 second'
				and a.next_follow_up_at is null and a.snoozed_until is null and a.next_action = '' and a.archived_at is null
				and a.priority = 'medium' and cardinality(a.tags) = 0
				and exists (
					select 1 from jobs.jobtrace_application_events e
					where e.application_id = a.id and e.extension_token_id is not null and e.from_status = ''
				)
			from jobs.jobtrace_applications a
			where a.id = $1 and a.profile_id = $2
		`, uid, pid, window.Seconds()).Scan(&untouched)
		if err == nil && !untouched {
			return errCaptureInUse
		}
		return err
	})
}

func (r *Repository) deleteApplicationIf(ctx context.Context, id, profileID string, check func(tx pgx.Tx, uid, pid pgtype.UUID) error) (bool, error) {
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
		`select id from jobs.jobtrace_ai_apply_runs where application_id=$1 and profile_id=$2 for update nowait`,
		`select id from jobs.jobtrace_email_apply_operations where application_id=$1 and profile_id=$2 for update nowait`,
	} {
		if _, err := tx.Exec(ctx, query, uid, pid); err != nil {
			return false, applicationDeleteError(err)
		}
	}
	var found string
	if err := tx.QueryRow(ctx, `select id::text from jobs.jobtrace_applications where id=$1 and profile_id=$2 for update nowait`, uid, pid).Scan(&found); err != nil {
		if database.IsNoRows(err) {
			return false, nil
		}
		return false, applicationDeleteError(err)
	}
	var active bool
	if err := tx.QueryRow(ctx, `select
		exists(select 1 from jobs.jobtrace_ai_apply_runs where application_id=$1 and status in ('queued','running','needs_user'))
		or exists(select 1 from jobs.jobtrace_email_apply_operations where application_id=$1 and completed_at is null)`, uid).Scan(&active); err != nil {
		return false, err
	}
	if active {
		return false, errApplicationDeliveryActive
	}
	if check != nil {
		if err := check(tx, uid, pid); err != nil {
			return false, err
		}
	}
	// The application foreign key clears application_id on deletion, so remove
	// the run alerts while the owner and application are still linked.
	if _, err := tx.Exec(ctx, `delete from jobs.jobtrace_notifications
		where profile_id=$1 and application_id=$2 and kind='ai_apply'`, pid, uid); err != nil {
		return false, err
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
