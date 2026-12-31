package notify

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/jobcontract/httpport"
	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/telemetry"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobmail"
)

const (
	workerPollInterval = 30 * time.Second
	workerBatchLimit   = 50
	workerLease        = 2 * time.Minute
	maxAttempts        = 12
)

type Sender interface {
	SendFrom(context.Context, sharedmail.SendParams) (*sharedmail.SendResult, error)
}

type delivery struct {
	ID                int64
	ToAddress         string
	Subject           string
	Body              string
	Attempts          int
	LeaseToken        string
	Workspace         string
	Event             string
	ProfileID         string
	OrganizationID    string
	EmployerMessageID int64
}

type deliveryDisposition int

const (
	deliverNow deliveryDisposition = iota
	deferDelivery
	suppressDelivery
)

type deliveryStore interface {
	Claim(context.Context, time.Time) (*delivery, error)
	Reevaluate(context.Context, delivery, time.Time) (deliveryDisposition, time.Time, error)
	Defer(context.Context, delivery, time.Time) (bool, error)
	Suppress(context.Context, delivery) (bool, error)
	MarkDelivered(context.Context, delivery, string) (bool, error)
	Reschedule(context.Context, delivery, time.Time, string) (bool, bool, error)
}

type Worker struct {
	store  deliveryStore
	sender Sender
}

func NewWorker(pool *pgxpool.Pool, sender Sender, profiles jobcontract.ProfileLookupPort) *Worker {
	if pool == nil || sender == nil {
		return nil
	}
	return &Worker{
		store:  &postgresStore{pool: pool, profiles: profiles},
		sender: sender,
	}
}

// Run delivers the outbox until ctx is canceled, skipping passes while enabled
// is off.
func (w *Worker) Run(ctx context.Context, enabled access.Switch) {
	if w == nil || w.store == nil || w.sender == nil {
		return
	}
	telemetry.Event(ctx, "worker.notification_email.lifecycle", "state", "started")
	slog.InfoContext(ctx, "notificationemail: worker started")
	if enabled.On(ctx) {
		w.runPass(ctx)
	}
	ticker := time.NewTicker(workerPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			telemetry.Event(ctx, "worker.notification_email.lifecycle", "state", "stopped")
			slog.InfoContext(ctx, "notificationemail: worker stopped")
			return
		case <-ticker.C:
			if enabled.On(ctx) {
				w.runPass(ctx)
			}
		}
	}
}

func (w *Worker) runPass(ctx context.Context) {
	runDeliveryPass(ctx, w.store, w.sender, time.Now)
}

