package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// --- Credits ---

const countApplyCreditReservations = `
select count(*)::int from jobs.jobtrace_ai_apply_runs r
where profile_id = $1 and not ` + trialReservationSQL + ` and ` + aiApplyHoldsCreditSQL + `
  and ($2::uuid is null or application_id <> $2::uuid)`

type applyCreditRequest struct {
	initialGrant       int
	convertingEmailFor pgtype.UUID
}

type applyCreditCapacity struct {
	balance, available, queued int
}

func (r *Repository) lockApplyCredits(ctx context.Context, tx pgx.Tx, profileID pgtype.UUID, req applyCreditRequest) (applyCreditCapacity, error) {
	q := r.db.Q.WithTx(tx)
	if err := q.EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{
		Column1: profileID, Balance: database.Int32Clamp(req.initialGrant),
	}); err != nil {
		return applyCreditCapacity{}, err
	}
	balance, err := q.LockJobtraceCreditBalance(ctx, profileID)
	if err != nil {
		return applyCreditCapacity{}, err
	}
	// Count in a new statement after the lock so a waiter sees newly committed holds.
	var held, queued int
	err = tx.QueryRow(ctx, `select
  count(*) filter (where not `+trialReservationSQL+`
    and ($2::uuid is null or not (application_id = $2 and channel = 'email')))::int,
  count(*) filter (where status = 'queued')::int
from jobs.jobtrace_ai_apply_runs r
where profile_id = $1 and `+aiApplyHoldsCreditSQL, profileID, req.convertingEmailFor).Scan(&held, &queued)
	if err != nil {
		return applyCreditCapacity{}, err
	}
	return applyCreditCapacity{balance: int(balance), available: max(0, int(balance)-held), queued: queued}, nil
}

func (r *Repository) readCreditSnapshot(ctx context.Context, profileID string, appID pgtype.UUID, initialGrant int) (creditSnapshot, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return creditSnapshot{}, err
	}
	if err := r.db.Q.EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: database.Int32Clamp(initialGrant)}); err != nil {
		return creditSnapshot{}, err
	}
	tx, err := r.db.Pool().BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return creditSnapshot{}, err
	}
	defer database.RollbackTx(ctx, tx)
	q := r.db.Q.WithTx(tx)
	balance, err := q.GetJobtraceCreditBalance(ctx, pid)
	if err != nil {
		return creditSnapshot{}, err
	}
	out := creditSnapshot{balance: int(balance)}
	if err := tx.QueryRow(ctx, countApplyCreditReservations, pid, appID).Scan(&out.reserved); err != nil {
		return creditSnapshot{}, err
	}
	out.ledger, out.ledgerErr = listCreditLedger(ctx, q, pid)
	return out, nil
}

func (r *Repository) GetCreditBalance(ctx context.Context, profileID string, initialGrant int) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	if err := r.db.Q.EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: database.Int32Clamp(initialGrant)}); err != nil {
		return 0, err
	}
	balance, err := r.db.Q.GetJobtraceCreditBalance(ctx, pid)
	if err != nil {
		return 0, err
	}
	return int(balance), nil
}

// AdjustCredits applies delta (positive to grant, negative to spend) and
// records it in the ledger. ok=false means insufficient balance (delta < 0
// would take the balance negative) and nothing was written. initialGrant
// seeds the balance the first time a profile spends/earns credits. The
// balance update and ledger insert run inside a single transaction so a
// failure between the two never leaves the ledger out of sync with the
// balance.
func (r *Repository) AdjustCredits(ctx context.Context, profileID string, delta int, reason, refID string, initialGrant int) (balance int, ok bool, err error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return 0, false, err
	}
	defer database.RollbackTx(ctx, tx)
	qtx := r.db.Q.WithTx(tx)

	if err := qtx.EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: database.Int32Clamp(initialGrant)}); err != nil {
		return 0, false, err
	}
	newBalance, err := qtx.AdjustJobtraceCreditBalance(ctx, postgres.AdjustJobtraceCreditBalanceParams{
		Delta:     database.Int32Clamp(delta),
		ProfileID: pid,
	})
	if database.IsNoRows(err) {
		bal, gerr := qtx.GetJobtraceCreditBalance(ctx, pid)
		if gerr != nil {
			return 0, false, gerr
		}
		if cerr := tx.Commit(ctx); cerr != nil {
			return 0, false, cerr
		}
		return int(bal), false, nil
	}
	if err != nil {
		return 0, false, err
	}
	if err := qtx.InsertJobtraceCreditLedger(ctx, postgres.InsertJobtraceCreditLedgerParams{
		Column1: pid,
		Delta:   database.Int32Clamp(delta),
		Reason:  reason,
		RefID:   refID,
	}); err != nil {
		return 0, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, false, err
	}
	return int(newBalance), true, nil
}

