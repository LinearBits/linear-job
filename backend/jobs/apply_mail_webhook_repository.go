package jobs

import (
	"context"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/pgtext"
)

func sanitizeOutboundDeliveryReason(reason string) string {
	return clampLen(pgtext.Text(strings.TrimSpace(reason)), 500)
}

// RecordOutboundEmailDeliveryStatus persists Resend delivery telemetry
// (bounced, complained, delayed) on outbound apply-mail messages and
// suppresses future notifications to bounced/complained recipient addresses.
func (r *Repository) RecordOutboundEmailDeliveryStatus(
	ctx context.Context,
	providerEmailID string,
	status string,
	reason string,
	recipients []string,
) error {
	pid := strings.TrimSpace(providerEmailID)
	st := strings.TrimSpace(status)
	if pid == "" || st == "" {
		return nil
	}
	errText := sanitizeOutboundDeliveryReason(reason)
	nowISO := time.Now().UTC().Format(time.RFC3339)
	if _, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_messages
set raw_payload = coalesce(raw_payload, '{}'::jsonb) || jsonb_build_object(
  'deliveryStatus', $2::text,
  'deliveryError', $3::text,
  'deliveryUpdatedAt', $4::text
)
where provider_id = $1::text
  and direction = 'outbound'`, pid, st, errText, nowISO); err != nil {
		return err
	}
	if st != "bounced" && st != "complained" {
		return nil
	}
	lowerRecipients := make([]string, 0, len(recipients))
	for _, addr := range recipients {
		cleaned := strings.ToLower(strings.TrimSpace(addr))
		if cleaned != "" {
			lowerRecipients = append(lowerRecipients, cleaned)
		}
	}
	if _, err := r.db.Pool().Exec(ctx, `
update linear_job.notification_email_outbox
set suppressed_at = coalesce(suppressed_at, now()),
    last_error = case when last_error = '' then $3::text else last_error end,
    updated_at = now()
where delivered_at is null
  and dead_lettered_at is null
  and suppressed_at is null
  and (
    provider_id = $1::text
    or (coalesce(array_length($2::text[], 1), 0) > 0 and lower(btrim(to_address)) = any($2::text[]))
  )`, pid, lowerRecipients, errText); err != nil {
		return err
	}
	return nil
}

// IsSuppressedBounceRecipient reports whether outbound mail to addr previously
// recorded a hard bounce or spam complaint for this profile.
func (r *Repository) IsSuppressedBounceRecipient(ctx context.Context, profileID, addr string) (bool, error) {
	cleaned := strings.ToLower(strings.TrimSpace(addr))
	if cleaned == "" || strings.TrimSpace(profileID) == "" {
		return false, nil
	}
	var hit bool
	err := r.db.Pool().QueryRow(ctx, `
select exists(
  select 1
  from linear_job.jobtrace_email_messages m
  where m.profile_id = $1::uuid
    and m.direction = 'outbound'
    and coalesce(m.raw_payload->>'deliveryStatus', '') in ('bounced', 'complained')
    and exists (
      select 1 from unnest(m.to_addresses) to_addr
      where lower(btrim(to_addr)) = $2::text
    )
)`, profileID, cleaned).Scan(&hit)
	return hit, err
}