func runDeliveryPass(
	ctx context.Context,
	store deliveryStore,
	sender Sender,
	now func() time.Time,
) {
	for i := 0; i < workerBatchLimit; i++ {
		item, err := store.Claim(ctx, now().UTC())
		if err != nil {
			telemetry.Failure(ctx, "notification.email.delivery", err, "stage", "claim")
			return
		}
		if item == nil {
			return
		}
		disposition, deferredUntil, err := store.Reevaluate(ctx, *item, now().UTC())
		if err != nil {
			nextAttempt := now().UTC().Add(retryDelay(item.Attempts))
			if isTransientReevaluateError(err) {
				ok, deferErr := store.Defer(ctx, *item, nextAttempt)
				outcome := "deferred"
				if deferErr != nil || !ok {
					outcome = "defer_failed"
				}
				telemetry.Failure(
					ctx, "notification.email.delivery", err,
					"stage", "preference_recheck",
					"reason", "transient_dependency",
					"outcome", outcome,
					"outboxId", item.ID,
				)
				continue
			}
			_, deadLettered, retryErr := store.Reschedule(
				ctx, *item, nextAttempt, truncateError(err.Error()),
			)
			outcome := "retry_scheduled"
			if retryErr != nil {
				outcome = "retry_schedule_failed"
			} else if deadLettered {
				outcome = "dead_lettered"
			}
			telemetry.Failure(
				ctx, "notification.email.delivery", err,
				"stage", "preference_recheck",
				"outcome", outcome,
				"outboxId", item.ID,
			)
			continue
		}
		switch disposition {
		case suppressDelivery:
			ok, suppressErr := store.Suppress(ctx, *item)
			if suppressErr != nil || !ok {
				telemetry.Failure(
					ctx, "notification.email.delivery", suppressErr,
					"stage", "suppression_mark",
					"outboxId", item.ID,
				)
				continue
			}
			telemetry.Event(
				ctx, "notification.email.delivery",
				"outcome", "suppressed",
				"workspace", item.Workspace,
				"notificationEvent", item.Event,
			)
			continue
		case deferDelivery:
			ok, deferErr := store.Defer(ctx, *item, deferredUntil)
			if deferErr != nil || !ok {
				telemetry.Failure(
					ctx, "notification.email.delivery", deferErr,
					"stage", "quiet_hours_defer",
					"outboxId", item.ID,
				)
				continue
			}
			telemetry.Event(
				ctx, "notification.email.delivery",
				"outcome", "deferred",
				"reason", "quiet_hours",
				"workspace", item.Workspace,
				"notificationEvent", item.Event,
			)
			continue
		}
		result, err := sender.SendFrom(ctx, sharedmail.SendParams{
			To:             item.ToAddress,
			Subject:        item.Subject,
			Hero:           jobmail.NotificationHero(item.Event),
			Label:          "Career update",
			Text:           WithLinks(item.Body, appBaseURL(sender), item.Workspace, item.Event),
			IdempotencyKey: fmt.Sprintf("linear-job-notification-email-%d", item.ID),
		})
		if err == nil {
			providerID := ""
			if result != nil {
				providerID = result.ProviderID
			}
			ok, markErr := store.MarkDelivered(ctx, *item, providerID)
			if markErr != nil || !ok {
				telemetry.Failure(
					ctx, "notification.email.delivery", markErr,
					"stage", "delivery_mark",
					"outboxId", item.ID,
				)
				continue
			}
			telemetry.Event(
				ctx, "notification.email.delivery",
				"outcome", "success",
				"workspace", item.Workspace,
				"notificationEvent", item.Event,
				"attempt", item.Attempts,
			)
			continue
		}

		nextAttempt := now().UTC().Add(retryDelay(item.Attempts))
		ok, deadLettered, retryErr := store.Reschedule(
			ctx, *item, nextAttempt, truncateError(err.Error()),
		)
		if retryErr != nil || !ok {
			telemetry.Failure(
				ctx, "notification.email.delivery", retryErr,
				"stage", "retry_schedule",
				"outboxId", item.ID,
			)
			continue
		}
		outcome := "retry_scheduled"
		if deadLettered {
			outcome = "dead_lettered"
		}
		telemetry.Failure(
			ctx, "notification.email.delivery", err,
			"outcome", outcome,
			"workspace", item.Workspace,
			"notificationEvent", item.Event,
			"attempt", item.Attempts,
		)
	}
}

type postgresStore struct {
	pool     *pgxpool.Pool
	profiles jobcontract.ProfileLookupPort
}