// GrantMonthlyCredits ensures a profile has received its plan `allotment` of
// recurring credits for one canonical UTC calendar cycle (identified by
// periodRef). It grants
// the SHORTFALL between the allotment and what monthly grants have already added
// this period — so the first grant of a period adds the full allotment, a
// mid-cycle upgrade adds only the difference to the higher allotment, and a
// re-delivered event or a downgrade adds nothing. The grant is ADDITIVE against
// the balance and ignores purchased packs and unspent leftovers entirely
// (packs use a different ledger reason), so buying credits never cannibalizes a
// monthly grant. A row lock on the balance serializes concurrent grants for the
// same profile. Returns granted=false when nothing was owed.
func (r *Repository) GrantMonthlyCredits(ctx context.Context, profileID string, allotment int, periodRef string) (bool, error) {
	if allotment <= 0 || strings.TrimSpace(periodRef) == "" {
		return false, nil
	}
	if allotment > math.MaxInt32 {
		return false, fmt.Errorf("monthly credit allotment exceeds storage limit")
	}
	periodRef, err := canonicalMonthlyCreditPeriodRef(periodRef)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer database.RollbackTx(ctx, tx)
	qtx := r.db.Q.WithTx(tx)

	if err := qtx.EnsureJobtraceCreditBalance(ctx, postgres.EnsureJobtraceCreditBalanceParams{Column1: pid, Balance: 0}); err != nil {
		return false, err
	}
	if _, err := qtx.LockJobtraceCreditBalance(ctx, pid); err != nil {
		return false, err
	}
	granted, err := qtx.SumJobtraceMonthlyGrantForPeriod(ctx, postgres.SumJobtraceMonthlyGrantForPeriodParams{ProfileID: pid, RefID: periodRef})
	if err != nil {
		return false, err
	}
	shortfall := allotment - int(granted)
	if shortfall <= 0 {
		if err := tx.Commit(ctx); err != nil {
			return false, err
		}
		return false, nil
	}
	shortfall32 := int32(shortfall) // #nosec G115 -- allotment is bounded by math.MaxInt32 above.
	if err := qtx.InsertJobtraceCreditLedger(ctx, postgres.InsertJobtraceCreditLedgerParams{
		Column1: pid,
		Delta:   shortfall32,
		Reason:  "monthly_grant",
		RefID:   periodRef,
	}); err != nil {
		return false, err
	}
	if _, err := qtx.AdjustJobtraceCreditBalance(ctx, postgres.AdjustJobtraceCreditBalanceParams{
		Delta:     shortfall32,
		ProfileID: pid,
	}); err != nil {
		return false, err
	}
	if err := settleCreditDebtTx(ctx, tx, pid, periodRef); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// settleCreditDebtTx takes the applications AI Apply sent with no credit
// left (credit_debt rows) out of a fresh grant, as far as the balance goes,
// with one credit_debt_settled row. The caller holds the balance lock.
func settleCreditDebtTx(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, periodRef string) error {
	var open, balance int
	if err := tx.QueryRow(ctx, `
select coalesce(sum(case when reason = 'credit_debt' then 1 else delta end), 0)::int,
       (select balance from jobs.jobtrace_apply_credits where profile_id = $1)
  from jobs.jobtrace_credit_ledger
 where profile_id = $1
   and ((reason = 'credit_debt' and delta = 0)
     or (reason = 'credit_debt_settled' and ref_id like 'calendar:%'))`, pid).Scan(&open, &balance); err != nil {
		return err
	}
	settle := min(open, balance)
	if settle <= 0 {
		return nil
	}
	if _, err := tx.Exec(ctx, `
update jobs.jobtrace_apply_credits set balance = balance - $2, updated_at = now()
where profile_id = $1`, pid, settle); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `
insert into jobs.jobtrace_credit_ledger (profile_id, delta, reason, ref_id)
values ($1, $2, 'credit_debt_settled', $3)`, pid, -settle, periodRef)
	return err
}

func canonicalMonthlyCreditPeriodRef(periodRef string) (string, error) {
	periodRef = strings.TrimSpace(periodRef)
	const prefix = "calendar:"
	if !strings.HasPrefix(periodRef, prefix) || len(periodRef) != len(prefix)+len("2006-01") {
		return "", fmt.Errorf("monthly credit period must use calendar:YYYY-MM")
	}
	month, err := time.Parse("2006-01", strings.TrimPrefix(periodRef, prefix))
	if err != nil {
		return "", fmt.Errorf("invalid monthly credit period: %w", err)
	}
	return prefix + month.UTC().Format("2006-01"), nil
}

