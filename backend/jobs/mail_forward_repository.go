package jobs

import (
	"context"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// enqueueEmailForward queues a personal copy of an inbound message to the
// member's pre-resolved verified account email (replacing the cross-schema DB
// trigger that queried identity.users). Callers resolve verifiedEmail via
// verifiedForwardEmail before opening any transaction so no sync HTTP runs in tx.
func (r *Repository) enqueueEmailForward(ctx context.Context, q postgres.DBTX, messageID int64, profileID, fromAddress, direction, verifiedEmail string) error {
	if direction != "inbound" {
		return nil
	}
	toAddr := strings.ToLower(strings.TrimSpace(verifiedEmail))
	if toAddr == "" || toAddr == strings.ToLower(strings.TrimSpace(fromAddress)) {
		return nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = q.Exec(ctx, `
insert into jobs.jobtrace_email_forward_outbox (message_id, profile_id, to_address, next_attempt_at)
select $1, $2, $3, now() + interval '2 minutes'
where not exists (
  select 1
  from jobs.jobtrace_applicant_profile a
  where lower(trim(a.apply_inbox_address)) = $3
)
on conflict (message_id) do nothing`, messageID, pid, toAddr)
	return err
}

func (r *Repository) verifiedForwardEmail(ctx context.Context, profileID string) (string, error) {
	if r.profileLookup == nil {
		return "", nil
	}
	prof, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil || prof == nil || prof.IsAnonymous || prof.EmailVerifiedAt == nil {
		return "", err
	}
	return strings.ToLower(strings.TrimSpace(prof.Email)), nil
}

const emailForwardLease = 2 * time.Minute

// EmailForward is one leased personal-email delivery. The message body is read
// from the durable inbound row rather than duplicated into the outbox.
type EmailForward = applymail.EmailForward

// GetEmailMessageByProviderID resolves a message already stored by an earlier
// delivery attempt. This keeps a webhook retry from creating an orphan thread.
func (r *Repository) GetEmailMessageByProviderID(ctx context.Context, profileID, providerID string) (*EmailMessage, error) {
	providerID = strings.TrimSpace(providerID)
	if providerID == "" {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetJobtraceEmailMessageByProviderID(ctx, postgres.GetJobtraceEmailMessageByProviderIDParams{
		ProfileID:  pid,
		ProviderID: providerID,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &EmailMessage{
		ID:          row.ID,
		ThreadID:    row.ThreadID,
		Direction:   row.Direction,
		ProviderID:  row.ProviderID,
		FromAddress: row.FromAddress,
		ToAddresses: row.ToAddresses,
		Subject:     row.Subject,
		BodyText:    row.BodyText,
		BodyHTML:    row.BodyHtml,
		Label:       row.Label,
		ReadAt:      pgReadAt(row.ReadAt),
		ReceivedAt:  database.PgTimestamptzTime(row.ReceivedAt),
	}, nil
}

// SettleEmailForward decides the personal copy the inbound-message trigger
// queued (always to the verified account email, held while the message is
// labeled): forward releases it now; otherwise the undelivered copy is
// dropped. The recipient is never chosen here, so no editable field can turn
// the apply inbox into a relay.
func (r *Repository) SettleEmailForward(ctx context.Context, messageID int64, profileID string, forward bool) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	if forward {
		_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_email_forward_outbox
   set next_attempt_at = now(), updated_at = now()
 where message_id = $1 and profile_id = $2 and delivered_at is null and next_attempt_at > now()`, messageID, pid)
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
delete from jobs.jobtrace_email_forward_outbox
 where message_id = $1 and profile_id = $2 and delivered_at is null`, messageID, pid)
	return err
}

// ClaimEmailForward leases the next due delivery across all worker replicas.
func (r *Repository) ClaimEmailForward(ctx context.Context) (*EmailForward, error) {
	token, err := database.NewSessionToken()
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.ClaimJobtraceEmailForward(ctx, postgres.ClaimJobtraceEmailForwardParams{
		LeaseToken: token,
		LeaseExpiresAt: pgtype.Timestamptz{
			Time:  time.Now().UTC().Add(emailForwardLease),
			Valid: true,
		},
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	payload, err := r.db.Q.GetJobtraceEmailForwardPayload(ctx, postgres.GetJobtraceEmailForwardPayloadParams{
		MessageID:  row.MessageID,
		LeaseToken: row.LeaseToken,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &EmailForward{
		MessageID:   payload.MessageID,
		ProfileID:   database.PgUUIDString(payload.ProfileID),
		ToAddress:   payload.ToAddress,
		Attempts:    int(payload.Attempts),
		LeaseToken:  payload.LeaseToken,
		ThreadID:    payload.ThreadID,
		FromAddress: payload.FromAddress,
		Subject:     payload.Subject,
		BodyText:    payload.BodyText,
	}, nil
}

func (r *Repository) MarkEmailForwardDelivered(ctx context.Context, item EmailForward, providerID string) (bool, error) {
	n, err := r.db.Q.MarkJobtraceEmailForwardDelivered(ctx, postgres.MarkJobtraceEmailForwardDeliveredParams{
		ProviderID: strings.TrimSpace(providerID),
		MessageID:  item.MessageID,
		LeaseToken: item.LeaseToken,
	})
	return n > 0, err
}

func (r *Repository) RescheduleEmailForward(ctx context.Context, item EmailForward, next time.Time, deliveryErr string) (bool, error) {
	deliveryErr = clampLen(strings.TrimSpace(deliveryErr), 2000)
	n, err := r.db.Q.RescheduleJobtraceEmailForward(ctx, postgres.RescheduleJobtraceEmailForwardParams{
		NextAttemptAt: pgtype.Timestamptz{Time: next.UTC(), Valid: true},
		LastError:     deliveryErr,
		MessageID:     item.MessageID,
		LeaseToken:    item.LeaseToken,
	})
	return n > 0, err
}