func (s *postgresStore) Claim(ctx context.Context, now time.Time) (*delivery, error) {
	leaseToken, err := database.NewSessionToken()
	if err != nil {
		return nil, err
	}
	var item delivery
	err = s.pool.QueryRow(ctx, `
		with due as (
		  select id
		  from jobs.notification_email_outbox
		  where delivered_at is null
		    and dead_lettered_at is null
		    and suppressed_at is null
		    and next_attempt_at <= $1
		    and (lease_expires_at is null or lease_expires_at <= $1)
		  order by next_attempt_at, id
		  for update skip locked
		  limit 1
		)
		update jobs.notification_email_outbox outbox
		set attempts=outbox.attempts+1,
		  lease_token=$2,
		  lease_expires_at=$3,
		  updated_at=$1
		from due
		where outbox.id=due.id
		returning outbox.id, outbox.to_address, outbox.subject, outbox.body_text,
		  outbox.attempts, outbox.lease_token, outbox.workspace, outbox.event,
		  outbox.profile_id::text, coalesce(outbox.organization_id::text, ''),
		  coalesce(outbox.employer_message_id, 0)`,
		now, leaseToken, now.Add(workerLease),
	).Scan(
		&item.ID, &item.ToAddress, &item.Subject, &item.Body,
		&item.Attempts, &item.LeaseToken, &item.Workspace, &item.Event,
		&item.ProfileID, &item.OrganizationID, &item.EmployerMessageID,
	)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

type transientReevaluateError struct {
	err error
}

func (e transientReevaluateError) Error() string { return e.err.Error() }
func (e transientReevaluateError) Unwrap() error { return e.err }

func isTransientReevaluateError(err error) bool {
	var te transientReevaluateError
	return errors.As(err, &te)
}

func wrapTransientCoreError(err error) error {
	if err == nil {
		return nil
	}
	var se *httpport.StatusError
	if errors.As(err, &se) && se.Status >= 400 && se.Status < 500 &&
		se.Status != http.StatusRequestTimeout && se.Status != http.StatusTooManyRequests {
		return err
	}
	return transientReevaluateError{err: err}
}

func wrapTransientDBError(err error) error {
	if err == nil {
		return nil
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && len(pgErr.Code) >= 2 {
		switch pgErr.Code[:2] {
		case "22", "23", "42":
			return err
		}
	}
	return transientReevaluateError{err: err}
}

func (s *postgresStore) Reevaluate(
	ctx context.Context,
	item delivery,
	now time.Time,
) (deliveryDisposition, time.Time, error) {
	if s.profiles == nil {
		return suppressDelivery, time.Time{}, fmt.Errorf("profile lookup is required")
	}
	profile, err := s.profiles.ProfileSummaryByID(ctx, item.ProfileID)
	if err != nil {
		return suppressDelivery, time.Time{}, wrapTransientCoreError(err)
	}
	if profile == nil || profile.IsAnonymous || profile.AccountStatus == "suspended" ||
		profile.EmailVerifiedAt == nil || profile.EmailVerifiedAt.IsZero() {
		return suppressDelivery, time.Time{}, nil
	}
	targetEmail := strings.ToLower(strings.TrimSpace(item.ToAddress))
	profileEmail := strings.ToLower(strings.TrimSpace(profile.Email))
	if profileEmail == "" || profileEmail != targetEmail {
		return suppressDelivery, time.Time{}, nil
	}
	if item.Workspace == string(WorkspaceEmployer) {
		var member bool
		err = s.pool.QueryRow(ctx, `
			select exists (
			  select 1
			  from jobs.employer_memberships membership
			  where membership.organization_id=$1::uuid
			    and membership.profile_id=$2::uuid
			    and membership.status='active'
			)`,
			item.OrganizationID, item.ProfileID,
		).Scan(&member)
		if err != nil {
			return suppressDelivery, time.Time{}, wrapTransientDBError(err)
		}
		if !member {
			return suppressDelivery, time.Time{}, nil
		}
	}
	params := Params{
		ProfileID:      item.ProfileID,
		OrganizationID: item.OrganizationID,
		Workspace:      Workspace(item.Workspace),
		Event:          item.Event,
	}
	preference, err := resolveDeliveryPreference(ctx, s.pool, params)
	if err != nil {
		return suppressDelivery, time.Time{}, wrapTransientDBError(err)
	}
	if !preference.Enabled || preference.Cadence == "off" {
		return suppressDelivery, time.Time{}, nil
	}
	next, err := scheduledAt(
		now, "immediate", preference.Timezone,
		preference.QuietHoursStart, preference.QuietHoursEnd,
	)
	if err != nil {
		return suppressDelivery, time.Time{}, err
	}
	if next.After(now.Add(time.Second)) {
		return deferDelivery, next, nil
	}
	return deliverNow, time.Time{}, nil
}

func (s *postgresStore) Defer(
	ctx context.Context,
	item delivery,
	nextAttempt time.Time,
) (bool, error) {
	tag, err := s.pool.Exec(ctx, `
		update jobs.notification_email_outbox
		set attempts=greatest(attempts-1, 0),
		  next_attempt_at=$3,
		  lease_token='',
		  lease_expires_at=null,
		  updated_at=now()
		where id=$1 and lease_token=$2
		  and delivered_at is null
		  and dead_lettered_at is null
		  and suppressed_at is null`,
		item.ID, item.LeaseToken, nextAttempt.UTC(),
	)
	return tag.RowsAffected() == 1, err
}

func (s *postgresStore) Suppress(
	ctx context.Context,
	item delivery,
) (bool, error) {
	var updated bool
	err := s.pool.QueryRow(ctx, `
		with changed as (
		  update jobs.notification_email_outbox
		  set suppressed_at=now(),
		    lease_token='',
		    lease_expires_at=null,
		    updated_at=now()
		  where id=$1 and lease_token=$2
		    and delivered_at is null
		    and dead_lettered_at is null
		    and suppressed_at is null
		  returning employer_message_id
		),
		message_update as (
		  update jobs.employer_messages message
		  set delivery_status=$3
		  from changed
		  where message.id=changed.employer_message_id
		  returning message.id
		)
		select exists(select 1 from changed)`,
		item.ID, item.LeaseToken, suppressedEmployerMessageStatus,
	).Scan(&updated)
	return updated, err
}

func (s *postgresStore) MarkDelivered(
	ctx context.Context,
	item delivery,
	providerID string,
) (bool, error) {
	var updated bool
	err := s.pool.QueryRow(ctx, `
		with changed as (
		  update jobs.notification_email_outbox
		  set delivered_at=now(),
		    provider_id=$3,
		    lease_token='',
		    lease_expires_at=null,
		    last_error='',
		    updated_at=now()
		  where id=$1 and lease_token=$2
		    and delivered_at is null
		    and dead_lettered_at is null
		    and suppressed_at is null
		  returning employer_message_id
		),
		message_update as (
		  update jobs.employer_messages message
		  set delivery_status='sent', provider_id=$3
		  from changed
		  where message.id=changed.employer_message_id
		  returning message.id
		)
		select exists(select 1 from changed)`,
		item.ID, item.LeaseToken, strings.TrimSpace(providerID),
	).Scan(&updated)
	return updated, err
}

func (s *postgresStore) Reschedule(
	ctx context.Context,
	item delivery,
	nextAttempt time.Time,
	deliveryError string,
) (bool, bool, error) {
	deadLettered := item.Attempts >= maxAttempts
	var updated bool
	err := s.pool.QueryRow(ctx, `
		with changed as (
		  update jobs.notification_email_outbox
		  set next_attempt_at=case when $4 then next_attempt_at else $3 end,
		    dead_lettered_at=case when $4 then now() else null end,
		    lease_token='',
		    lease_expires_at=null,
		    last_error=$5,
		    updated_at=now()
		  where id=$1 and lease_token=$2
		    and delivered_at is null
		    and dead_lettered_at is null
		    and suppressed_at is null
		  returning employer_message_id
		),
		message_update as (
		  update jobs.employer_messages message
		  set delivery_status=case when $4 then 'failed' else 'queued' end
		  from changed
		  where message.id=changed.employer_message_id
		  returning message.id
		)
		select exists(select 1 from changed)`,
		item.ID, item.LeaseToken, nextAttempt.UTC(), deadLettered, deliveryError,
	).Scan(&updated)
	return updated, deadLettered, err
}

func retryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	shift := attempt - 1
	if shift > 8 {
		shift = 8
	}
	delay := time.Minute * time.Duration(1<<shift)
	if delay > 6*time.Hour {
		return 6 * time.Hour
	}
	return delay
}

func truncateError(value string) string {
	value = strings.TrimSpace(value)
	if utf8.RuneCountInString(value) <= 2_000 {
		return value
	}
	return string([]rune(value)[:2_000])
}

const suppressedEmployerMessageStatus = "received"

var _ deliveryStore = (*postgresStore)(nil)