func (r *Repository) ListCreditLedger(ctx context.Context, profileID string) ([]CreditLedgerEntry, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	return listCreditLedger(ctx, r.db.Q, pid)
}

func listCreditLedger(ctx context.Context, q *postgres.Queries, pid pgtype.UUID) ([]CreditLedgerEntry, error) {
	rows, err := q.ListJobtraceCreditLedger(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]CreditLedgerEntry, len(rows))
	for i, row := range rows {
		out[i] = CreditLedgerEntry{
			ID:        row.ID,
			Delta:     int(row.Delta),
			Reason:    row.Reason,
			RefID:     row.RefID,
			CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
		}
	}
	return out, nil
}

// --- Notifications (inbox) ---

const aiApplyQueueHoldTitle = "AI Apply is waiting"

// Serialize with claims so concurrent retries see the first alert and only
// report a hold while there is still browser work in the queue.
func (r *Repository) NotifyAIApplyQueueHold(ctx context.Context, profileID, body string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('jobs-ai-apply-claim:' || $1::text, 0))`, pid); err != nil {
		return err
	}
	const title = aiApplyQueueHoldTitle
	var needed bool
	err = tx.QueryRow(ctx, `
select exists (select 1 from jobs.jobtrace_ai_apply_runs
               where profile_id = $1 and status = 'queued' and channel = 'browser')
   and not exists (select 1 from jobs.jobtrace_notifications
                   where profile_id = $1 and kind = 'ai_apply' and title = $2 and body = $3
                     and created_at > now() - interval '24 hours')`, pid, title, body).Scan(&needed)
	if err != nil || !needed {
		return err
	}
	if _, err := createJobNotification(ctx, r.db.Q.WithTx(tx), profileID, "ai_apply", title, body, nil, nil); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *Repository) CreateNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) (Notification, error) {
	return createJobNotification(ctx, r.db.Q, profileID, kind, title, body, jobID, applicationID)
}

func (r *Repository) CreateInboundNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) error {
	_, err := r.CreateNotification(ctx, profileID, kind, title, body, jobID, applicationID)
	return err
}

func createJobNotification(ctx context.Context, queries *postgres.Queries, profileID, kind, title, body string, jobID, applicationID *string) (Notification, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return Notification{}, err
	}
	var jid, aid pgtype.UUID
	if jobID != nil {
		if jid, err = database.ParseUUID(*jobID); err != nil {
			return Notification{}, err
		}
	}
	if applicationID != nil {
		if aid, err = database.ParseUUID(*applicationID); err != nil {
			return Notification{}, err
		}
	}
	row, err := queries.InsertJobtraceNotification(ctx, postgres.InsertJobtraceNotificationParams{
		ProfileID:     pid,
		Kind:          kind,
		Title:         title,
		Body:          body,
		JobID:         jid,
		ApplicationID: aid,
	})
	if err != nil {
		telemetry.Failure(
			ctx, "notification.delivery", err,
			"workspace", "candidate",
			"channel", "in_app",
			"eventType", kind,
			"profileId", profileID,
		)
		return Notification{}, err
	}
	telemetry.Event(
		ctx, "notification.delivery",
		"outcome", "success",
		"workspace", "candidate",
		"channel", "in_app",
		"eventType", kind,
		"profileId", profileID,
	)
	return Notification{
		ID:        row.ID,
		Kind:      row.Kind,
		Title:     row.Title,
		Body:      row.Body,
		JobID:     nullableStringOrNil(row.JobID),
		CreatedAt: database.PgTimestamptzTime(row.CreatedAt),
	}, nil
}

func (r *Repository) ListNotifications(ctx context.Context, profileID string, filter NotificationFilter) (NotificationsPage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return NotificationsPage{}, err
	}
	if filter.Limit < 1 || filter.Limit > 100 {
		filter.Limit = 100
	}
	if filter.Offset < 0 {
		filter.Offset = 0
	}
	if filter.Offset > 1<<31-1 {
		filter.Offset = 1<<31 - 1
	}
	rows, err := r.db.Q.ListJobtraceNotifications(ctx, postgres.ListJobtraceNotificationsParams{
		ProfileID: pid, PageLimit: database.Int32Clamp(filter.Limit + 1), PageOffset: database.Int32Clamp(filter.Offset),
		SearchQuery: filter.Search, UpdatesOnly: filter.UpdatesOnly,
	})
	if err != nil {
		return NotificationsPage{}, err
	}
	unread, err := r.db.Q.CountJobtraceUnreadNotifications(ctx, pid)
	if err != nil {
		return NotificationsPage{}, err
	}
	hasMore := len(rows) > filter.Limit
	if hasMore {
		rows = rows[:filter.Limit]
	}
	out := make([]Notification, len(rows))
	for i, row := range rows {
		n := Notification{
			ID:            row.ID,
			Kind:          row.Kind,
			Title:         row.Title,
			Body:          row.Body,
			JobID:         nullableStringOrNil(row.JobID),
			ApplicationID: nullableStringOrNil(row.ApplicationID),
			CreatedAt:     database.PgTimestamptzTime(row.CreatedAt),
		}
		if row.ReadAt.Valid {
			t := row.ReadAt.Time
			n.ReadAt = &t
		}
		out[i] = n
	}
	return NotificationsPage{
		Notifications: out, Unread: int(unread.Unread), UnreadUpdates: int(unread.UnreadUpdates),
		HasMore: hasMore, Limit: filter.Limit, Offset: filter.Offset,
	}, nil
}

func (r *Repository) MarkNotificationRead(ctx context.Context, id int64, profileID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.MarkJobtraceNotificationRead(ctx, postgres.MarkJobtraceNotificationReadParams{ID: id, ProfileID: pid})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) MarkAllNotificationsRead(ctx context.Context, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Q.MarkAllJobtraceNotificationsRead(ctx, pid)
	return err
}

// --- Application kit + assisted submit ---

func (r *Repository) SetApplicationKit(ctx context.Context, id, profileID string, coverLetterID *string, answersSnapshot json.RawMessage) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	var clid pgtype.UUID
	if coverLetterID != nil {
		if clid, err = database.ParseUUID(*coverLetterID); err != nil {
			return false, err
		}
	}
	if len(answersSnapshot) == 0 {
		answersSnapshot = json.RawMessage("{}")
	}
	_, err = r.db.Q.SetJobtraceApplicationKit(ctx, postgres.SetJobtraceApplicationKitParams{
		CoverLetterID:   clid,
		KitReady:        true,
		AnswersSnapshot: answersSnapshot,
		ID:              uid,
		ProfileID:       pid,
	})
	if database.IsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

// SubmitApplication claims a saved application as applied (saved -> applied)
// and, in the same transaction, cancels its open AI Apply runs, as a stage
// move does. A run left queued or waiting would otherwise keep reserving a
// credit for an application that is already out.
func (r *Repository) SubmitApplication(ctx context.Context, id, profileID, applyMethod string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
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
	// Same lock order as UpdateApplication: the runs, then the application.
	if _, err := tx.Exec(ctx, `select id from jobs.jobtrace_ai_apply_runs
where application_id=$1 and profile_id=$2
  and status in ('queued', 'running', 'needs_user') for update`, uid, pid); err != nil {
		return false, err
	}
	_, err = r.db.Q.WithTx(tx).SubmitJobtraceApplication(ctx, postgres.SubmitJobtraceApplicationParams{
		ApplyMethod: applyMethod,
		ID:          uid,
		ProfileID:   pid,
	})
	if database.IsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if _, err := tx.Exec(ctx, `update jobs.jobtrace_ai_apply_runs
set status='canceled', reason=$3, lease_expires_at=null,
  finished_at=now(), updated_at=now()
where application_id=$1 and profile_id=$2
  and status in ('queued', 'running', 'needs_user')`,
		uid, pid, "application submitted ("+applyMethod+")"); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

// CountEmailAppliesInWindow reports how many email applies actually went out
// for a profile within the last windowHours (used by autopilot's per-day cap).
func (r *Repository) CountEmailAppliesInWindow(ctx context.Context, profileID string, windowHours int) (int, error) {
	if windowHours <= 0 || windowHours > math.MaxInt32 {
		return 0, fmt.Errorf("email apply window is out of range")
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.CountJobtraceEmailAppliesInWindow(ctx, postgres.CountJobtraceEmailAppliesInWindowParams{
		ProfileID:   pid,
		WindowHours: int32(windowHours), // #nosec G115 -- validated against math.MaxInt32 above.
	})
	if err != nil {
		return 0, err
	}
	return int(n), nil
}

// RevertApplicationApply rolls an application back from 'applied' to 'saved'
// (scoped to the apply method that claimed it) so a failed charge/send can be
// retried. Returns whether a row was reverted.
func (r *Repository) RevertApplicationApply(ctx context.Context, id, profileID, applyMethod string) (bool, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return false, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.RevertJobtraceApplicationApply(ctx, postgres.RevertJobtraceApplicationApplyParams{
		ID:          uid,
		ProfileID:   pid,
		ApplyMethod: applyMethod,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}
